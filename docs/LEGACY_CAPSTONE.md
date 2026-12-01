# Behavioral Biometric Authentication

Cadence provides opt-in continuous behavioral authentication. The [live setup and takeover evaluation guide](docs/CADENCE_ADAPTIVE.md) covers enrollment, browser scoring, session restriction, and passkey recovery. The [shadow pilot](docs/BROWSER_RISK_PILOT.md), [browser research guide](docs/RESEARCH_GUIDE.md), and offline KMT benchmarks remain available for their original protocols.

| Evidence | Scope |
| --- | --- |
| Historical KMT benchmark | The training repository reproduced EXP-03 on 20 previously scored, held-out account owners. The public impostor recordings lack actual-typist IDs. |
| Current KMT development | Modality, fusion, and embedding ablations reuse the 52 training and 16 validation owners. These are exploratory results on the native KMT task. |
| Synthetic browser experiments | Validate the collector, serving pipeline, and calibration diagnostics using artificial inputs. |
| Genuine browser-native performance | Awaiting opt-in participant data. Chromium and PostgreSQL integration tests verify software behavior. |

## Legacy capstone record

The sections below retain the original capstone architecture, deployment notes, and experiments. Their status and manual-verification statements describe that historical audit. The browser pilot has since passed separate local Chromium integration and PostgreSQL regression testing.

## 1. Project Overview

The legacy prototype captures keystroke timing and mouse trajectories, reduces sessions to numeric features, and compares a frozen Siamese embedding to an enrolled centroid using Euclidean L2 distance. The separate browser pilot uses its own feature contract, bundle, and cosine scorer.

Its intended role is to contribute a **continuous second behavioral signal alongside** a primary credential, so the system can notice when the person at the keyboard is not the person who enrolled. It is not a replacement for a primary factor and not a standalone authenticator.

The legacy threshold was calibrated on synthetic development data. Sections 33–39 preserve the historic manual audit and model validation limitations.

The frozen artifact's own `notes` field states: *"synthetic-development artifact. Regenerate the preprocessing artifact and recalibrate the threshold from real enrolment data before any real-world deployment."*

## 2. Project Status

Two questions are answered separately and must not be conflated: **does the software work?** and **does the model work?** The first is answered affirmatively with limitations; the second is not.

| Layer | Status | Basis |
|---|---|---|
| Legacy engineering implementation | Integrated prototype | Historical capstone audit |
| Manual runtime working verification | **COMPLETED WITH LIMITATIONS** | See section 33 |
| Scientific model validation | **LIMITED / PARTIAL** | Gates `NOT_EVALUABLE`, `FAIL`, or structurally unsatisfied (34–39) |
| Production biometric efficacy | **NOT ESTABLISHED** | No real-data discrimination; always-reject baseline outperforms the model |
| Deployment | **Oracle Cloud deployment: ON HOLD** | No deployment performed |

**Manual runtime working verification** covered the main flow: registration → login → behavioral enrollment capture → enrollment submission → one-shot verification → continuous verification → re-verification → logout, including TLS termination, health and readiness endpoints, and protected-route gating after logout (section 33). Its results are **observed functional behavior, not a statistical performance evaluation.**

These layers are deliberately reported separately and **not** reconciled into a single success claim. The software executes; the model is not validated. Nothing in section 33 is evidence that the approach discriminates genuine from impersonated behavior on real data.

## 3. Key Features

- **Passive browser capture** of keystroke and mouse events with timestamps; no key identity, key text, or click targets are collected.
- **Chronological event-order pairing** of `keydown`/`keyup` into press-release pairs; `mousedown`/`mouseup` preserved as distinct events.
- **Frozen preprocessing** — a scaler fitted offline and applied only as a transform. Probe data never fits preprocessing parameters.
- **Siamese CNN + GRU encoder** producing a 128-dimensional embedding.
- **Enrollment** from one or more sessions into a per-user centroid; **one-shot verification** of a single probe session; **continuous verification** of bounded windows during a session.
- **Session-scoped, fail-closed re-verification gating** — never an account-wide lockout.
- **Argon2id password hashing** and HS256 JWT bearer tokens.
- **TLS reverse proxy** as the single public edge, so browser and API share one same-origin HTTPS path.
- **46 pytest test files** across preprocessing, model, API, auth, gating, observability, and PostgreSQL integration.
- **Redis is NOT implemented.** No cache, queue, or session broker exists; all state lives in PostgreSQL.

## 4. System Architecture

`compose.yaml` defines five services in a strict dependency chain `db -> migrate -> backend -> frontend -> proxy`:

| Service | Image / build | Host ports | Role |
|---|---|---|---|
| `db` | `postgres:16-alpine` | none | PostgreSQL; named volume `postgres_data` |
| `migrate` | `postgres:16-alpine` | none | One-shot deterministic SQL migration runner |
| `backend` | `backend/Dockerfile` | none | FastAPI + uvicorn on internal `:8000` |
| `frontend` | `frontend/Dockerfile` | none | nginx serving the built SPA on internal `:80` |
| `proxy` | `proxy/Dockerfile` | `80:80`, `443:443` | TLS terminator, sole public edge |

Properties verified in `compose.yaml`: **only `proxy` publishes host ports**, so the browser talks to one HTTPS origin; **HTTP redirects to HTTPS**; **TLS 1.2 and 1.3 only**; routing sends `/api/`, `/health`, `/health/ready`, `/docs`, `/openapi.json`, `/redoc` to the backend and everything else to the frontend SPA with deep-link fallback, and unknown `/api/` paths do **not** fall through to the SPA; **`VITE_API_BASE_URL` defaults to the relative `/api/v1`**; **`BBA_CORS_ORIGINS` is pinned to one explicit origin**, never `*`; **`BBA_ENVIRONMENT` is pinned to `production`** so fail-closed validation and structured JSON logging are always active; **frozen ML artifacts are mounted read-only** from `./models` to `/app/models`; and **no secret is hard-coded** — every secret comes from a git-ignored `.env`.

## 5. Detailed Component Architecture

- **Collector** — `frontend/src/lib/collector.js` and `hooks/useCollector.js` record `keydown`/`keyup` and `mousemove`/`mousedown`/`mouseup` with timestamps.
- **Pages** — `landing`, `registration`, `login`, `pages/CollectorPage`, `enrollment`, `verification`, `continuous`, each composed from small components under `src/<feature>/components/`.
- **API client** — `frontend/src/api.js`: same-origin base URL, bearer headers, timeout and error handling.
- **Browser session** — `frontend/src/auth.js` stores the access token and username under `bba.session.v1`. The sign-out button revokes the current bearer session through the backend and clears local state after confirmation. The tab can also clear its own credentials when the server is unreachable.
- **Router** — `frontend/src/router.jsx`: `/`, `/register`, `/login`, `/collector`, `/enrollment`, `/verification`, `/continuous`.
- **Backend** — `backend/app/`: `main.py` registers routers; `routes/` holds `root`, `health`, `auth`, `verification`; `dependencies.py` provides lazy ML/profile/user/session-state providers; `config.py` parses the environment with fail-closed validation.
- **Repositories** — `ProfileRepository`, `UserRepository`, `SessionStateRepository`, each an abstract contract plus a PostgreSQL implementation.
- **ML service** — `services/ml_service.py` lazily loads the three frozen artifacts on first use and orchestrates preprocess → encode → compare.
- **ML package** — `ml/preprocessing/`, `ml/encoder/` (`cnn_gru.py`, `input.py`), `ml/evaluation/`, `ml/verification/siamese.py`.
- **Proxy** — `proxy/nginx.conf`: TLS, redirects, routing, security headers.

