# Reel — AI Video Assistant

**Stop rewatching hour-long recordings to find what actually mattered in the video.**

Reel is a full-stack web app that turns any **YouTube link** or **uploaded video/audio file** into structured, searchable notes — complete with a full transcript, concise summary, action items, key decisions, open questions, and a **cited AI chat** grounded strictly in what was said.

Built primarily for **meeting recordings** (and useful for lectures, tutorials, and podcasts), Reel supports both **English** and **Hinglish** (Hindi–English mix → English), shows live processing progress as each stage runs, and keeps everything organized per user account.

Under the hood, it pairs a **MERN** web stack (React, Express, MongoDB) for the UI, auth, quotas, and API gateway with a **Python** AI service and durable background worker powered by Whisper, Sarvam, Mistral (LangChain), and ChromaDB.

## Features

### Content & AI
- **YouTube links & file uploads** — Paste a YouTube URL or upload video/audio files (`.mp4`, `.m4a`, `.mov`, `.mkv`, `.webm`, `.mp3`, `.wav`, `.ogg`, `.flac`, `.aac`). Uploaded files are stored durably in MongoDB GridFS so jobs never depend on temporary server paths.
- **English & Hinglish transcription** — Processes English recordings locally with OpenAI Whisper, and transcribes + translates Hinglish (Hindi–English mix) directly into English using Sarvam.
- **Structured takeaways** — Distills long recordings into a readable **summary**, **action items**, **key decisions**, and **open questions** using Mistral via LangChain. For non-meeting content (lectures, tutorials, podcasts), action items and decisions are only surfaced when explicitly stated.
- **Cited Q&A over the recording (RAG)** — Ask follow-up questions in a conversational chat powered by per-job ChromaDB vector indexes. Every answer is grounded in the transcript and includes citations back to the relevant segments.
- **Media playback & history** — Browse past recordings with fast cursor-paginated history, inspect full transcripts and insights on demand, and stream uploaded media directly from the job detail page.

### Experience & Reliability
- **Live processing progress** — Watch each stage (download → transcribe → summarize → extract insights → index) update in real time over Socket.IO inside your private user room.
- **Accounts, sessions & usage quotas** — Secure JWT authentication with rotating refresh sessions, per-user rate limiting, and configurable daily quotas for media minutes and chat questions.
- **Durable job lifecycle** — Submissions are idempotent (`Idempotency-Key`), processed by a lease-based worker with bounded automatic retries, and support manual **cancel**, **retry**, and **delete** actions.
- **Automatic cleanup & retention** — Jobs expire after a configurable retention window (default 30 days). A background scan removes expired jobs, vector indexes, orphan GridFS uploads, and stale temporary files.

## Architecture

Reel splits product concerns from AI execution across three services sharing MongoDB (as the system of record, media store, and durable job queue) and a persistent disk for vector indexes.

```mermaid
flowchart LR
    Client["React Client (client/)"]

    subgraph Gateway["Express API Gateway (server/)"]
        API["REST API + Auth + Quotas"]
        WS["Socket.IO Server"]
    end

    subgraph Data["MongoDB"]
        DB[("Collections: Users, Jobs, ChatMessage, Usage, Sessions")]
        GridFS[("GridFS: jobMedia")]
    end

    subgraph AI["Python AI Service (ai-service/ — private network)"]
        FastAPI["FastAPI (main.py): /ask, /capabilities, /health"]
        Worker["Durable Worker (worker.py): Pipeline + Callback Relay"]
        Chroma[("ChromaDB (persistent disk)")]
    end

    subgraph Providers["Models & Media Tools"]
        Local["Local Whisper, yt-dlp, FFmpeg"]
        External["Mistral API & Sarvam STT"]
    end

    Client <-->|"HTTP (JWT)"| API
    WS -->|"job:update"| Client

    API <--> DB
    API <--> GridFS
    API -->|"POST /ask (X-Internal-Secret)"| FastAPI

    Worker <-->|"atomic claim, leases, checkpoints"| DB
    Worker <-->|"stream uploaded media"| GridFS
    Worker -->|"POST /api/internal/jobs/progress"| API

    Worker -->|"write attempt-isolated index"| Chroma
    FastAPI -->|"read winning index"| Chroma

    Worker --> Local
    Worker --> External
    FastAPI --> External
```

