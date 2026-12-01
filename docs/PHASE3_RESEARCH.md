# Phase 3 calibration, representation, and fusion

## Calibration anomaly

The inspected Phase 2 synthetic transfer split showed perfect ranking with an unusable operating threshold. Genuine means actual typist equals claimed account. Quality gating excluded keyboard-absent pointer-only and autofill cases. Per partition there were 10 genuine and 10 targeted probes, six scored per class and four insufficient per class. The reported 100% FAR is conditional on eligibility. There were six false accepts per ten offered impostor attempts, with four routed to collect more or step-up under the reporting policy.

A deterministic replay checks exact parameter hashes, binary64 threshold values, classifications, and counts from the Phase 2 archive. The four seed-42 modes had zero accepted of six eligible validation impostors and six of six diagnostic test impostors. All eligible test genuine scores remained above all eligible test impostor scores, giving AUC 1.00. The score orientation is high-is-genuine. Each unit-vector centroid is normalized, then scored using a clipped float64 dot product. For unit vectors, squared Euclidean distance is twice one minus cosine. The same observation comparator handles serving and the replay. The bundle manifest validates feature and metric identifiers, weight hashes and finite thresholds. A regression exercises exact JSON round-trip at the upper floating-point boundary and rejects incompatible bundles. The transfer comparisons are offline artifacts.

The synthetic generator increases key interval by 3.5 ms per participant index. The validation dyad had indices 2 and 8, about 21 ms apart. The inspected test dyad had indices 5 and 7, about 7 ms apart. This made test impostors systematically closer to their claimed enrollment. In seed 42 scratch, the selected cosine cutoff was 0.9998751414891313, immediately above the largest validation impostor. The smallest test impostor was 0.9999792850501721. Exact ties are excluded together by advancing the boundary one representable float. The floor of 5% times six is zero, and the empirical resolution is 16.7 percentage points. Even under an independent binomial assumption, zero out of six yields a one-sided 95% upper rate of 39.3%. These repeated attempts involve one dyad, so that bound is only an illustration. The original test split remains a diagnostic and its scores do not select a threshold.

The threshold helper now rejects nonfinite and malformed calibration pools and counts whole allowed errors using the decimal value of the requested FAR. This avoids conservative off-by-one rounding at some exact decimal budgets. Reports include false accepts per offered impostor attempt alongside conditional FAR and step-up.

## Geometry

The frozen synthetic model's validation effective rank was 1.22 for mixed records, 1.00 for keyboard and 1.04 for pointer. The first component explained about 96.0%, 99.96% and 99.42% of centered genuine variance, respectively. Unit norms are intact. The within-condition positive and negative distances were much better separated than distances across mixed availability. The mixed diagnostic validation median was 0.262 for sampled positives and 0.216 for targeted negatives. Keyboard-only medians were 0.00063 and 0.01948. This points to a low-diversity fixture, high sensitivity to modality composition, and narrow geometry. It does not establish total collapse or browser-domain behavior.

Margin probes used 24 steps, seeds 42 and 43 and margins 0.15, 0.30 and 0.60, with the same sampler and no synthetic test scoring. Reports record per-dimension variance, covariance concentration, singular spectra, distance distributions, per-layer gradient norms and active triplet fractions. Gradients remained nonzero. At seed 42, margins 0.30 and 0.60 produced the same endpoint geometry under active hinges. Changing the margin alone did not reliably broaden representations. KMT geometry comes from separately fitted native development models. No change to the served loss, normalization, or architecture was justified.

## Hybrid protocol

The Phase 3 run opens only the 52 training and 16 validation owner files. Earlier benchmarks already scored the historical 20-owner test partition. Forty training owners fit scaling, the statistical backbone and the small packed CNN/BiGRU. Twelve other training owners fit early and late fusion, including score scaling. Two validation halves of eight owners alternate between threshold calibration and assessment. Real KMT impostor typist identity remains unknown. Reports record group counts and seeds. The data fingerprint covers only development filenames and contents. The protocol uses the same 1/3/5/7 enrollment pools, draws and probes across arms, with K=5 primary.

The statistical scorer uses robust summaries and training-scaled masked pair differences. Neural arms use the same time-limited streams of observed geometry and keyboard timing, with modality-aware reference matching. Early fusion combines statistical differences and learned embedding differences. Its matched statistical control fits on the same fusion owners. Late arms combine standardized statistical and neural scores, then add separate modality scores and finally quality counts. Logistic outputs are scores in this evaluation. Claimed identity and holdout split stay outside model inputs.

Stress only changes assessment probes, preserving enrollment and the clean validation calibration. It cuts sequences, removes feature rows, jitters timing components in feature space, removes a modality, or produces sparse windows under minimum row counts. These perturbations are not real device-shift or longitudinal evidence. KMT's original collection repeats one task per account in the same collection, so no genuine multi-day generalization can be measured from it. Adaptive enrollment is still experimental. Use both the completed-account fraction and all-attempt step-up rates when reviewing its sample savings.