## 6. End-to-End Data Flow

1. The collector records raw keyboard and mouse events.
2. The client assembles a raw session: `session_id`, `started_at`, `ended_at`, optional `timestamp_source`, `keyboard_events`, `mouse_events`.
3. The client POSTs it to a protected endpoint with a bearer token.
4. Pydantic validates at the schema boundary; non-finite floats (`NaN`, `±inf`) are rejected with 422 before any ML code runs. Caps enforced: ≤ 16 sessions per enrollment request, ≤ 20000 total events per session, session id ≤ 128 chars, `user_ref` ≤ 64 chars.
5. The ML service applies the **frozen** preprocessing transform.
6. The encoder produces a 128-dimensional embedding, compared to the stored centroid by Euclidean L2 distance.
7. Decision is `VERIFIED` iff `distance <= threshold`, the threshold always coming from the frozen artifact.
8. Only small documented fields are returned. **Raw events, embeddings, centroids, and scaler internals are never echoed back.**

## 7. Authentication Flow

`POST /api/v1/auth/register` (public) hashes the password with **Argon2id** (`argon2.PasswordHasher` defaults: 64 MiB memory, time cost 3, parallelism 4, per-password salt) and stores only the hash; duplicate usernames are rejected by the database unique constraint with 409, and the response carries only `id`, `username`, `created_at`. `POST /api/v1/auth/login` (public) verifies the password and issues an **HS256 JWT** whose payload is exactly `{sub, iat, exp}`, returned as `{access_token, token_type: "bearer"}`.

Verified properties (`routes/auth.py`, `auth/security.py`): an unknown username and a wrong password produce the **identical** 401 `invalid_credentials`, so account existence is never disclosed; a random per-issuance nonce makes two logins in the same `iat` second distinct token strings without changing the payload shape; the password and its hash are never returned or logged and the token carries no sensitive data; there is **no default JWT secret**, so an empty `BBA_JWT_SECRET_KEY` fails closed with 503 `auth_unavailable` rather than signing with a weak key; and the default access-token lifetime is 30 minutes.

The authenticated identity is the **only** source of authorization: a body `user_ref` must equal the authenticated username or the request is refused with 403 `forbidden`.

## 8. Enrollment Flow

`POST /api/v1/enrollment` (bearer required, `201` on success): the token is validated and the authenticated username becomes the profile key; the session-scoped behavioral gate is checked, so a session requiring re-verification is refused with 403 `reverification_required`; an optional body `user_ref` must match the authenticated username; an existing profile yields 409 `profile_exists` and is **never** silently overwritten; one or more raw sessions (max 16) are validated and preprocessed; each is encoded and the embeddings aggregated into a centroid, which is persisted with its dimension and session count. Response: `{user_ref, status: "enrolled", embedding_dimension, session_count}`. `user_ref` is identity metadata only — never a model feature, never authentication.

## 9. One-Shot Verification Flow

`POST /api/v1/verification` (bearer required) accepts **exactly one** probe session. The token is validated and the authenticated username is the profile key; the session-scoped gate is checked first and fails closed with 403 `reverification_required` when blocked; an unknown user yields 404 `profile_not_found`; the probe is preprocessed with the frozen transform, encoded, and compared to the stored centroid by Euclidean L2 distance; and the decision is `VERIFIED` iff `distance <= threshold`. Response: `{user_ref, decision, distance, threshold}`. The threshold **always** comes from the frozen artifact — a client-supplied threshold is not supported and is ignored.

## 10. Continuous Verification Flow

`POST /api/v1/continuous-verification` (bearer required) evaluates one bounded window during an authenticated session. The schema extends `RawSession` with `extra="forbid"`, so the body is behavioral data **only** and identity fields are rejected with 422, making the JWT identity the sole profile selector. This endpoint is **intentionally not gated** — it is the recovery path a user needs to clear a re-verification block. A `VERIFIED` window calls `mark_verified`: state → `verified`, `consecutive_suspicious` → 0, `last_verified_at` → now. A `SUSPICIOUS` window calls `mark_suspicious`: state → `reverification_required`, `consecutive_suspicious` +1, `last_verified_at` preserved. Response: `{decision, distance, threshold, session_state, consecutive_suspicious, last_verified_at}`.

`GET /api/v1/continuous-verification/state` returns the same state fields read-only, so the frontend can restore UI truth from the server after a refresh instead of trusting client storage.

## 11. Re-verification Flow

Every login session carries a server-authoritative behavioral state in `behavioral_session_states`: `verified` or `reverification_required`.

```
login -> new JWT iat -> new session_id -> clean state (verified, count 0)
                                                        |
              continuous window SUSPICIOUS               v
        +----------------------------------------> reverification_required
                                                        |
      POST /enrollment   -> 403 reverification_required |
      POST /verification -> 403 reverification_required |
                                                        |
              continuous window VERIFIED                 v
        +----------------------------------------> verified  (count reset to 0)
```

Verified in `routes/verification.py` and `repositories/session_state_repository.py`: the gate is **per-session and behavior-driven**, inspecting only the current login's own row; it is **never an account-wide lockout**, since a `SUSPICIOUS` window affects the session and not the account; it **fails closed**, refusing protected actions while the state is `reverification_required`; the continuous-verification POST is **exempt**, so a blocked user always has a route back to a verifiable session; a fresh login derives a **new `session_id` from the JWT `iat` claim**, so it inserts a clean row rather than inheriting the previous login's state; row creation is **race-safe**, with concurrent first touches converging on one row; and only aggregate, non-sensitive flags and timestamps are stored — never raw events, embeddings, centroids, characters, passwords, tokens, or secrets.

## 12. Repository Structure

```
.
├── README.md              # this document
├── compose.yaml           # five-service container stack
├── pytest.ini             # pytest configuration
├── requirements.txt       # Python dependencies, grouped by phase
├── backend/               # FastAPI application
│   ├── Dockerfile
│   └── app/
│       ├── main.py            # app + router registration
│       ├── config.py          # environment parsing, fail-closed
│       ├── dependencies.py    # lazy providers
│       ├── schemas.py         # Pydantic request/response models
│       ├── auth/              # Argon2id hashing, JWT, auth schemas
│       ├── routes/            # root, health, auth, verification
│       ├── repositories/      # profile, user, session-state
│       ├── services/          # ML service, profile store
│       └── logging_config.py  # structured JSON logging
├── frontend/              # React + Vite SPA
│   ├── Dockerfile
│   ├── nginx.conf         # SPA fallback + asset caching
│   └── src/
│       ├── router.jsx     # route table
│       ├── api.js         # same-origin API client
│       ├── auth.js        # browser session storage
│       ├── lib/  hooks/  components/    # collector, shared UI
│       ├── landing/  registration/  login/
│       ├── enrollment/  verification/  continuous/
│       └── pages/CollectorPage.jsx
├── proxy/                 # TLS-terminating nginx reverse proxy
│   ├── Dockerfile
│   ├── nginx.conf
│   └── certs/             # generated dev certs (git-ignored)
├── db/migrations/         # 001 profiles, 002 users, 003 session states
├── ml/                    # preprocessing, encoder, evaluation, verification
├── models/                # three frozen inference artifacts
├── dataset/  data/  baseline/  results/  notebooks/  docs/
├── scripts/               # generate_dev_certs.sh, dataset/train/export tools
└── tests/                 # 46 pytest files
```

