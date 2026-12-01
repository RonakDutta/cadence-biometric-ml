"""Shared, length-aware metric encoder for KMT research and browser v1."""
import torch
from torch import nn
from torch.nn import functional as F
from torch.nn.utils.rnn import pack_padded_sequence, pad_packed_sequence


class TemporalEncoder(nn.Module):
    def __init__(self, features, width, kernel, dropout, *, statistics_pooling=False):
        super().__init__()
        self.conv = nn.Conv1d(features, width, kernel, padding=kernel // 2)
        self.norm = nn.LayerNorm(width)
        self.dropout = nn.Dropout(dropout)
        self.gru = nn.GRU(width, width, batch_first=True, bidirectional=True)
        self.statistics_pooling = statistics_pooling
        self.project = nn.Linear((4 if statistics_pooling else 2) * width, width)

    def forward(self, inputs, lengths):
        present = torch.where(lengths > 0)[0]
        output = inputs.new_zeros(inputs.shape[0], self.project.out_features)
        if present.numel() == 0:
            return output
        valid_lengths = lengths.index_select(0, present)
        inputs = inputs.index_select(0, present)
        mask = torch.arange(inputs.shape[1], device=inputs.device) < valid_lengths[:, None]
        safe_inputs = inputs.masked_fill(~mask[..., None], 0)
        frames = self.conv(safe_inputs.transpose(1, 2)).transpose(1, 2)
        frames = self.dropout(F.relu(self.norm(frames)))
        packed = pack_padded_sequence(frames, valid_lengths.cpu(), batch_first=True, enforce_sorted=False)
        recurrent, _ = self.gru(packed)
        frames, _ = pad_packed_sequence(recurrent, batch_first=True, total_length=inputs.shape[1])
        pooled = frames.sum(dim=1) / valid_lengths[:, None]
        if self.statistics_pooling:
            deviations = (frames - pooled[:, None]).masked_fill(~mask[..., None], 0)
            variance = deviations.square().sum(dim=1) / valid_lengths[:, None]
            pooled = torch.cat((pooled, (variance + 1e-8).sqrt()), dim=1)
        return output.index_copy(0, present, F.relu(self.project(pooled)))


class BehavioralEncoder(nn.Module):
    """Encode eligible modalities with uniform, or learned quality-aware, weights."""

    def __init__(self, key_features=3, mouse_features=5, width=32, embedding_dim=128,
                 dropout=0.2, fusion="uniform"):
        super().__init__()
        if fusion not in {"uniform", "quality"}:
            raise ValueError("unknown fusion")
        self.keyboard = TemporalEncoder(key_features, width, 3, dropout)
        self.mouse = TemporalEncoder(mouse_features, width, 5, dropout)
        self.gate = nn.Linear(2 * width + 2, 2) if fusion == "quality" else None
        self.head = nn.Sequential(nn.Linear(2 * width, embedding_dim), nn.LayerNorm(embedding_dim))
        self.embedding_dim = embedding_dim

    def forward(self, keyboard, mouse, key_lengths, mouse_lengths):
        key = self.keyboard(keyboard, key_lengths)
        pointer = self.mouse(mouse, mouse_lengths)
        counts = torch.stack((key_lengths, mouse_lengths), dim=1)
        present = counts > 0
        if self.gate is None:
            weights = present / present.sum(dim=1, keepdim=True).clamp_min(1)
        else:
            quality = counts.to(key.dtype).log1p()
            logits = self.gate(torch.cat((key, pointer, quality), dim=1))
            weights = logits.masked_fill(~present, torch.finfo(logits.dtype).min).softmax(dim=1)
            weights = weights * present
        mixed = torch.cat((key * weights[:, :1], pointer * weights[:, 1:2]), dim=1)
        embedding = F.normalize(self.head(mixed), dim=1)
        return embedding.masked_fill(~present.any(dim=1, keepdim=True), 0)