### Component responsibilities

| Component | Path | Responsibility |
| --- | --- | --- |
| **React Client** | `client/` | Auth flows, upload/YouTube form, dashboard, live progress, cited chat UI, media playback |
| **Express Gateway** | `server/` | JWT + refresh sessions, rate limits & usage quotas, idempotent job intake, GridFS uploads, cursor pagination, Socket.IO room broadcasts |
| **MongoDB & GridFS** | *(shared)* | Source of truth for users, sessions, jobs (queue + callback outbox), chat history, usage records, and uploaded media blobs |
| **FastAPI Service** | `ai-service/main.py` | Stateless internal HTTP endpoint for RAG Q&A (`POST /ask`), capability discovery (`GET /capabilities`), and health checks |
| **Python Worker** | `ai-service/worker.py` | Claims queued jobs with a lease, runs the AI pipeline, relays progress callbacks, handles cancellation, retries, retention expiry, and cleanup |
| **ChromaDB** | `VECTOR_DB_DIR` | Persistent per-job, attempt-isolated vector collections shared on disk between the worker (writer) and FastAPI (reader) |

### Request & processing flow

1. **Submit (idempotent)** — Client calls `POST /api/videos` with an `Idempotency-Key` header. Express validates auth, quota, and input, writes uploaded media to GridFS, creates a `queued` job, and returns immediately.
2. **Claim & process** — `worker.py` polls MongoDB, atomically claims the job with a renewable lease, streams media into an attempt-specific temp workspace, and executes the pipeline stages below.
3. **Notify in real time** — Each stage saves a checkpoint and updates a coalescing callback outbox on the `Job` document. A relay thread calls `POST /api/internal/jobs/progress` (`X-Internal-Secret`); Express reconciles the snapshot and emits `job:update` to the user's private Socket.IO room.
4. **Query (RAG)** — Once `completed`, the client asks questions via `POST /api/videos/:id/ask`. Express forwards the request with the job's winning `indexAttempt` to FastAPI `POST /ask`, which retrieves matching chunks from ChromaDB, generates a cited answer with Mistral, and persists the turn in `ChatMessage`.

```mermaid
flowchart LR
    A["Download / Load Media"] --> B["Transcribe (Whisper / Sarvam)"]
    B --> C["Summarize (Mistral)"]
    C --> D["Extract Insights (Mistral)"]
    D --> E["Chunk & Index (ChromaDB)"]
    E --> F["Completed"]
```

### Key design decisions

- **MERN + Python microservice** — Keeps UI, auth, quotas, and API design in JavaScript while leveraging Python's mature AI/media ecosystem (Whisper, LangChain, ChromaDB, yt-dlp, FFmpeg) behind a private network boundary.
- **MongoDB as queue + GridFS media store** — Avoids adding Redis/S3 for single-deployment simplicity, prevents queuing ephemeral Express temp paths, and keeps job acceptance, ownership, and media metadata consistent.
- **Outbox callbacks instead of long-lived HTTP** — FastAPI no longer runs jobs in background threads; the worker persists progress in MongoDB first and retries delivery independently so Express restarts never lose state.
- **Attempt-isolated vector indexes** — Each worker attempt writes to its own ChromaDB collection; completion atomically promotes the winning `indexAttempt` so stale retries or cancellations can never corrupt chat retrieval.

## Supported Content & Languages

Reel is built primarily for **meeting recordings** (transcripts, summaries, action items, decisions, open questions, and cited chat). Lectures, tutorials, and podcasts work for transcripts, summaries, and factual chat — action items and decisions are only extracted when explicitly stated.

| Input language | Transcription engine | Output language |
| --- | --- | --- |
| English | OpenAI Whisper (local) | English |
| Hinglish (Hindi–English mix) | Sarvam STT translation | English |

> Hinglish input is transcribed and translated **directly into English** (not Hindi). Service capabilities, model names, and limits are exposed by `GET /capabilities` on the AI service.

## Project Structure

