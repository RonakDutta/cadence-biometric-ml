# Browser risk pilot

The pilot runs in shadow mode. The existing capstone demo remains available. The pilot only evaluates recordings collected in the explicitly enabled practice form.

## Architecture and security

```text
Browser practice capture → browser-timing-v1 recording
    ├→ Local JSONL + study labels → planned participant split → training
    │      → validation calibration → versioned manifest + weights
    └→ Authenticated shadow API → same transform, encoder and cosine scorer
          → encrypted bundle-matched profile → session evidence → advisory risk

Password sign-in → user-verified WebAuthn assertion → one-use action grant
```

- The collector pairs keys by transient key code in memory. Exports and API payloads contain intervals, relative pointer positions, and press flags. The collector is scoped to the practice form and does not attach to login, payment, or passkey fields. Study labels remain metadata.
- The shared preprocessing module validates input schema, event count, ordering, units, and feature dimensions. A qualified pilot sample has at least eight key pairs and twelve pointer movements. A single available stream or sparse capture yields an insufficient observation. The offline collector retains supported, explicitly labeled missing-stream study conditions.
- The model masks invalid inputs before convolution, normalizes each frame independently and packs valid lengths before the BiGRUs. It mean-pools valid recurrent frames, fuses available modalities and L2-normalizes the result. Uniform fusion is the default. A length-informed gate is a selectable research arm. Offline validation includes a simple mean/std descriptor baseline on the same probes.
- The runtime verifies the weight digest, model architecture and feature schema. The manifest binds the weight file, feature version, cosine rule, centroid rule, and validation calibration. Use trusted, read-only bundle directories. Serving scopes profiles to the manifest digest and the two-stream policy version. Existing pilot profiles from the earlier unscoped policy require independently authenticated re-enrollment. Deleting pilot profiles removes all versions for that account.
- Each shadow window uses a fresh, short-lived ticket bound to the login session. Exact nonempty payloads are deduplicated for 24 hours. Two of the last three eligible windows within ten minutes can suggest step-up. A low-risk suggestion needs a qualified current window and two genuine-like observations. An insufficient window cannot show low risk or erase an existing step-up suggestion. Per-session history is scoped to its profile revision.
- The Security workspace reads up to ten recent outcomes for the authenticated login session and current profile. The activity response carries observation labels and timestamps. Raw telemetry, similarity values, and historical profiles stay out of that feed.
- The pilot supports one passkey per account. Password confirmation bootstraps its registration. The server verifies RP ID, exact origin, challenge, user verification, credential ID and counter. Fresh assertions issue short-lived grants for exactly one action and one login session. Pilot enrollment, replacement, deletion and opening the security summary require these grants regardless of behavioral state or inference availability.
- PostgreSQL enforces one profile per user and bundle, update revision checks, and transactional consumption of enrollment replay digests. Fernet encrypts the reference at rest and binds the user and bundle inside the ciphertext. Deleting profiles removes all pilot versions, scores and replay digests for the account. It retains the passkey. Keep the encryption key and backups private.
- Run `python scripts/prune_browser_pilot.py` in the intended environment to remove expired tokens and rate counters, replay digests older than 24 hours and scores older than seven days. Schedule it locally as needed. Enrollment templates remain until explicit deletion or account removal.

Client telemetry is untrusted. Request binding and exact replay checks do not attest that events came from a human or an uncompromised endpoint. The legacy demo retains its original bearer-token session design. Phase 2 adds session revocation and current-passkey-approved rotation. Production work includes identity recovery and additional ingress abuse controls. The pilot leaves adaptive updates off. The system can change a reference only through independently authenticated enrollment or replacement.