## 13. Prerequisites

- **Docker Engine** with **Docker Compose v2** (`docker compose`, not `docker-compose`).
- **Git** — the three frozen ML artifacts are tracked in Git precisely so `git clone` delivers them.
- **Bash** to run `scripts/generate_dev_certs.sh`, and the **OpenSSL** it uses.
- **TCP ports 80 and 443 free**, since the proxy publishes both.
- **Memory to build the backend image** — the CPU-only PyTorch install dominates, needing roughly 1.5–2 GB available RAM.
- **Node.js is not required on the host**; the frontend builds inside its Docker image and `VITE_API_BASE_URL` is a build argument.

Host-local (non-container) Python work additionally needs **Python 3.14** and a virtual environment.

## 14. Environment Configuration

Copy the tracked template and fill in real values. `.env` is git-ignored and ships with placeholders only: `cp .env.example .env`.

| Variable | Purpose | Default / example |
|---|---|---|
| `BBA_APP_NAME` | Application name | `Behavioral Biometric Authentication API` |
| `BBA_APP_VERSION` | Application version | `0.1.0` |
| `BBA_ENVIRONMENT` | Runtime mode; compose pins `production` | `development` |
| `BBA_DEBUG` | Debug flag | `false` |
| `BBA_API_PREFIX` | API route prefix | `/api/v1` |
| `BBA_CHECKPOINT_PATH` | Checkpoint path | `models/siamese_behavioral_encoder.pt` |
| `BBA_PREPROCESSING_ARTIFACT_PATH` | Preprocessing artifact | `models/behavioral_preprocessing.json` |
| `BBA_VERIFICATION_CONFIG_PATH` | Verification config | `models/verification_config.json` |
| `BBA_DATABASE_URL` | PostgreSQL DSN; empty selects non-persistent in-memory stores for dev/tests | `postgresql://user:password@localhost:5432/behavioral` |
| `BBA_JWT_SECRET_KEY` | JWT signing secret, **required**, ≥ 32 chars, no default | `secrets.token_urlsafe(48)` |
| `BBA_JWT_ALGORITHM` | JWT algorithm | `HS256` |
| `BBA_JWT_ACCESS_TOKEN_EXPIRE_MINUTES` | Access-token lifetime | `30` |
| `BBA_LOG_LEVEL` | Structured JSON log level | `INFO` |
| `POSTGRES_USER` | Database user, **required** | — |
| `POSTGRES_PASSWORD` | Database password, **required** | random hex / URL-safe |
| `POSTGRES_DB` | Database name | `behavioral` |
| `BBA_CORS_ORIGINS` | Single explicit browser origin, no trailing slash | `https://localhost` |
| `VITE_API_BASE_URL` | Browser API base, baked in at build time | `/api/v1` |
| `HTTP_PORT` | Proxy HTTP port (redirect only) | `80` |
| `HTTPS_PORT` | Proxy HTTPS port | `443` |
| `BBA_TLS_CERT_PATH` | Certificate mounted read-only into proxy | `./proxy/certs/server.crt` |
| `BBA_TLS_KEY_PATH` | Private key mounted read-only into proxy | `./proxy/certs/server.key` |

Define `BBA_CORS_ORIGINS` **once** — `docker compose` takes the last value in the file, so an earlier duplicate would be silently ignored. With the TLS proxy the browser origin is the **HTTPS** origin, not `:3000` and not `:5173`. Keep `VITE_API_BASE_URL` relative so browser and API share one same-origin path. Use hex or URL-safe characters for `POSTGRES_PASSWORD` so the constructed `BBA_DATABASE_URL` needs no URL-encoding.

## 15. Local TLS / HTTPS Setup

The proxy needs a certificate and key. Generate development certificates once with `scripts/generate_dev_certs.sh`. The script is idempotent and writes `./proxy/certs/server.crt` and `./proxy/certs/server.key`, both git-ignored (`.gitignore` excludes `*.key`, `*.pem`, `*.crt`).

These are **development certificates for localhost only**: `CN=localhost`, SAN `DNS:localhost, IP:127.0.0.1`. They are **not trusted by browsers**, so expect a warning on first visit, and they must not be treated as certificates for a real public hostname. To use an operator-provided trusted certificate instead, point `BBA_TLS_CERT_PATH` and `BBA_TLS_KEY_PATH` at it; the key is never committed.

## 16. Docker Compose Setup

```bash
cp .env.example .env
# 1. set BBA_JWT_SECRET_KEY to a real random secret (>= 32 chars)
# 2. set BBA_CORS_ORIGINS to the exact browser HTTPS origin
# 3. replace POSTGRES_PASSWORD with a random value
scripts/generate_dev_certs.sh
docker compose config --quiet
docker compose up --build -d
```

`docker compose config` **fails with a non-zero exit while any required secret is missing**. That is intentional fail-closed behavior, not an error to work around, and it prints no secret values.

Startup order is strict: `db` becomes healthy via `pg_isready`; `migrate` runs to completion and exits with `restart: "no"`; `backend` starts only once the database is healthy **and** migrations completed successfully; `frontend` starts only after `backend` is healthy; and `proxy` starts only after both `backend` and `frontend` are healthy. Inspect with `docker compose ps` and `docker compose logs -f`; stop with `docker compose down`.

## 17. Database Setup

No manual setup is required. The `migrate` service applies `db/migrations/*.sql` in lexical order (`001`, `002`, `003`) against a ready PostgreSQL using `psql -v ON_ERROR_STOP=1`. It is **deterministic** (lexical order, no timestamps), **idempotent** (the SQL uses `CREATE TABLE IF NOT EXISTS`), **fail-closed** (any error aborts the loop with a non-zero exit, so the backend never starts against a partially migrated database), and **one-shot** (it exits after applying all files). No migration-tracking table is created.

| File | Creates |
|---|---|
| `001_create_behavioral_profiles.sql` | `behavioral_profiles` |
| `002_create_users.sql` | `users` |
| `003_create_session_states.sql` | `behavioral_session_states` |

Data persists in the named volume `postgres_data`; `docker compose down` keeps it while `docker compose down -v` deletes it.

## 18. Backend Setup

Built from `backend/Dockerfile`. Inside the container `compose.yaml` sets `BBA_ENVIRONMENT=production`, takes `BBA_JWT_SECRET_KEY`, `BBA_CORS_ORIGINS`, and `BBA_LOG_LEVEL` from `.env`, builds `BBA_DATABASE_URL=postgresql://<user>:<password>@db:5432/behavioral`, and overrides the three artifact paths to `/app/models/siamese_behavioral_encoder.pt`, `/app/models/behavioral_preprocessing.json`, and `/app/models/verification_config.json`. `./models` is mounted **read-only** at `/app/models`, exactly where those paths point; the artifact paths in `.env.example` are used only for host-local, non-container runs. The container health check calls `GET /health/ready`, so the backend is reported healthy only when PostgreSQL and the ML artifact are both reachable.