```text
AiVideoAssistant/
├── ai-service/          # FastAPI RAG API, durable MongoDB worker, Whisper/Sarvam/Mistral pipeline
│   ├── core/            # Transcriber, summarizer, extractor, vector store, RAG engine, metadata
│   ├── utils/           # Audio processing, callback relay, deletion, job locks, media/YouTube limits
│   ├── tests/           # Unit & integration tests (config, recovery, locks, deletion, callbacks, vectors)
│   ├── main.py          # FastAPI app (/health, /capabilities, /ask, legacy /process)
│   ├── worker.py        # Durable queue worker, callback relay, retention & cleanup loop
│   ├── pipeline.py      # End-to-end processing pipeline
│   └── settings.py      # Fail-fast startup configuration loader & validator
├── server/              # Express + MongoDB + Socket.IO API gateway
│   ├── src/
│   │   ├── config/      # DB, Socket.IO, internal secret & runtime config validation, resource limits
│   │   ├── controllers/ # Auth (including reset/change password) and video/job controllers
│   │   ├── middleware/  # Auth, rate limiting, multipart upload, error handler
│   │   ├── models/      # User, RefreshSession, PasswordResetToken, Job, ChatMessage, ResourceUsage
│   │   ├── routes/      # /api/auth, /api/videos, /api/internal
│   │   └── services/    # AI client, GridFS media, idempotent submission, usage quotas
│   └── test/            # Node test suite (uploads, callbacks, contracts, lifecycle, usage, security)
├── client/              # React 18 + Vite frontend (Dockerfile = prod nginx, Dockerfile.dev = Vite dev)
│   └── src/             # Pages (Dashboard, JobDetail, Login, Register, Forgot/ResetPassword) & components
├── docs/                # Contracts (API_CONTRACTS.md), privacy/retention, and R/S/F engineering notes
├── security/            # Python dependency audit tooling and policy tests
├── docker-compose.yml       # Local dev setup (clean-checkout safe with anonymous node_modules volume)
├── docker-compose.prod.yml  # Production-like Compose (static nginx client, private mongo/AI, limits)
└── render.yaml              # Render Blueprint (private AI service + persistent disk, server, static client)
```

## Quick Start (Local Development)

### Prerequisites

