# Run Cadence adaptive authentication

Use a current Chromium browser with a platform passkey or USB security key, a physical keyboard and a mouse or trackpad. `localhost` is the WebAuthn origin for this setup. Use the same origin throughout.

## Manual setup on Windows

The [Git Bash launcher](../README.md#start-on-windows) starts the same application with the bundled shadow scorer. Use these steps when you need to configure the database or API manually.

From the project root, install the existing dependencies. Create an empty PostgreSQL database with a user that can run migrations. A native PostgreSQL instance or the database in `compose.yaml` works. Set `BBA_DATABASE_URL` to its connection URL. Use `psql` from the PostgreSQL `bin` directory if it is outside `PATH`.

```powershell
python -m pip install --index-url https://download.pytorch.org/whl/cpu 'torch==2.14.0+cpu'
python -m pip install -r requirements.txt
npm --prefix frontend ci

$env:BBA_DATABASE_URL = 'postgresql://USER:PASSWORD@127.0.0.1:5432/cadence'
Get-ChildItem db/migrations/*.sql | Sort-Object Name | ForEach-Object {
    psql $env:BBA_DATABASE_URL -X -v ON_ERROR_STOP=1 -f $_.FullName
    if ($LASTEXITCODE -ne 0) { throw "Migration failed: $($_.Name)" }
}

$env:BBA_BROWSER_BUNDLE_PATH = 'personal'
$env:BBA_BROWSER_NEURAL_PATH = 'models/browser-human-kmt'
$env:BBA_BROWSER_ORIGIN = 'http://localhost:5193'
$env:BBA_CORS_ORIGINS = $env:BBA_BROWSER_ORIGIN
$env:BBA_JWT_SECRET_KEY = python -c 'import secrets; print(secrets.token_hex(32))'
$env:BBA_BROWSER_PROFILE_KEY = python -c 'from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())'
python -m uvicorn backend.app.main:app --host 127.0.0.1 --port 8019
```

Keep the generated profile key private and reuse it across restarts and study stages. It decrypts the enrolled references and binds account aliases in study exports. Restart the API in the same shell when changing policy. For production the service requires HTTPS and an explicit `BBA_BROWSER_RISK_POLICY_PATH`. For Compose put that file under the read-only `models/` mount and set its path under `/app/models/`.

In a second terminal:

```powershell
$env:VITE_API_BASE_URL = 'http://127.0.0.1:8019/api/v1'
npm --prefix frontend run dev -- --host 127.0.0.1 --port 5193 --strictPort
```

## Demonstrate the app

1. Open `http://localhost:5193` and create a demo account. Sign in and register a passkey in **Security**.
2. Choose **Agree and start practice**. Type the words on screen, then move your cursor across the purple strip when asked. Each round saves automatically. After five rounds, choose **Finish with passkey**.
3. Save a fictional workspace note and choose **Start checking my rhythm**. Activity inside the note starts a roughly 15-second check. While the note is idle, Cadence waits for input without sending empty checks. Hiding the tab discards the current local check, and returning makes it ready again. Open **See match scores** for numbers or **Show recent checks** for history.
4. Hand the workspace to a consenting second person and keep the enrolled authenticator with its owner. If their scores are low for three of the last four eligible windows within 90 seconds, Cadence restricts access to the saved note and prompts for a passkey. Cancelling or failing keeps it restricted. When the owner successfully verifies, Cadence restores workspace access and starts a fresh behavioral history. The security summary, profile edits, deletion and passkey rotation each still require their own verification.

The browser scorer fits a robust center and regularized scale for each account using the five qualified samples. The shared fit and inference transform uses log-distributions of key dwell, press intervals, pointer speed and displacement, plus key overlap and direction changes. A distance from the frozen profile weights keyboard and pointer equally. Higher similarity means closer to the reference. It is a distance-derived score, with no probability interpretation. Existing browser Siamese bundles and KMT checkpoints belong to their separate research modes. A browser trained on real cohort data may improve generalization once those recordings exist.

## Collect and evaluate real takeovers

1. Obtain consent and assign one random `p-...` code and one demo account per participant. Keep the code-to-person mapping private. Assign calibration and held-out participants before collection. Both roles in any pair must come from the same split. Keep the device, capture surface and instructions comparable. Recruit multiple owners and takeover actors per split and run controls on separate sign-ins, ideally on different days. Keep enrollment separate from all run windows.
2. Enroll each owner once. Sign out and back in for every run. In **Record a takeover study**, enter the owner code, the incoming participant code, and the split. Leave the incoming code empty for a genuine-only control. Confirm consent, start the study run, and then start monitoring.
3. Record at least four full genuine windows before a handover, and at least six afterward. For controls have the owner use the editor for a comparable number of windows. Use realistic writing and editing tasks with pointer use. Record ordinary sparse windows as they occur. At the handover click **Mark handover now** as the next participant takes control. Use the study scratchpad if the workspace is restricted. Finish the run before returning control or successfully verifying the passkey. Download the JSON before signing out. Keep calibration files under `study-private/calibration` and held-out files under `study-private/test`. Withdraw any withdrawn runs in the app and remove the corresponding private downloads.
4. Freeze a policy on the calibration exports using your declared session false-rejection target. A minimum of two independent owners per run type and two distinct takeover participants is required. Use a larger cohort for an informative operating point. The selected policy is ranked by detection rate, false alarms and delay among candidates that meet the control target.

```powershell
python -m ml.browser_v1.takeover_evaluation calibrate --runs study-private/calibration --max-control-frr 0.10 --policy-out study-private/policy.json --output study-private/calibration-receipt.json
```

5. In the API terminal, stop the server, set `$env:BBA_BROWSER_RISK_POLICY_PATH = 'study-private/policy.json'`, and restart it. Collect the held-out runs with the frozen policy. Then run:

```powershell
python -m ml.browser_v1.takeover_evaluation evaluate --runs study-private/test --calibration study-private/calibration-receipt.json --output study-private/held-out-report.json
```

The report checks participant and account separation, frozen policy, window ordering and agreement between recorded restrictions and policy replay. Window FAR and FRR use the same lower cutoff and eligible scores. Session FAR counts missed handovers. Session FRR uses genuine-only controls. A session restricted before handover counts as a false alarm and a missed detection. A handover-straddling window participates in chronological risk replay and is reported separately from binary score metrics. Detection delay uses the server handover marker and restriction timestamps. Active time counts one-second bins containing captured events, so paused or hidden-tab time is outside that denominator. The report gives ROC-AUC and EER on participant medians with at least three usable actors per class. These estimates are descriptive, especially for small cohorts and paired users. Exported files contain scores, timestamps, pseudonyms and opaque account references. Run `python -m scripts.prune_browser_pilot` against the configured database to remove expired server records.

The development policy has provisional `.42` and `.56` cutoffs. Browser telemetry is client-controlled and serves as supplemental risk evidence. The current profile is suited to the enrolled input setup and must be evaluated before use with different devices or accessibility tools. Inactivity and missing inputs show insufficient evidence. A previous restriction stays in force until successful passkey verification.

The default model builds separate AI references for typing and mouse movement. When both are available, Cadence combines their calibrated score margins. With one input it shows only that input's score. All three scores are experimental. The existing baseline still requires both inputs for session decisions. Choose **Practice again** if you enrolled with a previous model. Study runs use fixed windows, including empty ones, to measure coverage.

## Automated browser verification

With the local API and frontend running, use the scripted Chromium smoke and its virtual authenticator:

```powershell
python -m pip install playwright
python -m playwright install chromium
python -m scripts.smoke_browser_adaptive
```

This exercises the live capture, passkey and PostgreSQL paths with scripted input. Keep those results out of participant calibration and evaluation.

## Train and load the Siamese browser scorer

Apply all migrations, including `006_browser_sequences.sql`. Install `requirements-research.txt` for training. Keep sequence exports and model artifacts in `study-private`.

1. Assign disjoint **Training**, **Calibration**, and **Held-out test** participant pools. Keep both roles in the same pool. Use one code and account per person. Obtain and record consent before enrolling. In **Security**, enable the encrypted study copy during five-sample enrollment. On a fresh sign-in, choose the participant’s split and sequence consent in **Record a takeover study**. Run controls and handovers as above, then finish before returning control or completing recovery. After recovery if needed, use **Download study sequences** with a fresh passkey. Place the downloads into `study-private/fit`, `study-private/calibration`, and `study-private/test`. Withdrawal removes that run’s encrypted sequences. Profile deletion removes the stored enrollment copy. Keep private downloads under the same withdrawal rules.
2. Use the bundled keyboard transfer artifact in `models/kmt-keyboard`. To regenerate it, run the adapter from the Cadence root with the [public raw KMT data](https://data.mendeley.com/datasets/fnf8b85kr6/1):

```powershell
$source = 'study-private/neural-source'
New-Item -ItemType Directory -Force $source | Out-Null
python -m ml.kmt.keyboard_transfer_lab --data data/raw/kmt --export-keyboard "$source/kmt-keyboard" --domain-report "$source/kmt-domain.json" --output "$source/kmt-fit.json" --arms bigru-random --seeds 42 --threads 1 --steps 48
```

3. From the app repo, fit and freeze before opening the held-out exports. At least two training owners need both usable genuine and takeover probes. Calibration and evaluation each need at least two different owners per run type and two takeover actors to produce a report. Five per role in calibration and held-out is the promotion floor. Recruit above that floor for a useful estimate.

```powershell
python -m ml.browser_v1.neural_study fit --fit study-private/fit --calibration study-private/calibration --keyboard models/kmt-keyboard --output study-private/browser-model --max-control-frr 0.10
python -m ml.browser_v1.neural_study evaluate --test study-private/test --artifact study-private/browser-model
```

4. Set `$env:BBA_BROWSER_NEURAL_PATH = 'study-private/browser-model'` and restart the API with the same profile key. Use **Practice again** to build the five-shot neural centroid for the installed artifact. Neural scores appear in shadow alongside the statistical decision. Set `BBA_BROWSER_NEURAL_SHADOW_ARM` to `scratch` or `transfer` to inspect a specific arm, then enroll for that model. Set `BBA_BROWSER_NEURAL_PROMOTE=true` only after reviewing a matching `evaluation.json` with `promotable: true`. Promotion uses that plan’s frozen session thresholds. The statistical scorer remains active when there is no compatible neural profile or no approved promotion. A temporarily unavailable promoted neural prediction abstains while preserving any existing passkey requirement.

The pipeline compares both neural variants, the statistical scorer, and equal-score blends on identical windows. The transfer arm freezes the compatible KMT keyboard convolution and normalization and fine-tunes the remaining keyboard layers. Both neural arms learn the pointer branch on browser sequences. New training includes eight two-input, two typing-only, and two mouse-only triplets per batch. All three recordings in a triplet use the same inputs. The report ranks and calibrates two-input checks and confirms the frozen candidate on held-out controls and takeovers. `BBA_BROWSER_STUDY_SOURCE=scripted-fixture` marks software-test captures in development and makes them ineligible for promotion. Run the existing pruning command to expire run sequences after seven days and stored study enrollment copies after 30 days.
