# Phase two research

The production-oriented pilot still loads its original versioned bundle and runs in shadow mode. The lab uses the target diagram as a hypothesis. It compares a small masked CNN and the existing masked CNN/BiGRU design, two metric objectives, fixed candidate negative pools, and a quality gate as a separate arm. The 12-wide temporal models have 32-dimensional unit outputs. Candidate weights and their digests are experimental.

## What the fixtures can establish

The browser fixture has 12 modeled participants and 204 generated attempts. The synthetic generator writes nearly deterministic per-person key intervals and repeated directional trajectories. Ordinary captured sequences contain exactly 16 key pairs and 30 pointer points. Missing modes come from scripted conditions. Its two-account test partition makes validation-to-test operating points unstable. The real KMT dataset contains much longer key sequences, measured in the shared adapter, and target trials from a controlled, familiar payment-form task. The KMT split keeps card owners disjoint. The public raw data does not establish the identity of each actual impostor typist or longitudinal independence.

Pooled feature diagnostics distinguish within-owner from between-owner variation on genuine trials. Intra-owner embedding distance, inter-owner distance, mean unit-vector concentration, effective rank and exploratory PCA describe model behavior. Score histograms, ROC and DET arrays, abstention, per-account errors, K sweeps, and loss histories are part of the report. On the fixture, a stronger ranking can still combine with a poor validation-calibrated operating point. Treat two-account splits as diagnostics only.

## Controlled comparisons

The same data split, candidate episode draws, enrollment subsets, probes, and training budget are reused across experimental arms. The neural arms use fixed step budgets. Train curves report the sampled batch and a random control on it. Validation loss uses fixed episodes and a random negative, outside the mining choice. Contrastive and triplet objective values use different scales. Sequence shuffling preserves the derived frame features while disrupting their order. Half-length experiments cut valid sequences after computing eligibility. Modality ablations evaluate both ranking and coverage.

Enhanced descriptors use key dwell, press and release-to-press timing, robust spreads, bursts and pauses. Browser movement features include normalized displacements, elapsed intervals, speeds, direction change, and clipped derivatives on short valid intervals. KMT native pointer trials use their own coordinate system. A train-only scaler fits medians and robust ranges. The pairwise logistic model uses masked absolute feature differences and explicit availability. This distinguishes empirical gains from changes in feature scale.

The lab compares mean, trimmed, length-quality-weighted, nearest-reference and equivalent unit-Euclidean scoring. Its optional adaptive rule checks a train-only dispersion limit and tries three, five or seven enrollment captures, or abstains. These are offline what-if experiments. Enrollment templates in the app remain subject to independent reauthentication.

The KMT keyboard adapter maps observed down/up events to the exact browser timing columns. It drops key identities and exports a hashed keyboard-only artifact. Its native pointer features stay offline. Browser experiments compare identical target episodes for scratch, frozen keyboard, early-block frozen with recurrent fine-tuning, and full fine-tuning. Synthetic target results validate the experiment wiring. Real-domain benefit depends on new consented data.

## Reproduction

Use local Python and install the app research requirements. Keep outputs in a fresh directory. From the app repo, prepare an explicitly labeled synthetic fixture and run the causal/diagnostic comparisons.

```powershell
python -m pip install -r requirements-research.txt
$run = 'C:/path/to/new-research-run'
New-Item -ItemType Directory -Path $run | Out-Null
python -m ml.browser_v1.smoke_data --directory "$run/fixture"
python -m ml.browser_v1.research train --recordings "$run/fixture/recordings.jsonl" --plan "$run/fixture/plan.json" --bundle "$run/frozen" --width 16 --steps 24 --bootstrap 50 --evaluate-test
python -m ml.browser_v1.lab --recordings "$run/fixture/recordings.jsonl" --plan "$run/fixture/plan.json" --prior-bundle "$run/frozen" --output "$run/browser.json" --steps 24 --seeds 42 43 --evaluate-test
python -m ml.browser_v1.lab --recordings "$run/fixture/recordings.jsonl" --plan "$run/fixture/plan.json" --output "$run/budget96.json" --steps 96 --seeds 42 --arms bigru-random --adaptive
python -m ml.browser_v1.risk_lab --output "$run/session-policy.json"
```

Continue with the [KMT commands](KMT_RESEARCH.md) while preserving `$run`. From the app repo, test transfer wiring and render the reports.