- **Node.js 20+**
- **Python 3.11+**
- **FFmpeg** installed and available on your `PATH`
- **MongoDB 7+** (local instance or [MongoDB Atlas](https://www.mongodb.com/atlas))
- **API keys**:
  - `MISTRAL_API_KEY` (required)
  - `SARVAM_API_KEY` (optional — only needed for Hinglish → English transcription)

Generate a shared secret for service-to-service auth (used as `AI_SERVICE_SECRET` in `ai-service/.env` and `INTERNAL_AI_SECRET` in `server/.env`):

```bash
python -c "import secrets; print(secrets.token_urlsafe(48))"
```

### Option A: Docker Compose (Recommended)

```bash
cp ai-service/.env.example ai-service/.env   # set MISTRAL_API_KEY and AI_SERVICE_SECRET
cp server/.env.example server/.env           # set JWT_SECRET and matching INTERNAL_AI_SECRET
docker compose up --build
```

The Compose container for `ai-service` automatically starts **both** `worker.py` and `uvicorn main:app`. Once running:

- Client: `http://localhost:5173`
- Express API: `http://localhost:5000/api/health`
- AI Service (localhost debugging only): `http://localhost:8000/health`

To test the production-like container stack (static Nginx client, non-root containers, resource limits, private MongoDB & AI service):

```bash
docker compose -f docker-compose.prod.yml up --build
```

### Option B: Run Services Manually

#### 1. AI service (`ai-service/`)

```bash
cd ai-service
python -m venv .venv
# Windows: .venv\Scripts\activate
# macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
# (Or with uv: uv venv && uv pip install -r requirements.txt)

cp .env.example .env   # fill in MISTRAL_API_KEY, AI_SERVICE_SECRET, MONGO_URI, EXPRESS_INTERNAL_URL
```

Run **both** processes in separate terminals (with `.venv` activated):

```bash
# Terminal 1 — FastAPI RAG & health server
python -m uvicorn main:app --reload --port 8000

# Terminal 2 — Durable job worker, callback relay & retention cleanup
python worker.py
```

#### 2. Express server (`server/`)

```bash
cd server
npm install
cp .env.example .env   # fill in MONGO_URI, JWT_SECRET, INTERNAL_AI_SECRET
npm run dev
```

#### 3. React client (`client/`)

```bash
cd client
npm install
cp .env.example .env   # VITE_API_URL=http://localhost:5000
npm run dev
```

Open `http://localhost:5173`, register an account, and submit a video or YouTube link.

## Environment Variables

Both backends validate internal secrets at startup and reject missing or placeholder values. Configuration is loaded as a startup snapshot — restart the affected service after changes.

### `ai-service/.env`

| Variable | Default / Example | Description |
| --- | --- | --- |
| `MISTRAL_API_KEY` | *(required)* | Mistral API key for summarization, extraction, and RAG answers |
| `SARVAM_API_KEY` | *(empty)* | Optional; required only for Hinglish → English transcription |
| `SARVAM_STT_MODEL` | `saaras:v2.5` | Sarvam speech-to-text translation model |
| `MISTRAL_MODEL` | `mistral-small-latest` | Mistral model identifier |
| `WHISPER_MODEL` | `small` | Local Whisper model size (`tiny`, `base`, `small`, etc.) |
| `EMBEDDING_MODEL` | `all-MiniLM-L6-v2` | Sentence-Transformers embedding model for ChromaDB |
| `AI_SERVICE_SECRET` | *(required, 32+ chars)* | Shared internal secret — must match `INTERNAL_AI_SECRET` |
| `EXPRESS_INTERNAL_URL` | `http://localhost:5000` | Reachable Express origin for progress callbacks |
| `MONGO_URI` | `mongodb://localhost:27017/ai-video-assistant` | MongoDB connection string (shared with Express) |
| `UPLOAD_DIR` | `storage/uploads` | Temporary upload scratch directory |
| `DOWNLOAD_DIR` | `storage/downloads` | Temporary download scratch directory |
| `VECTOR_DB_DIR` | `storage/vector_db` | Persistent ChromaDB directory (`/var/data/vector_db` in Docker/Render) |
| `JOB_LEASE_SECONDS` | `120` | Worker lease duration before expired-job recovery |
| `JOB_HEARTBEAT_SECONDS` | `15` | Worker lease heartbeat interval |
| `JOB_MAX_ATTEMPTS` | `3` | Maximum automatic worker attempts per job |
| `JOB_POLL_SECONDS` | `2` | Queue polling interval when idle |
| `MAX_UPLOAD_MB` | `100` | Maximum upload size in MB (match `server/.env`) |
| `MAX_MEDIA_SECONDS` | `1800` | Maximum media duration in seconds (match `server/.env`) |
| `MAX_AI_JOBS` | `1` | Concurrent job limit |
| `MAX_AI_ASKS` | `2` | Concurrent `/ask` request limit |
| `MAX_LOCAL_INFERENCE` | `1` | Concurrent local Whisper inference limit |
| `PROVIDER_ATTEMPTS` | `3` | Bounded retry attempts for transient provider errors |
| `PORT` | `8000` | FastAPI listen port |
| `AI_ENV_FILE` | *(optional)* | Alternate absolute path to an `.env` file |

### `server/.env`

| Variable | Default / Example | Description |
| --- | --- | --- |
| `MONGO_URI` | *(required)* | MongoDB connection string (shared with `ai-service`) |
| `JWT_SECRET` | *(required, 32+ chars)* | Random non-placeholder secret for signing HS256 JWTs |
| `JWT_EXPIRES_IN` | `15m` | Access-token expiry (pairs with rotating 30-day refresh sessions) |
| `REQUEST_TIMEOUT_MS` | `600000` | HTTP request timeout in ms (15s–60m, supports large uploads) |
| `AI_SERVICE_URL` | `http://localhost:8000` | Internal URL for the FastAPI AI service |
| `INTERNAL_AI_SECRET` | *(required, 32+ chars)* | Shared secret — must match `AI_SERVICE_SECRET` |
| `CLIENT_ORIGIN` | `http://localhost:5173` | Comma-separated allowed CORS & Socket.IO origins (no `*`) |
| `MAX_UPLOAD_MB` | `100` | Maximum upload size in MB |
| `MAX_MEDIA_SECONDS` | `1800` | Maximum media duration in seconds |
| `MAX_ACTIVE_JOBS_PER_USER` | `1` | Concurrent active jobs allowed per user |
| `MAX_CONCURRENT_UPLOADS` | `3` | Concurrent upload slots |
| `DAILY_MEDIA_MINUTES` | `120` | Daily media processing quota per user |
| `DAILY_QUESTIONS` | `100` | Daily chat questions quota per user |
| `JOB_RETENTION_DAYS` | `30` | Days before jobs expire and are cleaned up (1–3650) |
| `TRUST_PROXY_HOPS` | `0` | Number of trusted reverse-proxy hops (0–5) |
| `PORT` | `5000` | Express listen port |

> `SELF_URL` is kept in `.env.example` / deployment files as a legacy setting; callbacks now use `EXPRESS_INTERNAL_URL` in `ai-service/.env`.

### `client/.env`

| Variable | Default / Example | Description |
| --- | --- | --- |
| `VITE_API_URL` | `http://localhost:5000` | Base URL of the Express API server |

## API Overview

### Express Gateway (`/api`)

| Group | Method & Path | Auth | Notes |
| --- | --- | --- | --- |
| Health | `GET /api/health` | Public | Liveness check |
| Health | `GET /api/ready` | Public | Readiness check (MongoDB connection state) |
| Auth | `POST /api/auth/register` | Public | Create user account (rate-limited) |
| Auth | `POST /api/auth/login` | Public | Sign in and start session (rate-limited) |
| Auth | `POST /api/auth/refresh` | Session | Rotate refresh session (single-use) |
| Auth | `POST /api/auth/logout` | Session | End session and clear refresh cookie |
| Auth | `POST /api/auth/forgot-password` | Public | Request password reset link (non-enumerating, rate-limited) |
| Auth | `POST /api/auth/reset-password` | Public | Reset password with one-time token (revokes sessions) |
| Auth | `POST /api/auth/change-password` | JWT | Change password and rotate sessions |
| Auth | `GET /api/auth/me` | JWT | Current authenticated user (rate-limited) |
| Videos | `GET /api/videos/limits` | JWT | Upload, duration, quota, extension, and retention limits |
| Videos | `POST /api/videos` | JWT | Submit YouTube URL or file upload (**requires `Idempotency-Key`**) |
| Videos | `GET /api/videos` | JWT | Cursor-paginated job list (`limit`, `cursor`) |
| Videos | `GET /api/videos/:id` | JWT | Full job details, transcript, and insights |
| Videos | `GET /api/videos/:id/media` | JWT | Stream uploaded media for the job |
| Videos | `GET /api/videos/:id/chat` | JWT | Paginated chat history (`ChatMessage` collection) |
| Videos | `POST /api/videos/:id/ask` | JWT | Ask a grounded RAG question (returns new message + citations) |
| Videos | `POST /api/videos/:id/cancel` | JWT | Cancel a queued/processing job |
| Videos | `POST /api/videos/:id/retry` | JWT | Create a successor job for a failed/cancelled job (**requires `Idempotency-Key`**) |
| Videos | `DELETE /api/videos/:id` | JWT | Queue durable deletion of job, media, workspace, and vectors (`202`) |
| Internal | `POST /api/internal/jobs/progress` | `X-Internal-Secret` | Worker progress snapshot notification |

> `Idempotency-Key` must be 16–128 characters (`[A-Za-z0-9_-]`; a UUID works). Reusing the same key with different input returns `409 IDEMPOTENCY_CONFLICT`. Full request/response schemas and Socket.IO payloads are documented in [docs/API_CONTRACTS.md](docs/API_CONTRACTS.md).

## Privacy, Data Providers & Retention

- **English audio** is transcribed locally with Whisper inside `ai-service`.
- **Hinglish audio** is sent to **Sarvam STT** for translation to English.
- **Transcripts and questions** are sent to **Mistral API** for summarization, insight extraction, and cited Q&A.
- Uploaded recordings are stored privately per user in MongoDB GridFS and automatically deleted after `JOB_RETENTION_DAYS` (default `30`), or immediately queued for deletion via `DELETE /api/videos/:id`.
- Never place real user recordings in a shared portfolio/recruiter demo. See [docs/PRIVACY_AND_RETENTION.md](docs/PRIVACY_AND_RETENTION.md) for the full lifecycle.

### AI Service (internal)

| Method & Path | Auth | Notes |
| --- | --- | --- |
| `GET /` | None (private network) | Service identifier |
| `GET /health` | None (private network) | Health check |
| `GET /capabilities` | None (private network) | Content scope, language profiles, model/version metadata, limits |
| `POST /ask` | `X-Internal-Secret` | RAG Q&A against a job's ChromaDB collection (`409 INDEX_REBUILD_REQUIRED` if missing) |
| `POST /process` | `X-Internal-Secret` | Legacy intake — validates input and returns `410` (owned by worker queue) |

## Reliability & Operations

Key operational notes for running Reel in production:

- **Durable execution** — MongoDB is the job queue; uploaded files live in GridFS (`jobMedia`). Expired worker leases requeue with bounded backoff (30s → 2m → 10m) and fail after `JOB_MAX_ATTEMPTS`. This is **at-least-once** execution.
- **Recoverable callbacks** — Progress notifications are stored in a coalescing outbox on each job document and delivered asynchronously with retries. If notifications become `delivery.state: "blocked"` after fixing an outage/auth issue, requeue them without re-running AI work:
  ```bash
  cd ai-service
  python worker.py --retry-callbacks
  ```
- **Persistent vector indexes** — ChromaDB stores per-job, attempt-isolated collections under `VECTOR_DB_DIR` (`/var/data/vector_db` in Docker and Render). This is currently a **single-instance** disk setup; use `docker compose down` (not `-v`) to keep volumes.
- **Retention & deletion** — Jobs expire after `JOB_RETENTION_DAYS` (default `30`). The worker scans hourly to expire jobs, remove orphan GridFS files, and clean stale temporary workspaces (>24h). Completed deletions leave a minimal tombstone so idempotency keys cannot recreate deleted jobs.

## Testing

```bash
# Client production build
cd client && npm run build

# Server unit & upload regression tests
cd server && npm test
cd server && node scripts/check-upload-memory.js

# Server lifecycle integration test (requires MongoDB via CALLBACK_TEST_MONGO_URI)
cd server && node --test test/jobLifecycle.integration.test.js

# AI service targeted tests (no paid providers required)
cd ai-service
python -m unittest discover -s tests -p test_settings.py -v
python -m unittest discover -s tests -p test_worker_recovery.py -v
python -m unittest discover -s tests -p test_transcription_cancellation.py -v
python -m unittest discover -s tests -p test_job_lock.py -v
python -m unittest discover -s tests -p test_chroma_boundary.py -v
python -m unittest discover -s tests -p test_vector_persistence.py -v

# With MongoDB available at CALLBACK_TEST_MONGO_URI:
python -m unittest discover -s tests -p test_deletion.py -v
python -m unittest discover -s tests -p test_callback_delivery.py -v

# Security audit policy tests
python -m unittest discover -s security/tests -v
```

CI checks are defined in [.github/workflows/dependency-security.yml](.github/workflows/dependency-security.yml).

## Deployment (Render)

This repo includes [render.yaml](render.yaml) as a Blueprint for three services:

1. Push the repository to GitHub and select **New → Blueprint** in Render.
2. Render creates:
   - `ai-video-assistant-ai-service` (private Docker service with a 1 GiB persistent disk at `/var/data`)
   - `ai-video-assistant-server` (Docker web service)
   - `ai-video-assistant-client` (Static site)
3. Configure the `sync: false` environment variables in each service:
   - **ai-service**: `MONGO_URI`, `MISTRAL_API_KEY`, `SARVAM_API_KEY` (optional), `AI_SERVICE_SECRET`, `EXPRESS_INTERNAL_URL` (Express private origin with port)
   - **server**: `MONGO_URI`, `JWT_SECRET`, `INTERNAL_AI_SECRET` (**same value** as `AI_SERVICE_SECRET`), `AI_SERVICE_URL` (`http://<ai-service-private-host>:8000`), `CLIENT_ORIGIN` (client URL)
   - **client**: `VITE_API_URL` (server public URL)
4. Trigger a manual redeploy of the client after setting `VITE_API_URL` so the static build picks it up.

> **Resource & storage notes:** Local Whisper is CPU/RAM-intensive — use at least a **Standard** instance for `ai-service` (or switch `WHISPER_MODEL=tiny`). Render persistent disks survive restarts/redeploys but are **single-instance only** and prevent zero-downtime deploys.
