# Cadence

Cadence monitors keyboard and pointer behavior and can require a passkey when a session looks unusual. The local launcher loads an experimental Siamese CNN–BiGRU for live shadow scoring. The statistical baseline drives session decisions in this setup.

## Start on Windows

Use Python 3.12+, Node.js with npm, PostgreSQL for Windows, and a Chromium browser that supports passkeys. PostgreSQL only needs to be installed. The launcher creates an isolated, password-protected local cluster, applies migrations, installs frontend dependencies if needed, and keeps your credentials and enrollments across restarts.

In the VS Code Git Bash terminal:

```bash
cd /c/Users/sansk/Downloads/behavioral-biometric-authentication
bash scripts/start-cadence.sh
```

For a fresh Python environment, run this once before starting:

```bash
python -m venv .venv
source .venv/Scripts/activate
python -m pip install --index-url https://download.pytorch.org/whl/cpu 'torch==2.14.0+cpu'
python -m pip install -r requirements.txt
```

Open [Cadence](http://localhost:5193/risk-pilot). Register an account and passkey, complete five practice rounds, then choose **Start checking my rhythm**. Type and move the pointer over the workspace note. **See match scores** shows separate typing and mouse matches and a combined match when both are available. If you enrolled with an earlier model, choose **Practice again**. Both neural encoders were trained on human KMT recordings. Their browser scores are experimental and the statistical baseline still controls passkey decisions.

For a preliminary study, use one account per consenting participant. Enable the encrypted copy during practice, sign in again, and open **Record a takeover study**. Use **Held-out test** for each run, leave the takeover code blank for solo sessions, and enable sequence consent. Collect at least eight active checks per person, finish, and download the sequences to `study-private/round-robin`. With 3–5 people, report descriptive comparisons using:

```bash
python -m ml.browser_v1.human_study --runs study-private/round-robin --output study-private/round-robin-report.json
```

For optional handovers, also download **Study results** to that folder. To fit separate browser cutoffs, use `--calibration DIR --test DIR` instead of `--runs`, with at least three people per pool and no person in both pools in either role. The study does not qualify a model for promotion.

Use Ctrl+C to stop the API and frontend. The local database stays available on loopback port 55441. Set `CADENCE_PG_BIN` to your PostgreSQL bin directory if auto-discovery misses it. The manual setup, data collection controls, and custom deployment settings are in the [adaptive workflow](docs/CADENCE_ADAPTIVE.md).

## Project layout

| Path | Purpose |
| --- | --- |
| `frontend/`, `backend/`, `db/migrations/` | Web application, API, and database schema |
| `ml/browser_v1/` | Browser feature extraction, training, calibration, inference and session risk |
| `ml/kmt/` | Offline KMT architectures, preprocessing, training, transfer, and benchmarks |
| `models/browser-human-kmt/` | Human KMT keyboard and pointer encoders, calibration, and held-out report. Default browser shadow candidate |
| `models/browser-human-kmt-v2/` | Revised KMT shadow checkpoints and same-window comparison with the original models |
| `models/kmt/`, `models/kmt-keyboard/`, `models/browser-scripted/` | Historical KMT weights, keyboard transfer weights, and scripted browser comparator |
| `scripts/`, `tests/`, `docs/` | Launcher, verification, and research protocols |

See [model provenance](docs/MODEL_PROVENANCE.md) for the exact files, checksums, and intended use. [KMT results](docs/KMT_RESULTS.md) and the [reproduction protocol](docs/KMT_RESEARCH.md) document historical and matched-probe evaluation. The [legacy capstone record](docs/LEGACY_CAPSTONE.md) preserves historical results and setup details. The promotion gate requires a matching held-out report from real browser participants.

## Train and evaluate from this root

Install the research dependencies:

```bash
python -m pip install -r requirements-research.txt
mkdir -p runs
```

Put the 88 public KMT JSON files in `data/raw/kmt/` to reproduce the offline work. The local copy is already staged when present. [KMT dataset](https://doi.org/10.17632/fnf8b85kr6.1)

Reproduce the revised human-data training in a fresh directory with `python -m ml.kmt.human_pretrain --output study-private/kmt-human-reproduction`. The report includes ordinary 15-second probes, best-window probes, matched coverage, and calibration frozen before held-out scoring. V1 remains the default because it scored better on matched held-out fusion comparisons. To inspect v2 locally, set `BBA_BROWSER_NEURAL_PATH=models/browser-human-kmt-v2` before starting Cadence and run **Practice again** to build references for that checkpoint. [Revised evaluation](models/browser-human-kmt-v2/evaluation.json) · [Original evaluation](models/browser-human-kmt/evaluation.json)

```bash
python -m ml.kmt.train_exp03 --data data/raw/kmt --output-dir runs/kmt-v2
python -m ml.kmt.benchmark --data data/raw/kmt --checkpoint models/kmt/kmt_multimodal_siamese_exp03_best.pth --output runs/kmt-matched.json
```

The bundled keyboard transfer artifact is ready to use. For human browser research, enroll with sequence consent, then export separate training, calibration, and test runs into the matching folders under `study-private/`.

```bash
python -m ml.browser_v1.neural_study fit --fit study-private/fit --calibration study-private/calibration --keyboard models/kmt-keyboard --output study-private/browser-model --max-control-frr 0.10
python -m ml.browser_v1.neural_study evaluate --test study-private/test --artifact study-private/browser-model
BBA_BROWSER_NEURAL_PATH=study-private/browser-model bash scripts/start-cadence.sh
```

Re-enroll to use the new embeddings. The smallest report uses **6 distinct participants and 10 study runs**. The promotion floor is **12 distinct participants and 22 runs** after enrollment. Use disjoint pools of 2 for training, 5 for calibration, and 5 for held-out evaluation. Each training participant needs a usable takeover run. Each participant in the other two pools records one control and one takeover run, and can participate as the takeover actor for another person in their pool. Promotion also checks usable actor counts, false prompts, and held-out improvement. The minimum counts alone provide limited evidence.

Run `python -m pytest -q`, `npm --prefix frontend test`, and `npm --prefix frontend run build` from the root. The [browser smoke procedure](docs/CADENCE_ADAPTIVE.md#automated-browser-verification) exercises enrollment, live inference, passkey recovery and study export.
