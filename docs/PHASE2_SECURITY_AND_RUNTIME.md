# Phase two security and runtime

## Session and credential boundaries

| Risk | Implemented behavior | Remaining scope |
| --- | --- | --- |
| Leaked or stale bearer session | Logout records a user-bound session digest until its signed expiration. The existing user lookup checks revocation in the same indexed query. PostgreSQL persists revocation across API processes. | Browser bearer storage remains in use. A request that already passed its authorization checkpoint can finish. |
| Client-controlled behavioral telemetry | Strict schemas, bounded body and capture limits, per-account quotas, single-use session-bound tickets, and exact duplicate detection. A score window, current profile revision, and its accepted payload digest commit together. | Fresh, plausible client telemetry is still untrusted. The controls do not attest human presence. |
| Overload or stale model | Inference uses fixed concurrency. A busy response consumes the ticket and allows a client that retained the capture to retry with a fresh ticket. Profile version and revision are checked before the observation commits. | Tune concurrency only with a larger measured workload. |
| Stolen password or enrollment poisoning | Each sensitive action uses an independent user-verified WebAuthn assertion and a purpose-bound one-use grant. Enrollment references remain immutable until authenticated replacement. | The first passkey can be provisioned by someone controlling an account password. Lost-authenticator identity recovery needs a verified channel and operational review. |
| Credential replacement | Replacement requires the current passkey plus a fresh user-verified registration. The repository swaps only the credential observed at the start of the ceremony and invalidates outstanding grants and challenges in that transaction. Authorization by the old credential and grant creation also share one transaction. | Device and authenticator compatibility beyond the tested virtual Chrome authenticator needs verification. |
| Database or model outage | Database-authenticated routes require a valid current account and fail on unavailable state. The independent sensitive action uses WebAuthn and works with the biometric model offline. | Monitor local failure symptoms before extending the pilot to real use. |

The pilot remains in shadow mode. Account recovery with only a password, biometrics, or knowledge of a recorded score is intentionally unavailable. Revocation does not require loading a model. The database-less development mode keeps revocations in process memory. Apply the updated idempotent `002_create_users.sql` migration and all outstanding migrations before starting an existing PostgreSQL deployment. The existing `prune_browser_pilot.py` command now removes expired revocation rows.

The browser shows a distinct fallback when it cannot confirm server sign-out. Clearing the tab in that state removes local browser credentials. It cannot confirm that the server revoked the session.

## Runtime benchmark

The component benchmark verifies that both names resolve only to loopback. It times address lookup, direct address connection attempts, default connection, fresh HTTP with and without recreating an HTTP client, persistent HTTP, cold bundle load and first encode, the warm feature transform, warm encoder, and a trivial PostgreSQL round trip. The live load uses separately authenticated synthetic fixture accounts with one request at a time per login session, time-matched client limits, a fixed two-slot inference limit, and an isolated PostgreSQL database. A load trial records errors and response codes, p50/p95/p99 where there are enough samples, server RSS, and CPU seconds per wall second. Small cold batches show medians only.

On this Windows host, `localhost` returned `::1` before IPv4. Four direct IPv6 attempts to the IPv4-only listener failed with Winsock 10061 and a median about 2.04 seconds. The successful IPv4 path took under 1 ms in the same fresh TCP measurement, while name resolution itself took well under 1 ms. The persistent health requests were in the low single-digit milliseconds. The browser can retain `http://localhost:5189` as its WebAuthn origin while an explicit `http://127.0.0.1:8019/api/v1` is used for the IPv4-only development API. The production Compose configuration continues to support a same-origin HTTPS reverse proxy.

Use the local setup in the [pilot guide](BROWSER_RISK_PILOT.md#run-locally). With its synthetic bundle, ephemeral PostgreSQL database, and the same app environment configured in the benchmarking terminal, run the following. Obtain the server PID from the local Uvicorn startup message if CPU and RSS are needed.

```powershell
$env:PYTHONPATH = (Get-Location).Path
python scripts/smoke_browser_v1.py --chrome --load 12
python scripts/benchmark_browser_runtime.py --bundle models/browser-smoke --port 8019 --load --server-pid $uvicornProcessId --workers 2 --output runtime-2.json
python scripts/benchmark_browser_runtime.py --bundle models/browser-smoke --port 8019 --load --server-pid $uvicornProcessId --workers 4 --output runtime-4.json
```

The benchmark creates and removes its own synthetic-only accounts. Use the disposable database, not a database with real users. For a network-only and model-only run, omit `--load`.

References: [NIST authenticator and session guidance](https://pages.nist.gov/800-63-4/sp800-63b.html), [W3C WebAuthn registration and assertion](https://www.w3.org/TR/webauthn-3/).

## Measured local results

Windows development host, IPv4-only Uvicorn, PostgreSQL 16 in local Docker, CPU PyTorch 2.6, two intra-op threads, ten independently authenticated synthetic accounts. Each load used 120 attempts, persistent clients, and the existing two-slot limit. Timing includes API routing, authentication and persistence.

| Final workload | Successful / requested | Successes/s | p50 / p95 / p99, ms | Error rate |
| --- | ---: | ---: | ---: | ---: |
| Two workers | 120 / 120 | 14.23 | 57.87 / 74.99 / 87.35 | 0% |
| Four workers | 102 / 120 | 16.60 | 87.95 / 137.56 / 148.07 | 15% busy |

The earlier runs before transactional scoring and deduplication were 120/120 at two workers and 106/120 at four, with p95 of 66.98 and 100.56 ms. The samples reflect a shared development host, and the feature was retained for correctness. CPU use in the final test was roughly 1.1–1.2 CPU seconds per wall second, with 224–242 MB server RSS. Both worker counts used the same safety limits. Tail estimates are uncertain at 120 requests.

Cold bundle load plus first encode took 19–21 ms p50 (eight runs, already imported Python). Warm feature preprocessing was 0.14–0.19 ms p50. Warm encoding including preprocessing was 6.74–8.05 ms p50 and 9.62–9.98 ms p95. A retained trivial database round trip was 1.02–1.12 ms p50. Full API scoring still includes several database and authorization operations.

Fresh HTTP with an existing client and no keep-alive took 4.4–6.8 ms p50 with IPv4 and about 2.05 s with the hostname. Recreating the client cost another 631–650 ms p50 on this setup. With established persistent connections, health p50 was about 2.4–2.6 ms for both hostnames. The smoke test now defaults to the explicit IPv4 API while retaining the configured browser WebAuthn origin.

## Final verification

The final app run passed 920 Python tests against isolated PostgreSQL with no skips, 99 frontend tests, and a Vite production build. The KMT suite passed five tests. Chromium with a virtual authenticator exercised registration, active-passkey replacement, post-rotation step-up, enrollment, sparse and eligible shadow scoring, deletion, persisted logout, task-card loading, inadequate-signal feedback, and local export. Intermediate overlapping test runs exposed globally reused fixture credential IDs. The fixture now scopes IDs to its random user, and the final suite ran against a fresh database.
