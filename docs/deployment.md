# Deployment — Milestones 1–4 and Module 8

The platform is three processes and one managed database:

```
Browser
  │ HTTPS
  ▼
Reverse proxy / TLS termination  (nginx, Caddy, a cloud load balancer, …)
  │
  ├── Node / Express (:4100)   REST, Mongoose, all business rules and Mongo writes
  │      └── serves frontend/dist when SERVE_FRONTEND=true or NODE_ENV=production
  │
  └── Python FastAPI (:8000)   stateless YOLO perception + PDF/OCR extraction
         │
         └── MongoDB Atlas      the only durable store
```

M4 can run as a **single public origin**: Express serves the built React app and the API. The
Python service stays private behind the Node process.

---

## Requirements

- Node 20+
- Python 3.10–3.13 (3.15 is not supported by PyTorch yet)
- MongoDB Atlas cluster (or a compatible MongoDB 6+ deployment)
- The two checkpoints at `ai-service/models/ppe_v1.pt` and `ai-service/models/env_v1.pt`
- A TLS-terminating proxy in front of the Node port

---

## Build

```bash
# Frontend — produces frontend/dist
cd frontend
npm ci
npm run build

# Backend
cd ../backend
npm ci

# AI service
cd ../ai-service
python3.13 -m venv .venv
./.venv/bin/pip install -r requirements.txt
```

`frontend/dist` is intentionally generated, not committed. If it is missing while
`SERVE_FRONTEND=true`, the backend logs a warning and still serves the API.

---

## Environment

Backend (`backend/.env` in development, real environment variables in production):

| Variable | Production guidance |
| --- | --- |
| `NODE_ENV` | `production` |
| `PORT` | `4100` (or what the proxy forwards to) |
| `MONGODB_URI` | Atlas URI including the database name and `retryWrites=true` |
| `AI_SERVICE_URL` | Private address of the FastAPI service |
| `AI_TIMEOUT_MS` / `AI_VIDEO_TIMEOUT_MS` / `AI_INSURANCE_TIMEOUT_MS` | Raise only if the hardware needs it |
| `CORS_ORIGIN` | The exact public origin(s); never `*` in production |
| `SERVE_FRONTEND` | `true` to serve `frontend/dist` from Express (default when `NODE_ENV=production`) |
| `UPLOAD_RATE_MAX` / `UPLOAD_RATE_WINDOW_MS` | Upload budget per client window |
| `WORKFLOW_RATE_MAX` / `WORKFLOW_RATE_WINDOW_MS` | Manual orchestration budget |
| `M4_AUTO_ORCHESTRATE` | `true` to run the workflow after a successful new upload; `false` to require manual runs |
| `M4_AUTO_ORCHESTRATE_INTERVAL_MIN` | Minutes between scheduled workflows for active sites; `0` disables the timer (default) |
| `NOTIFICATIONS_ENABLED` | `true` to record dispatches (including `Skipped` for unconfigured channels); `false` disables notification dispatch and the escalation sweep |
| `APP_BASE_URL` | Public app URL used to build evidence links inside notification messages |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `NOTIFY_EMAIL_FROM`, `NOTIFY_EMAIL_REPLY_TO`, `NOTIFY_EMAIL_TO` | Optional email transport and workspace fallback recipient |
| `SMS_PROVIDER_URL`, `SMS_PROVIDER_TOKEN`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `SMS_FROM`, `NOTIFY_SMS_TO` | Optional Twilio-compatible SMS transport and fallback recipient |
| `SLACK_WEBHOOK_URL`, `TEAMS_WEBHOOK_URL` | Optional Slack and Microsoft Teams incoming webhooks |
| `ALERT_ESCALATION_MINUTES` | Minutes before an unacknowledged High/Critical alert escalates (default `30`; `0` disables); a site can override with `escalationMinutes` |
| `NOTIFY_TIMEOUT_MS` | Timeout for outbound webhook/SMS notification requests (default `10000`) |
| `UPLOAD_DIR` | A persistent, writable volume (default `../uploads`) |
| `MAX_UPLOAD_MB` / `MAX_VIDEO_MB` / `MAX_INSURANCE_MB` | Match the proxy body limit |

All notification channel variables are optional. Leave them empty and the platform records each
attempt as `Skipped` with the reason; it never reports an unconfigured channel as delivered. If
outbound email or chat notifications are required, allow egress from the Node process to the SMTP
host, SMS provider, and Slack/Teams webhook endpoints. Secrets such as `SMTP_PASS`,
`TWILIO_AUTH_TOKEN`, and webhook URLs belong in the platform secret store.

