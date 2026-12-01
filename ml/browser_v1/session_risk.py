"""Session decisions shared by the live service and held-out replay."""
from pydantic import Field, model_validator

from ml.browser_v1.events import StrictModel


WINDOW_SECONDS = 15


class RiskPolicy(StrictModel):
    suspicious_below: float = Field(default=.42, gt=0, lt=1)
    genuine_at: float = Field(default=.56, gt=0, lt=1)
    low_votes: int = Field(default=3, ge=2, le=6)
    history_size: int = Field(default=4, ge=3, le=8)
    horizon_seconds: int = Field(default=90, ge=45, le=240)

    @model_validator(mode="after")
    def ordered(self):
        if self.suspicious_below >= self.genuine_at or self.low_votes > self.history_size:
            raise ValueError("invalid session thresholds or vote counts")
        if self.horizon_seconds < self.low_votes * WINDOW_SECONDS:
            raise ValueError("risk history too short for the configured number of votes")
        return self

    def observation(self, score):
        if score is None:
            return "insufficient"
        if score < self.suspicious_below:
            return "suspicious"
        return "genuine_like" if score >= self.genuine_at else "uncertain"

    def decide(self, history, now, previous="insufficient"):
        """Ordered (time in seconds, score) pairs, restricted to one profile/epoch."""
        recent = [self.observation(score) for at, score in history if 0 <= now - at < self.horizon_seconds]
        if not recent or recent[-1] == "insufficient":
            return "insufficient"
        eligible = [value for value in recent if value != "insufficient"][-self.history_size:]
        if recent[-1] == "suspicious" and eligible.count("suspicious") >= self.low_votes:
            return "suspicious"
        if recent[-1] == "genuine_like" and (eligible[-3:].count("genuine_like") >= 2
                or previous == "genuine_like"):
            return "genuine_like"
        return "uncertain"