Host-local alternative: create a virtual environment and install `requirements.txt` (`torch`, `numpy`, `fastapi`, `uvicorn`, `httpx`, `psycopg[binary]`, `psycopg-pool`, `PyJWT`, `argon2-cffi`, `pytest`), using the CPU-only PyTorch wheel from the official CPU index to avoid the multi-GB CUDA toolchain.

## 19. Frontend Setup

Built from `frontend/Dockerfile` as a multi-stage build: Node/Vite produces the bundle and nginx serves it. `VITE_API_BASE_URL` is a build argument defaulting to the relative `/api/v1`. `frontend/nginx.conf` provides the SPA history fallback, so deep links such as `/enrollment` resolve on a hard refresh, plus static-asset caching. The container health check fetches the site root, and `frontend` starts only after `backend` is healthy.

## 20. Running the Complete Application

```bash
cp .env.example .env      # then fill in secrets
scripts/generate_dev_certs.sh
docker compose up --build -d
docker compose ps
```

Open **https://localhost**. Expect a browser certificate warning for the self-signed development certificate; proceed past it.

| Route | Purpose |
|---|---|
| `/` | Landing page |
| `/register` | Create an account |
| `/login` | Authenticate and receive a bearer token |
| `/collector` | Capture raw behavioral sessions |
| `/enrollment` | Enroll the authenticated user's profile |
| `/verification` | One-shot probe verification |
| `/continuous` | Continuous window verification and state |

A working local pass: register → login → capture sessions → enroll → verify → run continuous windows until one returns `SUSPICIOUS` and confirm `/enrollment` and `/verification` then return 403 `reverification_required`, then submit a `VERIFIED` window and confirm the block clears.

## 21. Health and Readiness

| Endpoint | Behavior |
|---|---|
| `GET /health` | Constant liveness response; performs **no** database or ML I/O |
| `GET /health/ready` | Checks PostgreSQL and reports the lazy ML load state without forcing the model to load |

The separation matters: `/health` stays cheap and cannot fail because a dependency is slow, while `/health/ready` reflects whether the service can actually serve traffic. Both are reachable through the proxy.

During the manual runtime working verification, both `GET /health` and `GET /health/ready` were manually observed returning **HTTP 200** (section 33). That is a single observed run, not a proof of all readiness semantics: it does not demonstrate behavior under database outage, model-load failure, partial dependency failure, or concurrent load. Those conditions were not exercised and remain untested.

## 22. API Documentation

`/docs` serves Swagger UI, `/redoc` serves ReDoc, and `/openapi.json` serves the OpenAPI schema. The proxy routes all three to the backend, so a browser on the same origin reads them without a CORS preflight.

## 23. Authentication API

**`POST /api/v1/auth/register`** — public, `201` on success. Request `{username, password}`; response `{id, username, created_at}`. Duplicate usernames return `409`.

**`POST /api/v1/auth/login`** — public. Request `{username, password}`; response `{access_token, token_type: "bearer"}`. An unknown username and a wrong password both return the identical 401 `invalid_credentials`.

Send the token on protected requests as `Authorization: Bearer <token>`.

## 24. Enrollment API

**`POST /api/v1/enrollment`** — bearer required, `201` on success. Request `{user_ref?, sessions[]}` with 1–16 raw sessions. Response `{user_ref, status, embedding_dimension, session_count}`.

| Status | Meaning |
|---|---|
| `201` | Profile created |
| `401` | Missing or invalid bearer token |
| `403 forbidden` | Body `user_ref` does not match the authenticated identity |
| `403 reverification_required` | The session's behavioral state is blocked |
| `409 profile_exists` | A profile exists; it is never overwritten |
| `422` | Schema validation failed |

## 25. Verification API

**`POST /api/v1/verification`** — bearer required. Request `{user_ref?, session}`, exactly one raw probe session. Response `{user_ref, decision, distance, threshold}`, where `decision` is `VERIFIED` or `SUSPICIOUS`.

| Status | Meaning |
|---|---|
| `200` | Decision returned |
| `401` | Missing or invalid bearer token |
| `403 forbidden` | Body `user_ref` mismatch |
| `403 reverification_required` | Session state blocked |
| `404 profile_not_found` | No profile for the authenticated user |
| `422` | Schema validation failed |

A client-supplied threshold is not supported and always ignored; the threshold comes from the frozen artifact.

## 26. Continuous Verification API

**`POST /api/v1/continuous-verification`** — bearer required, **not gated**. Request: one raw window. Identity fields are absent from the schema and extra fields are forbidden, so including `user_ref` or `username` returns `422`. Response `{decision, distance, threshold, session_state, consecutive_suspicious, last_verified_at}`.

**`GET /api/v1/continuous-verification/state`** — bearer required, read-only. Response `{session_state, consecutive_suspicious, last_verified_at}`.

## 27. Database Schema

| Table | Columns |
|---|---|
| `users` | `id` (PK), `username` (unique), `password_hash` (Argon2id only), `created_at`, `updated_at` |
| `behavioral_profiles` | `user_ref`, `centroid`, `embedding_dim` (128 for the frozen artifact), `session_count`, `created_at`, `updated_at` |
| `behavioral_session_states` | `user_ref` + `session_id` (composite key), `state`, `consecutive_suspicious`, `last_verified_at`, `created_at`, `updated_at` |

`behavioral_session_states.state` is `verified` or `reverification_required`, and `consecutive_suspicious` counts consecutive `SUSPICIOUS` windows bounded below at 0. Only aggregate flags and timestamps are stored — no raw events, embeddings, centroids, or credentials in the state table.

## 28. ML Architecture

Two parallel modality branches are fused into one vector:

```
keyboard features [n, 2] ─> CNN ─> GRU(64) ─┐
                                            ├─ concat ─> [128] Siamese embedding
mouse features    [n, 5] ─> CNN ─> GRU(64) ─┘
```

| Property | Value |
|---|---|
| Embedding dimension | 128 |
| Modality branches | 2 (keyboard, mouse) |
| Per-branch output | 64 |
| Fused width | 128 |
| Encoder sharing | One shared Siamese encoder — the same weights encode both members of a pair |
| Distance metric | Euclidean (L2) |
| Decision rule | `VERIFIED` iff `distance <= threshold` |
| Threshold | `0.4635127782821655` |
| Checkpoint epoch | 10 |

`ml/encoder/input.py` handles variable-length sequences (padding/collation) and the empty-sequence case. The distance is Euclidean over the 128-dimensional embedding produced by the shared encoder — a Siamese formulation in which both halves of a pair pass through identical weights.

## 29. Feature Extraction and Preprocessing

**Keyboard — 2 features per press:** `hold_time` (`keyup − keydown`) and `flight_time` (gap between one release and the next press). `keydown`/`keyup` events are paired in **chronological event order**, and the documented first-press `flight_time` of `0.0` is a placeholder, not a measured gap.