```powershell
python -m ml.browser_v1.lab --recordings "$run/fixture/recordings.jsonl" --plan "$run/fixture/plan.json" --transfer "$run/kmt-keyboard" --output "$run/transfer-synthetic.json" --modality keyboard --arms bigru-random --steps 24 --seeds 42 43 --evaluate-test
python scripts/plot_metric_lab.py --browser "$run/browser.json" --kmt "$run/kmt.json" --policy "$run/session-policy.json" --figure "$run/diagnostics.png" --trajectory "$run/trajectory.png"
```

For real browser data, substitute the consented recordings and predeclared plan. Use validation-only runs for experimental choices. Add `--evaluate-test` after locking the configuration. Session-order metadata yields genuine-only and targeted-only playback. The independent, scripted policy simulation gives a separate latency versus prompt-rate example. See the [volunteer study protocol](BROWSER_STUDY_PROTOCOL.md).

Dataset source: [Edge Hill University KMT dataset](https://research.edgehill.ac.uk/en/datasets/behaviour-biometrics-dataset/).

## Findings from the local CPU runs

- **Why mean/std beat the frozen model on the fixture.** At K=5, mean/std AUC was 0.651 versus 0.609 for the frozen uniform encoder. Both admitted 50% of eligible impostor probes at the selected threshold. The frozen validation embeddings had effective rank 1.22, 96% of centered variance on the first component and mean unit-vector length 0.991. Combined with the generator's simple time and motion signatures, this is evidence of narrow geometry on the fixture. The synthetic hard-mining run at seed 42 became nearly degenerate, with AUC 0.50. At seed 43 that same arm reached 0.66. No mining rule earned promotion from this diagnostic.
- **Capacity and convergence.** A longer, predeclared 96-step seed-42 synthetic run lowered fixed validation triplet loss from 0.277 at step 24 to 0.103 at step 96, while the sampled random training control fell from 0.338 to 0.198. The active-margin fraction fell from 100% to 50%. The short run was optimization-limited under these conditions. A two-account validation split and varying train batches are too small to diagnose browser overfitting. KMT also showed that simple models have useful signal, so longer optimization alone is an insufficient reason to prefer deep learning.
- **Ranking versus calibration.** Train-scaled logistic pair distances reached synthetic test AUC 0.969 at K=5, while its validation-calibrated threshold accepted every eligible test impostor. Each keyboard-only synthetic transfer arm, including scratch, had AUC 1.00 and 100% eligible test FAR at the nominal 5% validation budget. All had 40% insufficient signal. This exposed cohort shift and sparse validation at the operating point. It yielded no real transfer efficacy or deployment candidate.
- **KMT feature and modality value.** Real KMT validation AUC was 0.893 for keyboard logistic pairs, 0.846 for native pointer statistics and 0.931 combined. At the 5% validation FAR budget the combined model's validation FRR was 31.9%. The short neural keyboard candidates spanned roughly 0.80–0.83 AUC. Multimodal KMT and keyboard-only browser-compatible arms answer different questions. No KMT pointer weights were loaded in the browser path.
- **Enrollment.** On KMT validation, trimmed and nearest-reference variants generally worsened the low-FAR trade-off compared with the mean. Length weighting did little, and unit-Euclidean gave the same ranking and decisions as cosine in both seeds. The adaptive experiment used about 3.3–3.9 samples among accepted accounts but left 1–3 of 16 validation accounts waiting per draw. Keep the fixed profile policy until a real, multi-day trial measures reliability and burden together.
- **Continuous policies.** Under the explicitly scripted simulation, a single-window rule prompted on 63.8% of genuine prefixes. The current two-of-three comparison prompted on 10.0% and the decay-and-hysteresis arm on 5.5%. Among detected scripted transitions, median delay was one, three and three windows respectively. Recorded human takeover timing and nuisance prompts remain separate future measurements.
- **Data and model limits.** KMT can test representation, motion signal, closed-task temporal ablations, repeat enrollment and source pretraining. It cannot settle real browser device shifts, person-disjoint targeted labels, genuine multi-day stability, passkey burden, or effectiveness on fresh human participants. Keep the original browser model in shadow mode and keep the final real-browser test independent.

All neural runs used CPU PyTorch, seeds 42/43 unless noted, and fixed budgets. The archive contains loss traces, parameters and hashes, per-operating-point curves, modality ablations, coverage and participant variability. The PCA panels are exploratory diagnostics.