References: [NIST biometric guidance](https://pages.nist.gov/800-63-4/sp800-63b.html#biometric_use), [W3C WebAuthn](https://www.w3.org/TR/webauthn-3/), [PyTorch packed sequences](https://docs.pytorch.org/docs/stable/generated/torch.nn.utils.rnn.pack_padded_sequence.html).

## Run locally

Use a Python virtual environment and Node. The local verification used Python 3.12 with PyTorch 2.6.0+cpu. The repository's Docker configuration installs its pinned CPU runtime. Run these PowerShell examples from the app root.

```powershell
python -m pip install -r requirements.txt -r requirements-research.txt
npm --prefix frontend ci
python -m ml.browser_v1.smoke_data --directory data/datasets/browser-smoke
python -m ml.browser_v1.research validate --recordings data/datasets/browser-smoke/recordings.jsonl --plan data/datasets/browser-smoke/plan.json
python -m ml.browser_v1.research train --recordings data/datasets/browser-smoke/recordings.jsonl --plan data/datasets/browser-smoke/plan.json --bundle models/browser-smoke --width 16 --steps 24 --evaluate-test
```

Use uniquely named artifact directories for each run. This generated corpus and model are for software validation. Create an isolated, loopback-only PostgreSQL instance on a free port.

```powershell
$pilotDbPassword = python -c "import secrets; print(secrets.token_hex(24))"
docker run -d --rm --name bba-pilot-local -p 127.0.0.1:55433:5432 -e "POSTGRES_PASSWORD=$pilotDbPassword" -e POSTGRES_DB=bba postgres:16-alpine
docker exec bba-pilot-local pg_isready -U postgres -d bba
```

After PostgreSQL accepts connections, run migrations and start the API.

```powershell
Get-ChildItem db/migrations/*.sql | Sort-Object Name | ForEach-Object {
  Get-Content -Raw $_.FullName | docker exec -i bba-pilot-local psql -v ON_ERROR_STOP=1 -U postgres -d bba
  if ($LASTEXITCODE -ne 0) { throw "Migration failed" }
}
$env:BBA_DATABASE_URL = "postgresql://postgres:${pilotDbPassword}@127.0.0.1:55433/bba"
$env:BBA_BROWSER_BUNDLE_PATH = (Resolve-Path models/browser-smoke).Path
$env:BBA_BROWSER_ORIGIN = "http://localhost:5189"
$env:BBA_CORS_ORIGINS = $env:BBA_BROWSER_ORIGIN
$env:BBA_JWT_SECRET_KEY = python -c "import secrets; print(secrets.token_urlsafe(48))"
$env:BBA_BROWSER_PROFILE_KEY = python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
$env:OMP_NUM_THREADS = "1"
python -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8019
```

In a second shell from the app root:

```powershell
$env:VITE_API_BASE_URL = "http://localhost:8019/api/v1"
npm --prefix frontend run dev -- --host 127.0.0.1 --port 5189 --strictPort
```

Open `http://localhost:5189/register`. After sign-in, visit `/risk-pilot`. The WebAuthn browser origin uses `localhost` consistently. For an enabled HTTPS Compose pilot, set the exact HTTPS origin in both CORS and pilot configuration, point `BBA_BROWSER_BUNDLE_PATH` to `/app/models/<bundle>`, and provide the persistent profile key.

```powershell
$env:PYTHONPATH = (Get-Location).Path
python scripts/smoke_browser_v1.py --chrome --load 12 --api http://127.0.0.1:8019/api/v1
npm --prefix frontend test
python -m pytest -q
```

The smoke test creates a disposable account, captures timing in Chrome, and uses a virtual authenticator. Set `TEST_DATABASE_URL` to a separate disposable database to run live PostgreSQL integration tests. Stop the API, frontend, and disposable database when done.

## Collect and evaluate real browser recordings

1. Obtain opt-in and assign random IDs like `p-<random hex>`. Keep contact details outside the app. Plan the split before data collection with a roster file containing one ID per line.

   ```powershell
   python -m ml.browser_v1.research plan --roster roster.txt --output split.json --seed 42
   ```

2. Assign controlled typist and claimed-account pairs within their partition. On `/study`, do two practice trials per condition. Aim for at least seven genuine enrollment trials per account across several days and later genuine and controlled impersonation trials. Balance familiarity, input device and missing-signal conditions. Use only the fictional task. The input category is self-reported and the calendar date should be verified by the study operator.
3. Combine original export files as UTF-8 JSONL and retain their hashes. The validator checks cross-partition actors, duplicate attempts and nonempty recordings, earlier enrollment dates, genuine enrollment labels, and mixing of synthetic and real data. The input path belongs in a private study directory.

   ```powershell
   python -m ml.browser_v1.research validate --recordings recordings.jsonl --plan split.json
   python -m ml.browser_v1.research train --recordings recordings.jsonl --plan split.json --bundle models/browser-seed42 --seed 42 --enroll-k 5 --target-far .05
   ```

4. Run paired seeds and compare both fusion arms, K values, and the summary baseline on validation. Use the same planned split and new bundle directories. Record the selected settings and split before running with `--evaluate-test`. A threshold is calibrated only on validation. Reports include ROC and DET arrays, score quantiles, EER, ROC-AUC, conditional TAR/FAR/FRR, genuine step-up under a per-attempt policy, inadequate-signal coverage, account-cluster confidence intervals and CPU inference timing. Actor overlap across claimed accounts can still introduce dependence within a partition. Report sample counts, especially for low-FAR decisions.
5. Recruit sufficiently many independent accounts and targeted attempts before reasoning about rare acceptances. Measure stability over days and devices. Use valid browser data to compare browser-native training, simple baselines, and any KMT pretraining arm with explicitly matched features. KMT weights and thresholds remain offline. Longitudinal studies are needed before any reversible, independently authenticated adaptation.

## Local verification and evidence

- Before changes, the frontend passed 97 tests and Python passed 843 with 62 skipped on the host without a test database. The finished app passed 98 frontend and 912 Python tests with PostgreSQL, plus a Vite production build. A live readiness regression exposed a pre-existing test that assumed port 5432. The fixture now targets the unreachable port independently of the configured port.
- Chrome used a virtual WebAuthn authenticator with user verification against local Uvicorn and PostgreSQL 16. The smoke covered login, passkey setup, an independently authorized sensitive action, five actual browser practice captures, encrypted profile persistence, empty and nonempty probe handling, rate-bounded two-client scoring, replay rejection, profile deletion, and local export.
- The synthetic study contained 204 generated attempts with 8/2/2 train/validation/test participants. The two-layer experiment below used 24 steps, 16 hidden channels, K=5, three enrollment draws, and a 5% validation FAR target. Test FAR was 50% and insufficient-signal rate was 20% for all shown arms. This is a deterministic-sized plumbing fixture. It offers no operating-point assurance.

| Synthetic fixture arm | Test AUC, train seed 42 | Test AUC, train seed 43 |
| --- | ---: | ---: |
| Mean/std summary | 0.651 | 0.651 |
| Packed with uniform fusion | 0.609 | 0.641 |
| Packed with quality gate | 0.609 | 0.625 |

Uniform fusion remains the default. The quality gate stays selectable for controlled studies. Held-out evidence from a consented browser cohort is required to compare scoring methods, determine minimum enrollment and calibration, and investigate transfer learning or long-term drift.

- A two-client, 12-window loopback smoke measured 61 ms p50 and 72 ms p95 per ticket-plus-window pair with a direct IPv4 API address. Localhost-hostname passes measured 58–79 ms p50 and about 2.13 s p95. These short host-specific samples include connection setup and do not establish production throughput. Warm, single-attempt CPU model measurements for the uniform fixture were approximately 11–14 ms p50 and 18 ms p95. The seed 43 process used about 377 MB RSS including Python and the research libraries. The exported uniform model is about 60 KB.