AI service: see `ai-service/.env.example`. `MONGODB_URI` is not needed there — the AI service is
stateless.

Do not commit real secrets. Keep `.env` out of images and inject values from the platform's secret
store.

---

## Start

```bash
# AI service (private)
cd ai-service
./.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000 --workers 1

# Backend (public through the proxy)
cd backend
NODE_ENV=production SERVE_FRONTEND=true node src/server.js
```

Start the AI service with **one worker per loaded checkpoint set** unless you have measured the
memory cost. Both YOLO models are loaded once at startup; multiple workers multiply that memory.
The Node process is stateless apart from the upload volume and MongoDB, so it can be scaled
horizontally behind the proxy.

Example proxy behaviour:

- `GET /` → React SPA (`frontend/dist/index.html`)
- `GET /api/*` → Node API
- `GET /health` → Node health (also available as `/api/health`)
- request body limit at least the largest configured upload (`MAX_VIDEO_MB`)

The Express SPA fallback never intercepts `/api` or `/health`, so client-side routes such as
`/executive` and `/reports` reload correctly.

---

## Health and readiness

| Endpoint | Use |
| --- | --- |
| `GET /api/health` or `/health` | Liveness/readiness. Returns `200` when MongoDB and the AI service are healthy, `503` when degraded |
| `GET /api/executive/deployment` | M4 component versions, database counts, AI health and uptime |
| `GET /ai-service/health` (private) | Checkpoint load state and model error |

`/api/health` reports:

- MongoDB connection state and database name,
- AI service status and checkpoint load state,
- `intelligenceEngine`, `reportingAgent` and `orchestration` readiness,
- whether automatic orchestration is enabled.

Use `/api/executive/deployment` for a deployment dashboard or smoke test. It returns `503` when a
component is degraded, with the individual checks and counts so a failing dependency is obvious.

---

## First-run checklist

1. Start MongoDB and confirm the database name in `MONGODB_URI`.
2. Start the AI service and confirm `/health` reports both checkpoints loaded.
3. Start the backend. On boot it syncs the unique indexes (`ExecutiveAlert.dedupeKey`,
   `WorkflowRun.idempotencyKey`, `Notification.dedupeKey`, `MitigationTask {siteId, key}`),
   the attendance/inspection lookup indexes, and the policy/document indexes, and starts the
   background scheduler (maintenance every 5 minutes; optional orchestration timer).
4. Open the app, create a site and upload one image or video.
5. Confirm the upload response is `Analyzed` and, if auto-orchestration is on, a workflow appears
   on `/executive`.
6. Run `POST /api/executive/orchestrate` with the site ID. Confirm:
   - seven workflow steps, including `mitigation`, reach `Completed`,
   - the executive overview returns a score, agents, alerts and four reports,
   - `GET /api/reports/:id/pdf` returns a PDF.
7. Optionally open `/notifications` and send a test notification. With no transport configured,
   every channel row must read `Skipped` (never `Sent`). Check `/workflows` for the synced
   mitigation tasks.
8. Delete the test site and confirm the M1–M4 and Module 8 collections cascade-delete.

The scripted `e2e_test.sh` performs this sequence against running services.

---

## Reliability

- **Idempotent uploads.** `MonitoringImage {siteId, fileHash}` prevents duplicate analyses.
- **Idempotent workflows.** `WorkflowRun {idempotencyKey}` returns the existing run; duplicate
  monitoring uploads reuse `monitoring:<imageId>`.
- **Partial failure is visible.** A workflow records `Completed`, `Partial` or `Failed` and the
  exact failed step. A failed report step does not hide the intelligence or alerts that were
  already persisted.
- **Retries.** `POST /api/executive/workflows/:id/retry` starts a fresh audited run.
- **No orphaned derived records.** A failed ingestion pipeline deletes its own partial safety and
  hazard writes before marking the media `Failed`.
- **Cascade delete.** Deleting a site removes M1–M4 and Module 8 collections, including
  intelligence, reports, alerts, workflow runs, notifications, mitigation tasks, attendance,
  and inspections.
- **Scheduled maintenance.** While the Node process is running, a 5-minute maintenance sweep
  escalates unacknowledged High/Critical alerts, marks overdue inspections, and refreshes overdue
  mitigation tasks. Each job is isolated; failures are logged and do not block the others.
  The optional orchestration timer (`M4_AUTO_ORCHESTRATE_INTERVAL_MIN`) is off by default and is
  disabled when `NODE_ENV=test`.