**Mouse — 5 features per point:** `dx`, `dy`, `dt` (time delta from the previous point), `distance` (magnitude of the step), and `speed` (distance over `dt`). `mousedown`/`mouseup` are preserved as distinct events rather than discarded or merged.

Privacy properties, verified in the preprocessing code: **no key identity**, so the specific key pressed never enters the feature set and no character, code, or string can leak in; **no keystroke content** of any kind is recorded; **the scaler is frozen**, so incoming data is only transformed and probe data never fits or updates preprocessing parameters; and **no text, clipboard, or form content** is collected.

## 30. Frozen ML Artifacts

Three artifacts under `models/` are frozen, tracked in Git, and mounted read-only into the backend. **Do not retrain, regenerate, or re-export them during a deployment.** `git clone` delivers them.

| Artifact | SHA-256 |
|---|---|
| `models/siamese_behavioral_encoder.pt` | `bbaec09299598fd715f9a66a9fea7ffc4bf416dae5f4db3d76704b919ca156b1` |
| `models/behavioral_preprocessing.json` | `3085a7f0a4c6810c10f90a9c18eab44673132678aa8d71cf95049f18a5f343b1` |
| `models/verification_config.json` | `0221a34d34bfe6057a7bb2978fb09b0ef288aa12533e43179beed0bee16e279e` |

| `verification_config.json` field | Value |
|---|---|
| `embedding_dim` | `128` |
| `checkpoint_epoch` | `10` |
| `threshold` | `0.4635127782821655` |
| `target_far` / `achieved_far` | `0.05` |
| `achieved_tar` / `achieved_frr` | `1.0` / `0.0` |
| Calibration data | development (validation) partition only |
| `dataset_id` | `dataset_synthetic.json` |
| Split | 5 users; 25 train / 10 dev / 15 test sessions |
| `generated_by` | `export_inference_artifacts.py` |

The artifact's own `notes` field states: *"synthetic-development artifact. Regenerate the preprocessing artifact and recalibrate the threshold from real enrolment data before any real-world deployment."* The reported `tar`/`far` figures are properties of that synthetic development split and are **not** estimates of real-world performance.

## 31. Model Verification / Hash Checking

```bash
sha256sum models/siamese_behavioral_encoder.pt \
          models/behavioral_preprocessing.json \
          models/verification_config.json
```

Expected output:

```
bbaec09299598fd715f9a66a9fea7ffc4bf416dae5f4db3d76704b919ca156b1  models/siamese_behavioral_encoder.pt
3085a7f0a4c6810c10f90a9c18eab44673132678aa8d71cf95049f18a5f343b1  models/behavioral_preprocessing.json
0221a34d34bfe6057a7bb2978fb09b0ef288aa12533e43179beed0bee16e279e  models/verification_config.json
```

Confirm the threshold from the config itself with `python -c "import json;print(json.load(open('models/verification_config.json'))['calibration']['threshold'])"`, which prints `0.4635127782821655`. The integration audit independently re-hashed all three artifacts from disk and found them matching. Two controls protect the threshold specifically: the evaluation work treats the frozen value as **report-only and never selectable**, and it may not be transferred to a retrained cell.

## 32. Testing

The suite is **pytest**, configured in `pytest.ini` with `testpaths = tests` and `pythonpath = .`. It suppresses two known third-party deprecation notices (Starlette/`httpx` and `anyio`) so real warnings stay visible. Run it with `.venv/bin/pip install -r requirements.txt` followed by `.venv/bin/python -m pytest`.

`tests/` contains **46 files**: preprocessing (`test_preprocessing.py`, `test_real_dataset_pipeline.py`); model and encoder (`test_encoder.py`, `test_encoder_input.py`, `test_siamese.py`, `test_contrastive_loss.py`, `test_checkpoint.py`); enrollment and scoring (`test_enrollment.py`, `test_verification_scoring.py`, `test_verification_evaluation.py`, `test_metrics.py`, `test_baseline.py`); training (`test_trainer.py`, `test_training_dataset.py`, `test_training_integration.py`); API foundations (`test_api_config.py`, `test_api_foundation.py`, `test_api_errors.py`); auth (`test_auth_api.py`, `test_auth_authorization.py`, `test_auth_jwt.py`, `test_auth_security.py`, `test_auth_privacy.py`); gating (`test_session_state.py`, `test_session_state_gating.py`, `test_continuous_verification_api.py`); PostgreSQL (`test_postgres_integration.py`, `test_postgres_gating_integration.py`, `test_postgres_profile_repository.py`, `test_postgres_user_integration.py`, `test_postgres_session_state_integration.py`, `test_postgres_api_integration.py`); observability and ML service (`test_observability_logging.py`, `test_ml_service.py`, `test_api_ml_integration.py`, `test_health_readiness.py`); and privacy and isolation (`test_api_privacy.py`, `test_auth_privacy.py`, `test_api_health_isolation.py`). `tests/auth_testing.py` is a helper module, not a test module. The final audit **did not execute** the suite — it was source-level inspection only. Run it yourself before relying on any behavioral claim.

## 33. Manual End-to-End Working Verification

Two distinct activities are recorded here and are deliberately kept apart:

- **A. Manual software / runtime working verification** — an actual hands-on run of the completed stack, performed after the read-only source-level audit. Its results appear below.
- **B. Scientific model validation / performance evaluation** — the registered experiment program, whose results are in sections 34–39 and which remains partial and largely not evaluable.

This section documents **A only**. The single most important distinction: the software executing successfully is evidence that the **pipeline is implemented and runnable**. It is **not** evidence that the **behavioral biometric model is scientifically effective**.

### A. Manual runtime working verification

The stack was started and driven manually through the primary flow. Observed results, in order:

| # | Observed result |
|---|---|
| 1 | Docker Compose stack started with `db`, `migrate`, `backend`, `frontend`, `proxy` |
| 2 | HTTP redirected to HTTPS |
| 3 | HTTPS frontend loaded successfully at `https://localhost` |
| 4 | `GET /health` returned HTTP 200 |
| 5 | `GET /health/ready` returned HTTP 200 |
| 6 | Registration succeeded for a test account |
| 7 | Login succeeded |
| 8 | Behavioral enrollment capture worked |
| 9 | The first enrollment submission returned a behavioral-service-unavailable error |
| 10 | Investigation showed the running backend container had an empty/stale `/app/models` mount, even though the host `models/` directory contained the frozen artifacts |
| 11 | The backend container was recreated with `docker compose up -d --force-recreate backend` |
| 12 | The model artifacts then appeared correctly inside `/app/models` |
| 13 | Direct ML loading succeeded with `embedding_dim = 128`, `threshold = 0.4635127782821655` |
| 14 | Enrollment subsequently succeeded |
| 15 | One-shot verification succeeded: `distance = 0.4413`, `threshold = 0.4635`, `decision = VERIFIED` |
| 16 | Continuous verification first produced `distance = 0.6470`, `threshold = 0.4635`, `decision = SUSPICIOUS` |
| 17 | The system then requested re-verification |
| 18 | A second continuous / re-verification window produced `distance = 0.1843`, `threshold = 0.4635`, `decision = VERIFIED` |
| 19 | Logout succeeded |
| 20 | Accessing the protected `/continuous` route after logout redirected to `/login` |

