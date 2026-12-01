# Phase 3 backend correctness and runtime

Logout and pilot commit paths share a PostgreSQL transaction-scoped session lock. A capture can be processed without holding a database connection. Its result can commit only after rechecking revocation and the profile revision. If logout commits first, the in-flight score cannot add evidence. If the observation commits first, it was authorized at that point. Credential assertions, action grants and in-flight profile mutations are tied to the credential used to authorize them. Rotation invalidates outstanding tickets and grants across the account's sessions.

A deadline bounds how long a caller waits for inference. A running native job keeps its slot after timeout until it actually exits. The backend does not build an unbounded waiting queue. A timed-out request writes no score or replay digest. The client can request a fresh ticket after a transient failure. A digest for a successfully committed recording is still rejected under a fresh ticket, including from another login of the same account. Stale profile, constraint and database failures leave no orphan digests.

Profiles remain Fernet-encrypted and authenticated against the account and bundle. The application receives the key through its secret environment. The repr hides it. Preserve a protected backup or require verified re-enrollment when replacing it. The existing envelope does not bind the profile revision within the same user and bundle. A trusted database operator could restore older encrypted bytes in that namespace. Review database operator access, retained snapshots, and key rotation before production. Profile deletion removes related live pilot data. Existing pruning handles expired proofs and sessions, 24-hour replay digests, and seven-day score windows. The coordinator separately controls participant exports and withdrawals. Service responses leave score, template, raw event and internal database details private.

Registration and rotation preserve independent passkey requirements. Lost-authenticator recovery remains an identity-verification and operational decision. Telemetry remains controlled by the client, so a fresh ticket and duplicate protection cannot attest that a human performed the behavior.

## Reproduce

Use the [local pilot setup](BROWSER_RISK_PILOT.md#run-locally) with all migrations and a disposable PostgreSQL database. Use the same disposable server settings in the benchmark terminal. The inference deadline defaults to `BBA_BROWSER_INFERENCE_TIMEOUT_MS=2000`. The optional browser smoke exercises Chromium with a virtual authenticator. The performance command records HTTP and connection overhead separately from JSON validation, preprocessing, encoding, similarity, executor dispatch and a representative database commit. The paired load records total offered requests, successes, rejections, throughput, RSS and latency percentiles.

```powershell
$env:PYTHONPATH = (Get-Location).Path
python scripts/benchmark_browser_runtime.py --bundle models/browser-smoke --port 8019 --load --workers 2 --cold-samples 2 --server-pid $uvicornProcessId --output runtime120.json
python scripts/benchmark_browser_runtime.py --bundle models/browser-smoke --port 8019 --load --workers 4 --accounts 28 --per-account 14 --cold-samples 2 --server-pid $uvicornProcessId --output runtime392.json
python scripts/smoke_browser_v1.py --chrome
```

Run the tests from a fresh terminal with no server `BBA_*` overrides. Set `$testDatabaseUrl` to a separate disposable PostgreSQL database.

```powershell
$env:TEST_DATABASE_URL = $testDatabaseUrl
python -m pytest -q
npm --prefix frontend test
```

Executor dispatch is measured with a warm idle thread. The process rejects work at the concurrency boundary, so there is no intentional application inference backlog to time. HTTP scheduling and database lock wait contribute to request timing. Cold bundle measurements load weights within an already imported Python process. Percentiles on small samples are avoided. The harness keeps connections open for scoring and fails on unexpected account or bundle state.

[PostgreSQL transaction-scoped advisory locks](https://www.postgresql.org/docs/16/explicit-locking.html#ADVISORY-LOCKS).

## Local results

The records below used a native Windows Python process, a local PostgreSQL 16 container, the original synthetic bundle, two inference slots, persistent IPv4 connections, and distinct disposable accounts. Latency includes ticket issuance and scoring and summarizes all offered attempts. Worker initialization is included in throughput.

| Run | Offered / accepted / rejected | Offered/s / accepted/s | p50 / p95 / p99 | Process RSS | Server CPU seconds per wall second |
| --- | ---: | ---: | ---: | ---: | ---: |
| Phase 2, two workers | 120 / 120 / 0 | 14.23 / 14.23 | 57.87 / 74.99 / 87.35 ms | See Phase 2 evidence | See Phase 2 evidence |
| Phase 3, first two-worker run | 120 / 120 / 0 | 11.37 / 11.37 | 73.44 / 212.57 / 368.23 ms | 232 MiB | — |
| Phase 3, repeat two-worker run | 120 / 120 / 0 | 8.26 / 8.26 | 92.55 / 105.30 / 136.11 ms | 87 MiB | 1.06 |
| Phase 3, first four-worker run | 392 / 358 / 34 | 21.53 / 19.67 | 97.18 / 137.34 / 199.39 ms | 163 MiB | — |
| Phase 3, repeat four-worker run | 392 / 351 / 41 | 14.65 / 13.12 | 116.99 / 145.22 / 236.13 ms | 160 MiB | 1.41 |

Both Phase 3 two-worker runs were slower than the Phase 2 reference. Variability was substantial on the shared host. These measurements do not isolate a particular code change. Four-worker busy responses made up 8.67% and 10.46% of offered windows. No requests were silently dropped by the harness. In the four-worker repeat, successful requests took 119.69/145.26/197.71 ms at p50/p95/p99. Busy requests took 66.72/84.41 ms at p50/p95, and the sample is too small for a reported p99. RSS is a process snapshot. CPU is shown only for repeats taken with counters sampled immediately at the end of load.

The two-worker profiling runs gave p50 ranges of 0.09–0.22 ms for JSON validation, 0.19–0.37 ms for preprocessing, 8.87–15.42 ms for the isolated warm encoder, 0.005–0.013 ms for similarity, 0.04–0.06 ms for idle executor dispatch and 13.17–14.18 ms for a representative guarded PostgreSQL observation transaction. The transaction's p95 was 16.64–18.00 ms. Cold bundle load plus first encode was 19.12–35.42 ms p50 across eight measurements per run within an imported process. The isolated encoder and combined preprocessing/encode were measured in separate timing loops. Their percentiles do not add to end-to-end percentiles. No intentional inference queue exists. These profiles favor repeating request and transaction profiling under controlled load before adopting an alternate runtime.

Fresh HTTP using a reusable client took about 4–13 ms on IPv4 and 2.04–2.06 s under the hostname. `localhost` resolved to `::1` first and the IPv6 connect was refused after about two seconds on this host. Retained health requests were about 3–6 ms under either address. This is a local socket-binding and connection-reuse effect. Each fresh-address estimate used two samples.

The final clean run passed 928 app Python tests with PostgreSQL and no skips. An earlier run inherited the live service environment and failed two default CORS configuration tests. The separate test terminal above resolves that conflict. All 99 frontend tests, the Vite production build, the Compose configuration check, and Chromium through the local API and database passed. A virtual authenticator performed registration and rotation. The smoke also covered assigned study export, shadow scoring, profile deletion and server logout. The KMT Python suite passed all five tests.
