# Browser pilot runtime closure

The scoring request previously consumed its ticket, committed, and checked out another connection to read the profile. It now consumes the bound ticket and reads the current profile in one guarded PostgreSQL statement. Separate statements still acquire the transaction-scoped session lock and read revocation after that lock is acquired. Inference still runs outside the transaction. Persistence still checks revocation, locks and checks the exact profile revision, and commits deduplication and the observation together. A timed-out or overloaded request grants no sensitive action and writes no score. The existing passkey binds each sensitive grant to its live credential and login session.

## Comparable local measurements

Windows on an Intel i5-1135G7, Python 3.12, CPU PyTorch, loopback PostgreSQL 16 and persistent IPv4 HTTP. Each variant had its own fresh API process on the same disposable DB. The benchmark used the same hashed synthetic smoke bundle and qualified multimodal windows. The main experiment ran three 120-window trials per variant, alternating order, with two HTTP workers, two inference slots and ten distinct test accounts. Load tests ran separately from ML training and application regression suites. Other processes on the Windows host were still active.

| Variant | Success / reject across runs | Offered/s and success/s | p50 / p95 / p99 | API CPU seconds / second | API RSS range |
| --- | ---: | ---: | ---: | ---: | ---: |
| Phase 3 path, 2 Torch threads | 360 / 0 | 12.40 / 12.40 | 72.53 / 119.22 / 134.44 ms | 1.20 | 237–238 MiB |
| Current path, 2 Torch threads | 360 / 0 | 12.66 / 12.66 | 70.04 / 107.55 / 121.76 ms | 1.19 | 236–238 MiB |
| Current path, 1 Torch thread | 360 / 0 | 13.96 / 13.96 | 60.72 / 69.80 / 87.32 ms | 0.37 | 237–238 MiB |

Values are medians of per-run statistics. All percentiles cover the ticket-plus-score request pair. The Phase 3 path had p95 77.65–142.42 ms. The current path with two threads had p95 107.49–125.44 ms and one run had p99 578.69 ms. The one-thread current path had p95 68.49–77.94 ms. Those spreads matter for interpreting the earlier Phase 2 single-run p95 of about 75 ms and the Phase 3 repeats of 105–213 ms.

The transaction consolidation saved one observed SQL execute, one connection checkout and one commit per scoring request. At two Torch threads, successful scoring SQL p95 fell from 44.88 ms to 32.68 ms. The per-request commit subtotal fell from 16.64 ms to 9.09 ms. With the current code, one Torch thread reduced the encoder p95 from 16.38 ms to 11.50 ms, SQL p95 to 21.10 ms, and guarded observation transaction p95 from 26.34 ms to 15.24 ms. The median API process used about 23,000 reported context switches per run at one thread versus about 194,000 at two. Host CPU was 53–55% in one-thread runs and 65–75% across the current two-thread runs, measured over the whole benchmark call.

Connection checkout was under 0.12 ms at p95. Under the current one-thread path, the two advisory lock calls per successful score totaled 6.82 ms at p95, the three revocation-containing queries totaled 5.72 ms, and the profile revision-lock query took 1.89 ms. Those are client-observed timings including DB communication. Requests for an account were sequential, so the baseline does not measure intentionally conflicting same-account writers. Application worker dispatch was under 0.5 ms at p95 with two HTTP workers. The inference semaphore rejects excess work immediately and has no waiting queue. Preprocessing p95 was about 1.02 ms at one thread. Stages overlap and their percentiles are not additive.

The repeatable causes on this host were excess per-request DB work and CPU pressure at two Torch threads. The before-path repeat sometimes met the historical p95, so the earlier snapshots cannot be decomposed precisely. The measurements do not support weakening the locks, adding caching for revocation, or replacing the encoder.

| Four-worker run, 392 offered each | Success / busy | Offered/s and success/s | p50 / p95 / p99 | API CPU seconds / second | API RSS |
| --- | ---: | ---: | ---: | ---: | ---: |
| Phase 3 path, 2 Torch threads | 353 / 39 | 21.51 / 19.37 | 93.19 / 118.56 / 150.27 ms | 1.46 | 241 MiB |
| Current path, 2 Torch threads | 372 / 20 | 22.45 / 21.30 | 86.12 / 129.73 / 154.57 ms | 1.66 | 242 MiB |
| Current path, 1 Torch thread | 364 / 28 | 23.37 / 21.70 | 80.97 / 124.36 / 167.62 ms | 0.68 | 241 MiB |

All rejections were explicit HTTP 503 busy responses. These three higher-load runs show the backpressure boundary and acceptance trade-offs. They do not establish a four-worker latency improvement. One Torch thread is the local lab setting for the measured two-worker scenario. Re-run the benchmark before applying that setting to a different host or legacy workload. The earlier Phase 3 measurements document cold startup and the machine-specific fresh IPv6 fallback. [Historical runtime results](PHASE3_RUNTIME.md)

## Reproduction and checks

Create the disposable PostgreSQL instance and apply migrations using the [local pilot guide](BROWSER_RISK_PILOT.md#run-locally). In the benchmark shell set the same `BBA_*` settings and use the existing synthetic smoke bundle. Keep the production and regression databases separate. The instrumented server is local to this script and exposes no timing endpoint. Its per-request traces record status and fixed stage timings.

Use a verified Phase 3 source snapshot or reconstruct it in a **new scratch directory** with the reverse patch in the closure evidence package. The patch affects three pilot files in the scratch copy. These commands assume the app root and an extracted patch.

```powershell
$baseline = 'C:/path/to/new-scratch/phase3-source'
$phase3patch = 'C:/path/to/extracted/evidence/phase3-source.patch'
New-Item -ItemType Directory -Path $baseline | Out-Null
Copy-Item -Recurse -LiteralPath backend,ml,scripts,db -Destination $baseline
git -C $baseline apply --check --ignore-space-change $phase3patch
git -C $baseline apply --ignore-space-change $phase3patch
$env:PYTHONPATH = (Get-Location).Path
python -B scripts/benchmark_browser_closure.py run --baseline $baseline --trial (Get-Location).Path --bundle models/browser-smoke --output runs/runtime-two-workers
python -B scripts/benchmark_browser_closure.py run --baseline $baseline --trial (Get-Location).Path --bundle models/browser-smoke --output runs/runtime-four-workers --workers 4 --accounts 28 --per-account 14 --repeats 1
```

Use a fresh output path and create its parent if necessary. In a clean test shell set only the separate `TEST_DATABASE_URL` and run the regression suites.

```powershell
python -m pytest -q
npm --prefix frontend test
npm --prefix frontend run build
docker compose config --quiet
```

Run `python scripts/smoke_browser_v1.py --chrome --load 8` against the disposable API and UI described in the pilot guide. The smoke uses Chromium's virtual authenticator. It exercises verified registration and rotation, protected summary access, multimodal enrollment, abstention, eligible shadow scoring, replay, deletion, logout, and study export. The smoke validates software behavior using scripted input.

The final run passed 930 app Python tests against isolated PostgreSQL, 99 frontend tests, and five KMT tests. Production build, Compose validation, and the Chromium smoke passed. The first verification run caught an old single-stream enrollment fixture, a planned-block count mistaken for the number of attempts, and out-of-viewport pointer movement in the smoke harness. The final run used qualified enrollment samples and verified all three corrections. All five original checkpoint hashes matched their pre-closure digests.

[PostgreSQL statement-timing scope](https://www.postgresql.org/docs/16/pgstatstatements.html)
