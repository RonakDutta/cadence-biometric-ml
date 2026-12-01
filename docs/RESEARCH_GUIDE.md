# Behavioral biometrics research guide

The application runs an opt-in browser pilot and a separate historical capstone demo. The `ml.kmt` package runs offline experiments on a public, controlled typing task. The pilot produces advisory behavioral observations. Passkey assertions authorize sensitive pilot actions independently of those observations. [Local application setup](BROWSER_RISK_PILOT.md)

## From capture to a session observation

```mermaid
flowchart LR
  P[Consented practice task] --> R[Versioned timing and pointer recording]
  R --> X[Private study export and planned partitions]
  X --> T[Fit on training owners and calibrate on validation]
  T --> B[Hashed feature contract and model bundle]
  R --> A[Authenticated API with a one-use capture ticket]
  A --> Q[Validate signals and resolve the current profile]
  B --> Q
  Q --> S[Score qualified probes against the profile]
  S --> O[Transactional session observation and advisory risk]
  W[User-verified passkey assertion] --> G[One-use sensitive action grant]
```

- The practice collector uses a transient in-memory key map to pair down/up timestamps. It exports relative times, viewport-relative movement, and press indicators. It records no typed content or key codes. Study setup and capture run without login or a database. The study manifest keeps pseudonymous identity and task metadata outside model inputs.
- The deterministic browser feature contract transforms key dwell, press-to-press and release-to-press intervals, plus pointer deltas, interval, speed, and press indicators. Qualifying streams need eight key pairs and twelve pointer movements. The historical KMT adapter uses native coordinates and its own scale, while the keyboard timing adapter shares only compatible derived columns. Preprocessing and checkpoints are versioned by domain.
- The browser encoder uses masked temporal convolution, per-frame normalization, and packed bidirectional GRUs. It mean-pools valid recurrent frames and emits a unit vector. The shared training code supports triplet losses with several negative mining rules and pairwise contrastive loss. The KMT closure uses one fixed randomly mined triplet budget. The unlearned comparison uses per-stream robust summaries and a learned logistic pair scorer.
- For the pilot, every enrolled sample and probe needs two qualified streams. Enrollment averages normalized embeddings and normalizes the centroid. The runtime verifies the weight digest, architecture, feature schema, and validation manifest. Serving derives its profile namespace from the bundle and the scoring policy. Earlier pilot templates remain deletable with a passkey. Users can enroll in the current namespace with a fresh assertion.
- The service consumes a session-bound capture ticket and checks the mounted profile before inference. It rechecks revocation and the profile revision before atomically writing the observation and deduplication digest. Recent eligible windows may suggest further checks. An insufficient current observation cannot yield an optimistic risk recommendation. A bounded worker pool, inference deadline, PostgreSQL timeouts, and structured errors limit failure impact. Use the operator settings and retention commands in the pilot documentation. [Concurrency and retention](PHASE3_RUNTIME.md)

## Evidence from the three project phases

| Evidence | What the experiment measured |
| --- | --- |
| Historical KMT EXP-03 | With five enrollment samples, the locally reproduced 20-owner test run measured 0.9759 AUC and 7.25% EER. The validation-selected cutoff gave 14.5% FAR and 3% FRR. The historical test partition was scored in the original work and in local reproduction. |
| KMT development | Phase 2 compared statistical descriptors, temporal encoders, enrollment, and transfer adapters. Phase 3 compared independently fitted fusion scores, reciprocal calibration, and controlled signal perturbations. The closure below reuses this development population. |
| Synthetic browser smoke | Exercised the local software and exposed a calibration shift. Perfect ranking coexisted with acceptance of all six eligible synthetic impostor probes under the validation cutoff. |
| Genuine browser participants | Collection and evaluation are prepared. Verification accuracy, cross-device behavior, transfer effectiveness, and low-FAR assurance await opt-in participant data. |

Public KMT impostor trials lack actual-typist IDs. Owner-level folds support controlled task comparisons with unresolved actor overlap. Repeated draws and model seeds share owners. Treat the previous validation exposure as a model-selection limitation. A new target-domain cohort is needed for independent confirmation. [Phase 2 experiments](PHASE2_RESEARCH.md) · [Phase 3 calibration and fusion](PHASE3_RESEARCH.md)

