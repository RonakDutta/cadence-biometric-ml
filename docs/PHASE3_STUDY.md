# Browser study operator runbook

The Phase 3 importer binds each attempt to its exact issued task. New cards include an assignment ID and preallocate the fine-grained research groups before collection. The default 36-person roster has 16 base-fit, 6 fusion-fit, 4 validation A, 3 validation B and 7 locked test people. Both the actual typist and claimed account must stay within the same subgroup. Keep the original private manifest and cards for the entire study. Regenerating cards with the same seed creates new pseudonyms.

Use the [volunteer protocol](BROWSER_STUDY_PROTOCOL.md) to obtain consent and schedule appointments. A single coordinator can run the study from a lab workstation. Keep the contact-to-code list, consent records, appointment ledger, and exact retention date separate from timing exports. Explain who will have access, when records will be deleted, how participants can withdraw, and what will happen to analyses already completed. Give each participant only their own task card and appointment instructions. The coordinator confirms the actual typist and their assigned role at each visit.

## Initialize and collect

From the application repository, the coordinator sets up the front end once. Serve it locally for the volunteers. The study path works without a running inference service. At a coordinator-managed machine open the loopback URL. For recording on other devices, the coordinator prepares a trusted HTTPS origin in the private lab before collection so browsers can generate IDs in a secure context.

```powershell
npm --prefix frontend ci
npm --prefix frontend run dev -- --host 127.0.0.1 --port 5193
```

In another terminal, use the installed Python environment from the [pilot setup](BROWSER_RISK_PILOT.md#run-locally).

```powershell
python -m ml.browser_v1.study_admin cards --count 36 --seed 42 --directory study-private/plan
New-Item -ItemType Directory -Path study-private/incoming | Out-Null
python -m ml.browser_v1.study_intake --plan-directory study-private/plan --exports study-private/incoming --report-only --output study-private/progress-00
```

For each visit, open `http://localhost:5193/study` on the coordinator's machine. Load the volunteer's card, confirm their consent, and select the blocks for that visit. Each block requires two practice captures followed by the assigned repetitions. The task uses only the displayed fictional phrase. Participants can pause, discard, or withdraw. Save the JSONL once when the visit is finished and clear the tab before the next volunteer. Give the file a neutral unique name in `study-private/incoming`. If a corrected export replaces an earlier file, retain only the corrected copy in the intake folder. Directory access should be restricted to the coordinator. The browser does not send study timing to the service.

Visits 1 and 2 each contribute five enrollment takes. Schedule visit 2 at least 24 hours after the first and visit 3 at least 24 hours after the last enrollment for both paired participants. Visits 3 and 4 each include four own-account and four assigned-other-account probes. Visit 4 also includes one deliberate sparse capture. Aim for visit 4 within 5–14 days of the first visit. Keep completion, participant support needs, and rescheduling details in the separate appointment ledger.

Run a new progress report after each collection day. The initial report should show 36 participants, 972 planned attempts across 684 task blocks, zero received attempts, and zero completed visits.

```powershell
python -m ml.browser_v1.study_intake --plan-directory study-private/plan --exports study-private/incoming --report-only --output study-private/progress-01
python -m ml.browser_v1.study_intake --plan-directory study-private/plan --exports study-private/incoming --output study-private/intake-01
```

Review `intake-report.json` for counts by pseudonym and visit, including full visits and remaining attempts. The intake rejects duplicates and incorrect assignments during progress checks. Assigned desktop and touchpad takes need both usable streams. Once collection is complete, run the same command without `--report-only` to publish a validated snapshot. An incomplete or invalid run publishes no dataset by default. A documented `--allow-incomplete` run still requires all role, chronology, and split checks. Always use fresh output directories.

For withdrawal during collection, run `retire-collection` below. Continue with the revised `plan` and `incoming` folders. Send updated cards to the affected partners and retire old cards. The command preserves the original assignments of surviving tasks and skips the withdrawn code in both roles. Once intake is published, the `withdraw` command derives a filtered research snapshot. Remove the superseded raw copies and derivative artifacts according to the consent terms. Invalidate old evaluation locks, document lost partner tasks, and verify each group still supports the planned comparisons before fitting. [Withdrawal procedure](BROWSER_STUDY_PROTOCOL.md#operator-instructions)

```powershell
python -m ml.browser_v1.study_admin retire-collection --plan-directory study-private/plan --exports study-private/incoming --participant $withdrawnStudyId --output study-private/revised-01
$r = 'study-private/intake-01'
python -m ml.browser_v1.study_admin inspect --recordings "$r/recordings.jsonl" --plan "$r/split.json" --output study-private/completeness.json
python -m ml.browser_v1.study_admin withdraw --recordings "$r/recordings.jsonl" --plan "$r/split.json" --participant $withdrawnStudyId --output study-private/withdrawal-01
```

The export uses local calendar dates. Check the 24-hour spacing on the coordinator's schedule. A seven-person final group offers about 56 targeted attempts before abstentions and repeat-actor dependence. Use this cohort for feasibility and between-person variability. Low-FAR assurance requires a larger independent cohort.

## Develop, then open a locked study once

The dev runner fits scalers and base models on fit owners. Fusion sees separate owners. Validation A and B alternate threshold calibration and assessment. Browser development runs do not score the test group. Statistical, neural, early and late arms share the same probe pool. For transfer development, repeat the same dev command with `--transfer <keyboard-artifact-dir> --transfer-mode frozen`, `partial`, or `full` and unique output paths. Label these reports by mode.

```powershell
$r = 'study-private/intake-01'
python -m ml.browser_v1.hybrid_lab --recordings "$r/recordings.jsonl" --plan "$r/split.json" --steps 36 --seeds 42 43 --output study-private/dev-scratch.json
# Set this path to the keyboard-only artifact prepared using the KMT research protocol.
$transfer = 'C:/path/to/kmt-keyboard-artifact'
foreach ($mode in 'frozen','partial','full') {
  python -m ml.browser_v1.hybrid_lab --recordings "$r/recordings.jsonl" --plan "$r/split.json" --steps 36 --seeds 42 43 --transfer $transfer --transfer-mode $mode --output "study-private/dev-${mode}.json"
}
python -m ml.browser_v1.hybrid_lab --recordings "$r/recordings.jsonl" --plan "$r/split.json" --freeze-from study-private/dev-scratch.json --select-arm statistical --select-k 5 --select-far .05 --select-seed 42 --output study-private/final.lock.json
python -m ml.browser_v1.hybrid_lab --recordings "$r/recordings.jsonl" --plan "$r/split.json" --locked-browser-test --lock study-private/final.lock.json --output study-private/final.json
```

The freeze command shown nominates the statistical arm as an example. Choose and document the primary arm from real development evidence before scoring. For a transfer arm include the same artifact and mode in freeze and final commands. The lock binds the corpus, manifest, selected arm, k, validation FAR, draw, fitted weights, training seed, preprocessing and scoring source, and key Python package versions. It is marked used in this directory on execution. The runner computes the selected arm's cutoff from both validation halves before obtaining its test scores. Keep the test export and the used marker under coordinator control. A failed evaluation or a new lock requires an explicit documented decision, and a new independent test group if the old test scores influenced the decision to change policy.

The 36-card plan, private export handling, validation, withdrawal filtering, and local evaluation lock were exercised as software workflows. Trial-quality and completion with actual volunteers, real performance, calibration assurance and transfer utility remain unmeasured.