[KMT authors' dataset description](https://research.edgehill.ac.uk/en/datasets/behaviour-biometrics-dataset/) · [SciPy exact binomial intervals](https://docs.scipy.org/doc/scipy/reference/generated/scipy.stats.binomtest.html)

## Development results

K=5 results average the two reciprocal validation assessments, three enrollment draws and two fit seeds. Assessment FAR can exceed the calibration budget. All arms scored every clean attempt. The ROC/DET arrays, score histograms, per-owner counts, thresholds and fold-level results are in the evidence archive.

| Arm | AUC | EER | FAR / FRR at 5% calibration | FAR / TAR at 1% calibration |
| --- | ---: | ---: | ---: | ---: |
| Statistical | 0.8895 | 18.65% | 6.25% / 37.50% | 2.92% / 25.00% |
| Neural | 0.8213 | 25.61% | 6.04% / 61.11% | 0.83% / 10.07% |
| Early, statistical control | 0.8826 | 19.41% | 6.88% / 41.67% | 1.25% / 6.25% |
| Early hybrid | 0.8761 | 20.94% | 5.94% / 48.96% | 0.94% / 1.74% |
| Late, joint scores | 0.8921 | 18.52% | 5.00% / 41.32% | 2.92% / 21.88% |
| Late, modality scores | 0.9207 | 15.42% | 5.10% / 40.62% | 2.08% / 31.94% |
| Quality-aware hybrid | 0.9242 | 14.58% | 6.67% / 28.12% | 0.63% / 12.15% |

The neural branch gave little benefit in early or joint late fusion. Additional modality scores improved ranking. The quality-aware arm reduced genuine rejects at the looser operating point and raised FAR. At the stricter point it stepped up 87.85% of genuine attempts. Neither result establishes a reliable security operating point. The preliminary run without score standardization is retained in the evidence archive. It reached 0.9071 AUC with quality-aware fusion. Standardizing score scales on separate fusion owners gave the figures above, and changed operating trade-offs. The prior Phase 2 statistical AUC of 0.931 used a different development protocol, more fit owners and a different feature summary. It is unsuitable as a row in this matched-conditions table.

Each reciprocal calibration contained 80 impostor attempts from eight claimed owners. At the 5% nominal target, assessment FAR ranged from 0% to 16.25% across statistical folds and draws, and from 5% to 13.75% for quality-aware fusion. Repeated attempts, draws and seeds do not create independent validation cohorts.

For the quality-aware arm at the clean 5% calibration, truncating sequences to half produced 58.44% FAR. Removing a quarter of feature rows gave 24.79% FAR. Removing keyboard produced 100% FAR for the quality-aware arm and 71.67% for the statistical arm. Removing pointer produced 100% FRR among scored genuine attempts for both, and the combined insufficiency rate was 0.48%. Deliberately sparse probes all routed to insufficient signal. Eight-millisecond feature timing jitter produced 97.92% genuine step-up for quality-aware fusion and 100% for the statistical scorer. These outcomes argue against carrying a clean, two-modality cutoff to changed capture conditions.

For K=1/3/5/7, statistical AUC was 0.846/0.879/0.889/0.898 and quality-aware fusion AUC was 0.879/0.915/0.924/0.927. At the nominal 5% point the quality-aware FRR was 48.26%/31.94%/28.12%/29.17%. The existing Phase 2 adaptive rule completed 83 of 96 repeated account-draws, averaging 3.60 samples among those completed. Across all genuine attempts, including incomplete accounts, it would step up 73.61% versus 68.40% at fixed K=5 in the same Phase 2 comparison. Keep adaptive enrollment experimental.

KMT's short-run multimodal embeddings also had low effective rank, 1.24 and 1.44, with first-component variance of 96.1% and 91.3%. Limited training and the task structure remain plausible causes. Geometry alone does not isolate them. CPU batching across three neural views cost 5.1–10.8 ms per attempt across the two runs. Cached scoring across all arms took 2.5–3.3 ms per attempt. These offline timings do not estimate production latency. The statistical arm remains the simplest research reference. No Phase 3 arm is promoted to serving and no locked KMT evaluation is authorized by these exploratory results.

## Reproduce

Install the app runtime and research dependencies. Use the fixture, frozen bundle, generated keyboard artifact and transfer archive from the [Phase 2 commands](PHASE2_RESEARCH.md#reproduction). Those files represent an inspected synthetic diagnostic. From the app root:

```powershell
$prior = 'C:/path/to/phase2-artifacts'
$run = 'C:/path/to/fresh-phase3-results'
New-Item -ItemType Directory -Path $run | Out-Null
python -B -m ml.browser_v1.calibration_audit --recordings "$prior/fixture/recordings.jsonl" --plan "$prior/fixture/plan.json" --transfer "$prior/kmt-keyboard" --archive "$prior/transfer-synthetic.json" --output "$run/calibration-audit.json" --figure "$run/phase3-calibration-distributions.png"
python -B -m ml.browser_v1.geometry_audit --recordings "$prior/fixture/recordings.jsonl" --plan "$prior/fixture/plan.json" --bundle "$prior/frozen" --output "$run/geometry.json"
```

From the Cadence root, run the development-only entry point.

```powershell
$kmt = 'data/raw/kmt'
python -B -m ml.kmt.phase3_kmt --data $kmt --steps 36 --seeds 42 43 --output "$run/kmt-hybrid-scaled.json"
```