## Fixed KMT closure comparison

The comparison fixes K=5, three draws, two 36-step fit seeds, and the same reciprocal eight-owner validation folds. The base models and summary scaling use 40 fitting owners, and the score heads use another 12. Single-stream conditions remove one stream from each existing probe in both calibration and assessment, preserving all enrollment recordings. The dropout arm exposes the **fusion head** to both omissions during fitting. Calibration uses the independent validation fold for every condition. These are perturbations of observed KMT records.

| Condition and policy | FAR | FRR | Scored coverage | Genuine would step up or recollect |
| --- | ---: | ---: | ---: | ---: |
| Two streams, statistical baseline | 6.25% | 37.50% | 100% | 37.50% |
| Two streams, original quality fusion | 6.67% | 28.12% | 100% | 28.12% |
| Two streams, dropout fusion | 5.73% | 29.17% | 100% | 29.17% |
| Pointer only, clean statistical cutoff | 71.67% | 4.17% | 100% | 4.17% |
| Pointer only, clean fusion cutoff | 100% | 0% | 100% | 0% |
| Pointer only, fusion with matching cutoff | 7.19% | 54.51% | 100% | 54.51% |
| Pointer only, dropout fusion with matching cutoff | 7.29% | 57.64% | 100% | 57.64% |
| Pointer only, independent statistical fit and cutoff | 16.67% | 59.72% | 100% | 59.72% |
| Keyboard only, fusion with matching cutoff | 7.51% | 46.18% | 99.52% | 46.18% |
| Keyboard only, dropout fusion with matching cutoff | 5.75% | 42.01% | 99.52% | 42.01% |
| Single stream, pilot abstention reference | — | — | 0% | 100% |

The table uses the nominal 5% calibration point and averages the crossed assessments. FAR and FRR are conditional on scoring. The accompanying report counts all offered attempts and includes the nominal 1% points. Abstention applies no threshold and routes a window to recollection or an existing step-up suggestion. It is not a measured operating-point FAR.

The original fusion head standardized features on mostly complete captures. On pointer-only impostor probes, the zero keyboard length extrapolated under this scaler. The keyboard count term alone increased the average impostor logit by 28.23 and 31.66 in the two seeds. The keyboard-cosine contribution partially offset that increase. This explains why the clean multimodal cutoff failed. Mode-specific thresholds recovered part of the trade-off. Pointer-only outcomes and the small, reused cohorts leave fusion unsuitable for promotion.

The dimensional ablation fit centering and PCA only to genuine fit-owner embeddings. On the same probe and enrollment draws, the statistical baseline achieved AUC 0.8895. The full cosine representation achieved 0.8271, centered full 0.7261, PCA-2 0.6886, and PCA-8 0.7261. At the nominal 5% point their FRRs were 37.50%, 58.33%, 73.26%, 84.03%, and 73.26%, respectively. Roughly 94–96% of fit variance sat in the leading direction. The comparison separates centering from truncation and shows that the leading two dimensions discarded useful signal. Rank by itself did not predict a better operating point. No extra objective search was performed on these repeatedly used validation groups. [PCA centering and projection](https://scikit-learn.org/stable/modules/generated/sklearn.decomposition.PCA.html)

## Reproduce locally

Install the app runtime and research requirements using the [application guide](BROWSER_RISK_PILOT.md#run-locally). From the Cadence root, point `$kmtData` to an existing original KMT data directory. Use a fresh report path.

```powershell
python -B -m ml.kmt.phase3_kmt --closure --data $kmtData --steps 36 --seeds 42 43 --output runs/kmt-closure.json
```

The app's [operator runbook](PHASE3_STUDY.md) gives the collection commands, fixed scratch and transfer configurations, locked evaluation, and withdrawal. Follow the [runtime procedure](CLOSURE_RUNTIME.md) for controlled before/after benchmarking and verification. Store reports and models locally.

The main unanswered questions concern genuine browser cohorts, including variability across devices and visits, calibration under unsupported input conditions, the dependence between repeated attempts, and independent low-FAR and authentication security validation.