Observations 9–14 are worth noting on their own: the first enrollment failed with a behavioral-service-unavailable error, and the cause was **not** a code defect but a stale container mount — the host `models/` directory held the frozen artifacts while the running container's `/app/models` was empty. Recreating the backend container resolved it. This is recorded as an operational finding, and it is the kind of issue the `/app/models` read-only mount and section 31's hash check exist to catch.

The full flow behaved as designed: `SUSPICIOUS` on the first continuous window raised the session's re-verification requirement, and a subsequent `VERIFIED` window cleared it. After logout the protected route redirected to `/login`.

### What this manual test does NOT establish

These results are **observed functional behavior, not a statistical performance evaluation**. This manual test does **not** establish:

- **biometric accuracy** — no accuracy claim is made or supported;
- **robustness** — no load, concurrency, soak, or failure-injection testing was performed;
- **production readiness** — the deployment smoke test was not performed, and the shipped threshold is calibrated on a synthetic split;
- **security certification** — no penetration test, audit, or formal review occurred;
- **population-level generalization** — a single test account and a single operator session were used;
- **scientific efficacy** — the model's real-data discrimination remains as reported in sections 34–39 and is unchanged by this run.

A single `VERIFIED` one-shot result at `distance = 0.4413` against a `0.4635` threshold is one observation by one genuine user. It is fully consistent with the scientific finding that the model performs near chance on real data, and it does not contradict it: a genuine user matching their own enrollment is the easiest possible case, and says nothing about whether an impostor would be rejected.

### B. Scientific model validation / performance evaluation

Not performed here. See sections 34–39 for the registered experiment program, the F-3 capacity sweep, the G1-002 stop, and the C3 threshold-correction disclosure. The manual test above neither confirms nor alters any scientific conclusion.

### Combined determination

- Source-level integration audit: `PASS_WITH_LIMITATIONS`, with no unauthorized changes to frozen scientific artifacts.
- Manual runtime working verification: **completed**, covering the main flow above.
- **Not executed:** the pytest suite and the deployment smoke test.
- Scientific conclusions from the prior phase remain authoritative, and **no efficacy, winner, or ranking claim** is made.

## 34. Scientific Evaluation Summary

On real data the system performs near chance:

| Metric | Value |
|---|---|
| ROC-AUC | `0.5797` |
| EER | `0.4341` |
| Always-reject baseline | `0.8215` |

The always-reject baseline — refusing every verification attempt — achieves **higher accuracy than the model**. On this evidence the model does not discriminate genuine from impersonated behavior, and no configuration in the registered experiment set recovered that ability.

| Registered acceptance gates | Status |
|---|---|
| `AG-1` through `AG-7` | `NOT_EVALUABLE` |
| `AG-8` | `FAIL` |
| `AG-9` | `PASS` |
| `AG-10` | `FAIL` |

No model winner, ranking, or recommendation exists. The scientific evaluation is recorded as **partial and largely not evaluable**, and that limitation stands.

## 35. Root-Cause Findings

The real/synthetic mismatch has documented contributors — findings of record, not resolved defects: **much longer real sessions** than generated ones; **temporal support mismatch**, where the generator's timing distributions do not cover the real timing support; **frozen-scaler mismatch**, since the scaler was fitted on synthetic data and does not match the real distribution it is applied to; **weak real-data discrimination**, the core limitation, where the encoder does not separate participants on real data; **score-scale displacement**, with distances on real input outside the calibrated range; and **behavioral variability**, with genuine per-session variability large relative to the between-participant signal.

A further registered tension: no authoritative artifact specifies a **seed aggregation rule**, so the framework's seed-level cell aggregates are `NOT_EVALUABLE` for `AG-2`, `AG-3`, and `AG-5`. No mean, median, or majority vote was substituted to fill the gap.

## 36. F-3 Experiment

**Purpose.** Test whether the encoder's capacity axis explains the weak real-data result. Three cells on the `gru_hidden` axis, with `dropout = 0.0` and `weight_decay = 0.0` held constant and untested.

| Cell | `gru_hidden` | Disposition |
|---|---|---|
| `F3-000` | 64 | Matched control (`CTRL-0R`), **reused, not rerun** |
| `F3-001` | 32 | Executed in this phase |
| `F3-002` | 128 | Executed in this phase |

Seeds `{42, 43, 44, 45, 46}`, all retained. Registered counts: 10 new training runs, 50 fold-level P1 evaluations, 50 checkpoints, 20 provenance records. Multiplicity: 2 registered discrimination comparisons, both against `F3-000` at matched seeds.

**Results** — P1 participant-disjoint pooled ROC-AUC over 2288 pairs, with registered session-clustered bootstrap intervals (2000 resamples, seed `20260800`, percentile [2.5, 97.5]).

- `F3-001` (`gru_hidden = 32`) — mean ROC-AUC `0.5749`, range `[0.5448, 0.6297]`; mean EER `0.4461`. Per-seed ROC-AUC: `0.5448`, `0.5624`, `0.5715`, `0.5661`, `0.6297`. Every paired delta against the matched control is negative, from `-0.0192` to `-0.0841`.
- `F3-002` (`gru_hidden = 128`) — mean ROC-AUC `0.6179`, range `[0.5466, 0.7029]`; mean EER `0.4115`. Per-seed ROC-AUC: `0.5661`, `0.6280`, `0.6458`, `0.5466`, `0.7029`. Paired deltas are negative on three seeds (`-0.0069`, `-0.0386`, `-0.0109`) and positive on two (`+0.0224`, `+0.0177`).
- Reused control `F3-000` — mean ROC-AUC `0.6211`, range `[0.5731, 0.7138]`, std `0.0499`; mean EER `0.4107`. Seed-to-seed spread `0.1407` is reported as **descriptive context only** — not a threshold, significance criterion, or selection rule, and no delta was tested against it as one.

**Gate totals** — 10 criteria, 24 outcomes: `PASS 3`, `FAIL 14`, `NOT_EVALUABLE 4`, `STRUCTURALLY_UNSATISFIED 3`, `UNRESOLVED_REGISTRATION_TENSION 0`. `AG-1` (beat always-reject) `FAIL` for all three cells; `AG-2` and `AG-3` `NOT_EVALUABLE` for the control and `FAIL` for both executed cells; `AG-6` `STRUCTURALLY_UNSATISFIED` because the required P0 evidence was never produced; `AG-8`, `AG-9`, and `AG-10` `PASS`.

**Conclusions:** (1) **neither capacity level recovered real-data discrimination** — both variants measure near chance and neither beats always-reject under either threshold track; (2) **every delta sits far inside the descriptive noise floor**; and (3) **participant heterogeneity dominates the capacity effect** — within a single seed the fold-to-fold ROC-AUC spread exceeds every matched-seed between-cell delta, so what varies most between these models is the test identity, not capacity.

## 37. G1-002 Experiment

