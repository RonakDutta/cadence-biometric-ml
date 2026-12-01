# Cadence local demonstration

Cadence is the interface for the browser risk pilot and participant study. It presents account authentication, advisory behavioral practice, and the legacy verification lab as distinct activities. The local demo uses a synthetic smoke-test model to exercise the software.

## Start the application

Run the following from the application repository in PowerShell. Use the CPU runtime, local PostgreSQL, and a fresh artifact directory. Existing, trusted smoke-test bundles can be reused.

```powershell
python -m pip install torch --index-url https://download.pytorch.org/whl/cpu
python -m pip install -r requirements.txt -r requirements-research.txt
npm --prefix frontend ci
python -m ml.browser_v1.smoke_data --directory data/datasets/cadence-demo
python -m ml.browser_v1.research train --recordings data/datasets/cadence-demo/recordings.jsonl --plan data/datasets/cadence-demo/plan.json --bundle models/cadence-demo --width 16 --steps 24 --evaluate-test
```

Start the disposable database and wait for `pg_isready` to report that it is accepting connections. Keep the PowerShell terminal open for the API environment.

```powershell
$demoPassword = python -c "import secrets; print(secrets.token_hex(24))"
docker run -d --rm --name cadence-demo-db -p 127.0.0.1:55433:5432 -e "POSTGRES_PASSWORD=$demoPassword" -e POSTGRES_DB=cadence postgres:16-alpine
docker exec cadence-demo-db pg_isready -U postgres -d cadence
Get-ChildItem db/migrations/*.sql | Sort-Object Name | ForEach-Object {
  Get-Content -Raw $_.FullName | docker exec -i cadence-demo-db psql -v ON_ERROR_STOP=1 -U postgres -d cadence
  if ($LASTEXITCODE -ne 0) { throw "Migration failed" }
}
$env:BBA_DATABASE_URL = "postgresql://postgres:${demoPassword}@127.0.0.1:55433/cadence"
$env:BBA_BROWSER_BUNDLE_PATH = (Resolve-Path models/cadence-demo).Path
$env:BBA_BROWSER_ORIGIN = "http://localhost:5189"
$env:BBA_CORS_ORIGINS = $env:BBA_BROWSER_ORIGIN
$env:BBA_JWT_SECRET_KEY = python -c "import secrets; print(secrets.token_urlsafe(48))"
$env:BBA_BROWSER_PROFILE_KEY = python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
$env:OMP_NUM_THREADS = "1"
python -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8019
```

In a separate terminal from the same repository:

```powershell
$env:VITE_API_BASE_URL = "http://127.0.0.1:8019/api/v1"
npm --prefix frontend run dev -- --host 127.0.0.1 --port 5189 --strictPort
```

Open `http://localhost:5189/` in a current browser with passkeys. Use that exact UI origin for all demonstrations. For an isolated browser smoke with a virtual Chromium authenticator, use a fresh output directory.

```powershell
python -B scripts/smoke_browser_v1.py --chrome --origin http://localhost:5189 --api http://127.0.0.1:8019/api/v1 --screenshots screenshots/cadence-demo
```

Use `npm --prefix frontend test` and `npm --prefix frontend run build` for the frontend regression checks. Run `python -m pytest -q` from a clean terminal with `TEST_DATABASE_URL` pointing to a separate disposable PostgreSQL database. When the demonstration is done, stop the two local servers and run `docker stop cadence-demo-db`.

## Demonstration journey

1. Create an account and sign in. The Security workspace opens with live session, passkey, and profile status.
2. Register a passkey using password confirmation and the browser's user-verification prompt. Open the security summary to demonstrate a separate passkey assertion. Replacement prompts for the current credential and then a different credential.
3. Consent to a practice sample. Try typing with no pointer movement once to demonstrate the quality feedback. Then type the displayed phrase and move between both targets in each required sample. Finish the batch and save it with a fresh passkey check.
4. Record a pointer-only window and inspect the insufficient-evidence event. Record a window containing both streams and compare its advisory outcome. Session activity displays up to ten outcomes for the current sign-in and current profile. It includes no raw recordings or similarity scores.
5. Prepare replacement samples or delete the profile. Each action requires a new passkey assertion. Sign out to revoke the session. A second tab holding that same session sees the sign-out.
6. Open the participant study without signing in. Load a task card, confirm consent, select the visit and task, and complete the practice rounds and assigned repetitions. Download the visit file and clear the tab before the next participant. Keep private study files outside the ordinary app. [Study setup and operator instructions](PHASE3_STUDY.md)

The Legacy lab retains its separate enrollment, one-shot verification, continuous check, and export routes. Its matching behavior and session gate apply inside the lab. Its legacy centroid is separate from the browser pilot.

## Offline research view

Open `research/report-viewer.html` directly from disk. From the closure evidence archive select `evidence/kmt-closure.json` and one or more summary JSONs under `evidence/runtime-comparison/` or `evidence/runtime-four-workers/`. This page serves no network requests and displays only supported aggregate fields. It compares KMT operating points by modality and calibration target, and shows measured runtime throughput and latency. The app and its public routes do not serve the viewer or the source experiment files. Use the research archive for detailed method descriptions, earlier ROC/DET plots, and score distributions.

## Scope

The interface supports responsive layout on mobile. Behavioral scoring requires both qualified keyboard and pointer input. A mobile viewport test or virtual passkey demonstration does not establish physical-device or biometric accuracy. Cadence leaves enforcement off and has no self-service lost-passkey recovery. Genuine browser study data and independent validation remain separate work. [Pilot security and retention](BROWSER_RISK_PILOT.md) · [Research evidence boundaries](RESEARCH_GUIDE.md)