- **Honest notification audit.** Dispatch writes a `Notification` row per eligible channel and
  recipient. Unconfigured transports are `Skipped`; failed sends are `Failed` and can be retried
  after configuration is fixed. Dedupe keys prevent duplicate sends for the same event, channel,
  recipient, and escalation level.
- **Graceful shutdown.** `SIGINT`/`SIGTERM` stop the HTTP server and disconnect Mongoose.
- **Mongo indexes.** Keep `syncIndexes()` enabled at startup, or run it as a deploy step, so
  unique constraints exist before traffic arrives.

For a full outage of the AI service, uploads fail with `502` and the media is marked `Failed`; the
existing dashboards, intelligence snapshots and reports remain readable.

---

## Security

- **Helmet** sets standard security headers.
- **CORS** is an explicit allow-list. Set `CORS_ORIGIN` to the public origin only.
- **Multer memory limits** and magic-byte validation run before anything is persisted; images,
  videos and PDFs have independent size caps.
- **Path traversal** is blocked by server-generated filenames and `resolveFile()` containment
  checks; stored paths are never returned in API responses.
- **PDF intake** is byte-validated, hashed for duplicate prevention and parsed locally. Extracted
  policy fields remain unverified until a human confirms them.
- **Rate limits** apply to uploads and manual orchestration.
- **Error handling** returns structured `{error, path}` 404s and a generic 500; internals are
  logged, not returned.
- **Secrets** belong in environment variables, never in the repository or client bundle.
- **Transport** must be HTTPS at the proxy. Do not expose the AI service or MongoDB publicly.
- **Access control.** M4 does not add authentication or multi-tenant authorization. Put the app
  behind your organisation's SSO/reverse-proxy auth, or add an auth layer before exposing it to
  untrusted users.

---

## Monitoring

Track at least:

- `/api/health` status and latency,
- `/api/executive/deployment` degraded checks and version drift,
- workflow outcomes and duration from `workflow_runs` (`Completed` / `Partial` / `Failed`),
- failed workflow steps and their error text,
- upload failure rate and AI-service error codes,
- MongoDB connection state, slow queries and storage growth,
- open executive alerts and their age,
- `dataCompleteness` trend — a persistent drop means evidence collection is broken,
- notification status counts from `/api/notifications/summary`: a growing `Failed` count means a
  transport is misconfigured or unreachable; a large `Skipped` count is expected when channels
  are intentionally not configured,
- unacknowledged High/Critical alerts that have not escalated (`escalatedAt` null past the
  window), and overdue inspections or mitigation tasks from their summary endpoints.

Structured logs are JSON. Never log uploaded file contents, extracted policy text or credentials.
Alert on a sustained `degraded` health status, a rise in `Failed` workflows, or a missing recent
intelligence run for an active site.

---

## Backup and retention

- Back up MongoDB (Atlas continuous backups or scheduled snapshots). The database is the source
  of truth for every finding, report and workflow.
- Back up `UPLOAD_DIR` if original/annotated media and source policy PDFs must be retained.
- Define retention for media, intelligence snapshots, reports, workflow runs, notifications,
  mitigation tasks, attendance, and inspections. Reports, intelligence rows, and the audit log
  are small compared with media; media is usually the storage driver.
- Test a restore before relying on it. A restored database needs the same index sync as a fresh
  deployment.

---

## Upgrade and rollback

1. Back up the database and upload volume.
2. Deploy the new frontend build and backend/AI versions together.
3. Keep `syncIndexes()` in the startup path so new unique constraints are applied.
4. Run the health and deployment checks.
5. Run a single workflow and confirm seven completed steps (including `mitigation`), the four default reports, and PDF download.
6. If rolling back, keep the previous image/build available. Stored M4 snapshots are versioned, so
   older rows remain readable; a rollback does not require deleting `project_intelligence`,
   `project_reports`, `executive_alerts` or `workflow_runs`.

The version strings `m4-intelligence-v1`, `m4-reporting-v1`, and `m4-orchestration-v1` are stored
with the data. Bump them when the rules change so old and new results can be distinguished.
Notification routing, zone scoring, mitigation tasks, attendance, and inspections are additive
collections; a rollback that stops writing them leaves existing M1–M4 data readable, and their
unique indexes can be dropped only if the Module 8 collections are intentionally discarded.