**Purpose.** A bundled temporal-alignment intervention addressing temporal support at the pre-training level. Registered: 25 runs (5 folds × seeds 42–46), two cells. `G1-001` is **superseded and never executed** — it changed four frozen draws belonging to three separately registered arms, making it a partial `C-4` rather than the `C-3` it was labelled as. `G1-002` was executed and **stopped at the first registered run**.

A pre-training coverage precondition, `CP-1`, gated any training. `CP-1` compares generated against estimated quantiles for four quantities (`keyboard.flight_time`, `mouse.dt`, `keyboard_sequence_length`, `mouse_sequence_length`) at quantiles `{0.5, 0.75, 0.9, 0.95, 0.99, 0.999}` with relative tolerance `0.25`.

**Execution outcome:** 25 registered runs, **15 trained**, **10 blocked** — folds 3 and 4 across all seeds {42–46}. The stopping run was fold 1, seed 42, which ran 24 `CP-1` checks with **1 failure**:

| quantity | q | estimated | generated | allowed | verdict |
|---|---|---|---|---|---|
| `mouse_sequence_length` | 0.5 | 193.0 | 106.0 | 48.25 | `FAIL` |

The registered `on_failure` response was followed literally: *do not train, record the shortfall, publish the per-quantile margins, and stop.* That run **remains failed** — not re-scored, not retried. Its corpus is retained as a pre-amendment diagnostic and is **void for any training use**; its SHA-256 is `18eef1b6a2b6149b3f00bccaf0ba4d93b8874263b694db89ecf4bae463f07b60`. At the stop: 0 checkpoints, 0 inferences, 0 P0 evaluations, 0 P1 evaluations, 0 acceptance gates evaluated, `trained = False`.

**Root cause of the stop** — pool granularity versus tolerance band width, not a distributional mismatch. With one atom per training session the length pools hold 24–36 atoms, and the median gap between adjacent central atoms (38.0 for fold 1) is comparable to or larger than the tolerance band half-width. The generator was shown unbiased: 240000 inverse-CDF draws hit all 24 fold-1 atoms within 1.8% of uniform, and the mean of 200 simulated generated medians is 189.1 against an estimated median of 193.0 — a gap of 1.54 standard errors. The fold-1 seed-42 shortfall is therefore ordinary sampling variation, and the run fails under **all six** candidate readings of the estimator, so no clarification rescues it.

A subsequent owner decision clarified the previously undefined `CP-1` quantile estimator **prospectively only**, adopting the attainable empirical order statistic `sort(pool)[min(floor(q * n), n - 1)]`. It changed no tolerance, no quantile set, no quantity set, and no acceptance gate — and it did **not** unblock execution. Under all three candidate conventions the probability that at least one of the 25 registered runs fails `CP-1` on `mouse_sequence_length` is approximately 1.0. Relaxing the tolerance was considered and **not adopted**, because a post-failure relaxation would be a protocol change, and a distribution or threshold adjusted to force a pass is a blocking leakage finding.

## 38. G1-002 Acceptance Status

`G1-002` is **STOPPED** and is **not currently authorized for execution**.

| Field | Value |
|---|---|
| Runs registered | 25 |
| Runs completed | 0 |
| Trained | `False` |
| Checkpoints | 0 |
| Corpora generated | 1 (void for training) |
| Inference | `False` |
| P0 / P1 evaluations | 0 / 0 |
| Acceptance gates evaluated | 0 |
| Stopping run | Fold 1, seed 42 |

| Gate | Status |
|---|---|
| `AG-1` – `AG-7` | `NOT_EVALUABLE` |
| `AG-8` | `FAIL` |
| `AG-9` | `PASS` |
| `AG-10` | `FAIL` |

Any future execution requires, in order: a separate owner decision on the `CP-1` tolerance and pool-granularity interaction justified **independently of this failed run**; leakage-gate revalidation if that decision alters a coverage precondition; and a **new** execution authorization. The existing authorization does not extend to the amended protocol.

Because zero gates were evaluated, these statuses characterize the **state of the experiment**, not the performance of a trained model — no model was trained, so no G1-002 performance evidence exists. An attribution limitation also remains registered: `G1-001`/`G1-002` are classified `BUNDLED_NON_ATTRIBUTABLE`. No result may be attributed to any individual facet or to `C-1`, `C-2`, or `C-3`, and none may be described as a `C-3` result. A null result would mean the *bundle* did not recover participant-disjoint discrimination — not that any single ingredient is ineffective.

## 39. C3 Threshold Correction Disclosure

A historical disclosure about **experiment execution**, preserved rather than repaired, recorded because it affected a registered scientific quantity.

**What happened.** During `C3` execution the protected driver passed frozen scaler information where the frozen threshold was required; the wrapper was corrected to call `core.frozen_threshold()`. **The threshold** is `0.4635127782821655`, as recorded in `models/verification_config.json`.

**Impact.** The correction affected **how a registered value was obtained at execution time** — an execution implementation detail. It did **not** alter any trained checkpoint or the dev-calibrated track, and the frozen-track results were verified consistent after the correction. The correction was originally **undisclosed**, which is itself the finding; a historical disclosure gap is preserved in the closure record.

**Status.** The disclosure was recorded and addressed; it was **not** silently patched. No retroactive scientific repair was performed, no result was recomputed, and no gate was re-scored to make the record look cleaner. The executed artifact set and reported metrics stand as recorded, with this correction disclosed alongside them. Treat the `C3` numbers as carrying a known execution-path correction, and do not read this section as evidence that the underlying result was re-validated.

## 40. Known Limitations

**Scientific:** real-data ROC-AUC `0.5797` and EER `0.4341` are near chance; the always-reject baseline `0.8215` exceeds the model's accuracy; seven of ten acceptance gates are `NOT_EVALUABLE` and the rest fail or are structurally unsatisfied; no seed-aggregation rule is registered, so seed-level gate aggregates cannot be evaluated for `AG-2`, `AG-3`, or `AG-5`; the required P0 evidence was never produced, leaving `AG-6` structurally unsatisfied; the `G1-002` intervention never trained a model, so its gates characterize an experiment state and not a performance result; and the shipped threshold was calibrated on a **synthetic** development split.

**Engineering:** manual application working verification **was** performed (section 33), covering registration → login → enrollment → verification → continuous verification → re-verification → logout. However, **manual application working verification was performed, but the pytest suite and deployment smoke test were not executed as part of the final audit.** The pytest suite was discovered but not executed; the deployment smoke test was not performed; the browser warns on the self-signed development certificate; the first enrollment in the manual run failed on a stale `/app/models` container mount until the backend was recreated with `--force-recreate`; the original audit predates the Phase 2 logout and revocation implementation; and tokens live in browser storage, so they are exposed to script-level attack on the origin.

**Scope:** this is a research and engineering prototype, not a production authentication service, and must not be described as one. No claim is made that it prevents impersonation, and the successful manual run does not establish biometric accuracy, robustness, production readiness, security certification, population-level generalization, or scientific efficacy.

## 41. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| `docker compose config` fails on a missing variable | Required secret unset | Set `BBA_JWT_SECRET_KEY` (≥ 32 chars) and `POSTGRES_*`; failing closed is intended |
| `503 auth_unavailable` | `BBA_JWT_SECRET_KEY` empty | Generate with `python -c "import secrets; print(secrets.token_urlsafe(48))"` |
| Proxy exits immediately | Certificates absent | Run `scripts/generate_dev_certs.sh`, or set `BBA_TLS_CERT_PATH` / `BBA_TLS_KEY_PATH` |
| Browser certificate warning | Self-signed development certificate | Expected locally; use a trusted certificate for a real hostname |
| HTTP returns a redirect, not the app | Port 80 is redirect-only by design | Use `https://localhost` |
| CORS rejection | `BBA_CORS_ORIGINS` mismatch | Set the exact HTTPS origin, no trailing slash; define it once |
| `403 forbidden` | Body `user_ref` differs from token identity | Omit `user_ref` from the body |
| `403 reverification_required` | Session behavior is blocked | Submit a `VERIFIED` continuous window to clear it |
| `404 profile_not_found` | No profile for this user | Complete enrollment first |
| `409 profile_exists` | Profile already exists | Profiles are never overwritten; use a different account |
| `422` on continuous verification | Identity field in the body | Remove `user_ref` / `username`; the window is behavioral data only |
| `/api/...` returns the SPA instead of JSON | Unknown API path | Use a documented route; unknown API paths intentionally do not fall through |
| Backend never becomes healthy | Migration or DB failure | `docker compose logs migrate`; migrations are fail-closed |
| Port already in use | 80/443 occupied | Set `HTTP_PORT` / `HTTPS_PORT` in `.env` |
| Model artifacts appear changed | Local edit to `models/` | Restore from Git and re-verify with `sha256sum` (section 31) |

## 42. Reproducibility

Reproducibility is **partially supported** and was recorded as such.

**What is reproducible:** the three frozen inference artifacts are tracked in Git with recorded SHA-256 digests, so a clone yields byte-identical inference inputs; migrations are plain ordered SQL files, deterministic and idempotent; container configuration is a single `compose.yaml` plus a git-ignored `.env`; seeded experiment provenance records exist per run; and bootstrap configuration is registered and fixed (2000 resamples, seed `20260800`, percentile [2.5, 97.5]), with an independent re-implementation reproducing all 20 per-(cell, seed, population) values bit-exactly at the registered `1e-9` tolerance.

**Runtime verification scope:** the manual runtime working verification was performed **once**, on a single local account in a single operator session (section 33). It is a one-off functional confirmation that the pipeline executes, not a repeatable or statistically meaningful benchmark.

**What is not reproducible or was not executed:** reproducible **scientific** evaluation carries the documented limitations below. There is **no registered seed-aggregation rule**, so the framework's seed-level cell aggregates for `AG-2`, `AG-3`, and `AG-5` are `NOT_EVALUABLE` with no substitute aggregate; the **`CP-1` quantile estimator was undefined at execution time**, and a later owner decision defined it prospectively only while the executed run used an unregistered convention; the **`C3` execution-path correction** was originally undisclosed (section 39); and the **P0 anchor was never produced for F-3**, leaving `AG-6` structurally unsatisfied. Separately, the **pytest suite was not executed during the final audit**, and the **deployment smoke test was not executed**. **Live behavioral sessions are never uploaded automatically**, the export being a manual, local-only step by design. These gaps are part of the record and were not papered over.

## 43. Security and Privacy

**Credentials.** Argon2id password hashing (64 MiB memory, time cost 3, parallelism 4), salted per password; no default JWT secret, so empty configuration fails closed; unknown username and wrong password yield an identical 401, so account existence is not disclosed; tokens contain only `{sub, iat, exp}` and no sensitive payload; and passwords and hashes are never returned or logged.

**Authorization.** The authenticated identity is the only authorization source; a body `user_ref` must match the token identity or the request is refused; continuous verification forbids extra fields, so the JWT is the sole profile selector; and the behavioral gate is per-session, never an account-wide lockout.

**Data minimization.** No key identity, key text, character codes, or clipboard content is collected; no form content, page text, or URLs are captured; only timing deltas and pointer geometry are used as features; raw events, embeddings, centroids, and scaler internals are never echoed in responses; the session-state table stores only aggregate flags and timestamps; and `user_ref` is identity metadata that never becomes a model feature.

**Transport and secrets.** TLS 1.2/1.3 at the single public edge with HTTP redirecting to HTTPS; CORS pinned to one explicit origin, never `*`; all secrets in a git-ignored `.env`, with `.gitignore` excluding `*.key`, `*.pem`, and `*.crt`; and `docker compose config` prints no secret values.

**Known weaknesses.** Tokens remain in browser storage. Phase 2 supports server-side revocation for the current session; development certificates are self-signed and untrusted; and the model itself does not discriminate real impostors (section 34), so the behavioral signal must not be relied on as a standalone control.

## 44. Deferred Work

- **Oracle Cloud deployment: ON HOLD**
- **Redis is NOT implemented.** No cache, queue, or session broker exists; all state is in PostgreSQL.
- Perform a deployment smoke test, which has not been done, and execute the pytest suite as part of a verification pass.
- Regenerate the preprocessing artifact and recalibrate the threshold from real enrolment data, as the frozen artifact's own `notes` field instructs.
- Resolve the `CP-1` tolerance and pool-granularity interaction through a separate owner decision justified independently of the failed run, then revalidate the leakage gate and issue a new execution authorization before any `G1-002` rerun.
- Register a seed-aggregation rule so `AG-2`, `AG-3`, and `AG-5` become evaluable, and produce the missing P0 evidence so `AG-6` can be assessed.
- Repeat the manual runtime working verification across multiple accounts and sessions if broader functional confidence is needed; the existing run covered a single account.
- Evaluate a production session-cookie design and replace development certificates with a trusted certificate for any real hostname.

## 45. Final Project Status

| Dimension | Status |
|---|---|
| Engineering implementation | **COMPLETE** |
| Manual runtime working verification | **COMPLETED WITH LIMITATIONS** |
| Scientific model validation | **LIMITED / PARTIAL** |
| Production biometric efficacy | **NOT ESTABLISHED** |
| Oracle deployment | **ON HOLD** |

The software stack is complete and coherent: every component described in this document is present in the repository and wired together, and the frozen artifacts match their recorded digests. The implemented pipeline was then exercised for real by the manual runtime working verification in section 33, which covered the main registration → login → enrollment → verification → continuous verification → re-verification → logout flow.

The scientific position is the opposite of encouraging and is stated without embellishment. On real data the model performs near chance (ROC-AUC `0.5797`, EER `0.4341`), an always-reject baseline outperforms it (`0.8215`), seven of ten acceptance gates are `NOT_EVALUABLE`, the `F-3` capacity sweep failed to recover discrimination at either capacity level, and `G1-002` was stopped at its first pre-training coverage check without training a model.

**These two facts are not reconciled, and the successful manual test does not bridge them.** The successful manual runtime test demonstrates that the implemented software pipeline can execute; it does **not** demonstrate that the behavioral biometric model is scientifically effective. The code is finished; the hypothesis is not supported. Anyone extending this project should treat the failing scientific result as the governing constraint on any further claim, and should read sections 34–39 before drawing conclusions.

Still not performed: the deployment smoke test and an executed pytest suite. No commit or push accompanies this documentation change.
