# Construction Safety & Risk Intelligence — Milestones 1–2

AI-powered construction-site monitoring. Upload a site photo or video clip and the platform:

1. detects people, PPE (worn and visibly missing), forklifts and site-condition hazards with
   two custom-trained **YOLOv8** checkpoints — a 12-class PPE model and a dedicated
   8-class site-condition/electrical model;
2. runs a deterministic **Site Risk Agent** over the detections and scores every hazard as
   **Severity × Likelihood** (1–25) with an explainable rationale;
3. runs a deterministic **Safety Agent** that associates PPE detections with individual workers,
   evaluates each site's PPE policy and distinguishes **violations** (explicit `no_*` evidence)
   from **unverified** items that were simply not visible;
4. persists images/videos, raw detections, per-frame video evidence, hazard records, worker
   observations, repeat-violation history and safety alerts in **MongoDB**;
5. shows stats, charts, annotated evidence, video timelines, worker assignment and alert review
   workflows in a **React** dashboard.

This is the surviving dataset/checkpoint from `Downloads/constuction_site`, rebuilt as a
faithful M1 flow and extended with the M2 Safety Agent and Safety Analytics.

## Screenshots

| Dashboard | Image monitoring |
| --- | --- |
| ![Dashboard](docs/screenshots/dashboard.png) | ![Monitoring](docs/screenshots/monitoring.png) |

| Hazard management | Hazard detail |
| --- | --- |
| ![Hazards](docs/screenshots/hazards.png) | ![Hazard detail](docs/screenshots/hazard-detail.png) |

The interface uses a neutral slate canvas, navy navigation and a safety-blue accent. Raw
detections are teal, confirmed PPE hazards red, site-condition hazards amber, and `S × L = score`
is shown on every hazard row. The Safety Intelligence page uses the same system for PPE
compliance, worker history and alerts.

---

## Architecture

```
React (Vite, port 5173)          presentation only
        │  REST + multipart
        ▼
Node.js / Express (port 4100)    validation, dedupe, business rules, ALL Mongo writes
        │  multipart (axios + form-data, 60s image / 240s video timeout)
        ▼
Python FastAPI (port 8000)       stateless perception only, no DB
        │
        ├── YOLOv8 PPE checkpoint       models/ppe_v1.pt      (12 active classes)
        └── YOLOv8 site-condition model models/env_v1.pt      (8 environment/electrical classes)
        │
        ├── Site Risk Agent      detections → scored hazard records
        └── Safety Agent         detections → worker PPE assessments → alerts
```

Why two backends? Python owns the ML stack (Ultralytics/PyTorch/OpenCV); Node owns REST,
Mongoose, risk/safety rules and the public API. Browsers only ever talk to Node, so validation,
rate limiting and the database cannot be bypassed.

Why two checkpoints? The available PPE checkpoint only reliably detects its 12 PPE/machinery
classes even though its metadata lists site-condition names. Rather than pretend those unused
class slots work, the service runs a second, dedicated 8-class site-condition model alongside it
and merges the detections. If `models/env_v1.pt` is absent, the service degrades gracefully to
PPE-only and says so in `/health`.

Perception ≠ judgement: FastAPI says “this box is 91% a `no_helmet`”; the Node Safety Agent
decides whether that detection belongs to a specific worker and whether it constitutes a
violation under the site's PPE policy.

---

## Quick start

Requirements: Node 20+, Python 3.10–3.13, and a **MongoDB Atlas** cluster. (Python 3.15 is not
supported by PyTorch yet; use `python3.13`.)

```bash
# 1. AI service
cd ai-service
python3.13 -m venv .venv
./.venv/bin/pip install -r requirements.txt
cp .env.example .env
./.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000

# 2. Backend (new terminal)
cd backend
npm install
cp .env.example .env
# edit .env and set MONGODB_URI to your Atlas URI, including the database name:
# mongodb+srv://<user>:<password>@<cluster>.mongodb.net/construction_risk_m1?retryWrites=true&w=majority
npm run dev   # listens on :4100

# 3. Frontend (new terminal)
cd frontend
npm install
cp .env.example .env
npm run dev
```

Open <http://localhost:5173>. Create a site, then upload an image or video from **Media
monitoring**. The application starts with an empty Atlas database — there is no seed data.

The checkpoints live at `ai-service/models/ppe_v1.pt` and `ai-service/models/env_v1.pt`. They
are not committed; see [`docs/model.md`](docs/model.md).

To train the M1 environment/electrical checkpoint, add `ROBOFLOW_API_KEY` to
`ai-service/.env` and run:

```bash
cd ai-service
./.venv/bin/pip install -r requirements-training.txt
./.venv/bin/python scripts/train_environment_model.py
```

The script downloads the CC BY 4.0 Construction-OHMDJ dataset, checks that all eight supported
environment/electrical/structural classes (including exposed wires) are present, trains with MPS
on supported Macs or CPU otherwise for up to 80 epochs by default, evaluates a held-out test split
when available, and writes `models/env_v1.pt`. Restart the AI service after training so it loads
the new checkpoint.

---

## Project layout

```
ai-service/            FastAPI + Ultralytics perception service
  app/main.py            app factory, /health, /model-info
  app/routers/analyze.py POST /analyze and POST /analyze-video
  app/services/detector.py validate → predict (PPE + env) → annotate
  app/services/video.py   frame sampling → per-frame inference → track aggregation
  app/services/model_manager.py load both checkpoints once at startup
  models/ppe_v1.pt      fine-tuned YOLOv8 PPE checkpoint (12 active classes)
  models/env_v1.pt      dedicated YOLOv8 site-condition checkpoint (8 classes)
  tests/                8 pytest tests
backend/               Node/Express API
  src/agents/siteRiskAgent.js      deterministic hazard agent
  src/agents/safetyAgent.js        deterministic worker PPE agent
  src/config/safetyRules.js        PPE policy, thresholds, severity escalation
  src/engine/hazardInterpreter.js  detections → hazard drafts + proximity rule
  src/engine/riskScoring.js        Severity × Likelihood → band
  src/config/riskRules.js          hazard rule knowledge base
  src/services/monitoring.js       upload pipeline, dedupe, safety alert upserts
  src/services/safetyWorkers.js    worker assignment, repeat-violation history
  src/services/aiService.js        FastAPI client + error mapping
  src/services/storage.js          UUID files, path-traversal-safe resolution
  src/models/                      Site, MonitoringImage, Hazard, Worker,
                                   SafetyAssessment, SafetyAlert
  src/routes/                      sites, monitoring, hazards, safety, dashboard, health
  scripts/recompute-safety.js      rebuild safety records after a rules upgrade
  tests/                           20 agent/scoring + 14 API integration tests
frontend/              React + Vite dashboard
  src/pages/                       Dashboard, Sites, Monitoring, Hazards, HazardDetail, Safety
  src/components/BoundingBoxes.jsx letterbox-safe overlay of raw detections
  src/components/VideoPlayer.jsx   video playback + nearest-sampled-frame overlay
  src/components/Layout.jsx        application shell and navigation
  src/pages/tests/                 7 Vitest tests
uploads/               original/ and annotated/ server-generated files
docs/model.md          checkpoint, dataset and metric provenance
docs/m2-safety.md      Safety Agent rules, alerts and analytics semantics
e2e_test.sh            scripted end-to-end check (M1 + M2)
```

---

## The pipeline

1. `POST /api/sites` creates the site that everything hangs off. Sites store a `requiredPpe`
   policy (defaults to helmet, vest, gloves, boots, goggles).
2. `POST /api/monitoring/upload` (multipart field `image`, plus `siteId`) or
   `POST /api/monitoring/upload-video` (field `video`) is rate-limited (20/min) and read into
   memory by multer — never written to disk before validation.
3. `validateFile()` / `validateVideoFile()` check MIME type, size (10 MB image / 120 MB video)
   and magic bytes.
4. `sha256(buffer)` + `MonitoringImage.findOne({siteId,fileHash})` returns the existing
   analysis for a duplicate; the unique index `{siteId,fileHash}` is the concurrency backstop.
5. The buffer is POSTed to FastAPI `/analyze` or `/analyze-video`. FastAPI validates
   content-type/size, decodes with OpenCV and runs both checkpoints (`conf=0.35` PPE /
   `0.30` environment, `iou=0.45`). Videos are sampled to at most 24 frames, inferred per frame,
   then aggregated into same-class IoU tracks with first/last-seen timestamps.
6. Detections and the image dimensions (or video metadata + frames) return to Node.
7. **Site Risk Agent** → `interpret()` maps missing-PPE and site-condition classes through
   `classRules` and runs the forklift–worker proximity rule. `riskScoring` computes **S × L**.
8. **Safety Agent** → one-to-one PPE-to-worker association, evidence-based violation rules,
   per-site required PPE, and `unknownItems` for PPE that was not visible.
9. Records are persisted: hazards, worker observations, and one alert per
   `(assessment, violation type)` with occurrence tracking. All derived records are deleted if
   any persistence step fails, so a retry can never be blocked by orphans.
10. The dashboard renders the original image with client-side boxes (or a video player with the
    nearest sampled-frame overlay), raw detections and hazard cards. Safety Intelligence renders
    compliance, worker history, alerts and daily/weekly trends.

### Risk scoring (M1)

| Factor | Meaning |
| --- | --- |
| Severity 1–5 | Consequence if the hazard materialises (from `riskRules.js`) |
| Likelihood 1–5 | Exposure likelihood; model confidence can add +1 at ≥ 0.80 |
| Score S×L | ≤4 Low · 5–9 Medium · 10–16 High · 17–25 Critical |

A lone `forklift` is deliberately **not** a hazard. A proximity hazard is created only when a
`person` box is inside the forklift box expanded by 10% of its diagonal, or within 12% of the
image diagonal from its centre — explicitly labelled an approximate image-space indicator.
Compliant PPE classes (`helmet`, `vest`, `boots`, `gloves`, `goggles`) and a lone `forklift`
create no hazards. Environmental classes such as `exposed_wires`, `debris`, `water_ponding`
and `rusted_steel` become hazards through the same explainable rule engine.

### Safety Agent (M2)

See [`docs/m2-safety.md`](docs/m2-safety.md) for full detail. In short:

- **One-to-one association.** Each PPE box is matched to at most one worker using a containment
  / centre-inside score and greedy best-match. A helmet shared by overlapping worker boxes is
  not credited to both.
- **Evidence, not absence.** A `no_*` detection above 0.50 confidence is a violation. A positive
  `helmet`/`vest`/... detection above 0.35 is compliant. If neither is visible, the item is
  `unverified` — never a fabricated violation with confidence 0.
- **Conflict resolution.** When both a positive and negative box for the same item match a
  worker, the higher-confidence detection wins.
- **Per-site policy.** `Site.requiredPpe` limits which items are evaluated.
- **Repeat escalation.** Assigning observations to a registered worker recomputes violation
  streaks. The third occurrence escalates one severity step and creates a
  `Repeated … violation` alert.
- **Alerts.** One alert per observation/violation, with `occurrences` and `lastSeenAt`; a unique
  dedupe key plus atomic upsert prevents duplicates without collapsing distinct workers.
- **Analytics.** Compliance rate counts observations with no missing-PPE violation; PPE that was
  not visible is reported separately as unverified with a verified-coverage percentage. Daily and
  weekly trends leave empty periods as `null` instead of plotting a misleading 0%.

After changing the safety rule version, rebuild historical records from stored detections:

```bash
cd backend && npm run safety:recompute
```

---

## API

All endpoints under `/api`.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/health` | Service + Mongo + AI-service health |
| POST/GET | `/sites` | Create / list (with per-site counts) |
| GET/PUT/DELETE | `/sites/:id` | Detail / update (incl. `requiredPpe`) / cascade delete |
| POST | `/monitoring/upload` | Rate-limited multipart image upload → full pipeline |
| POST | `/monitoring/upload-video` | Rate-limited multipart video upload → sampled-frame pipeline |
| GET | `/monitoring/images` | Paginated media listing (`siteId`, `mediaType`, `page`, `limit`) |
| GET | `/monitoring/images/:id` | Image detail + hazards + safety assessments/alerts |
| GET | `/monitoring/files/:category/:filename` | Serve original/annotated file safely |
| GET | `/hazards` | Filters: `status`, `riskLevel`, `category`, `siteId`, `q`, `minRisk`, `sort`, `page` |
| GET | `/hazards/site/:siteId` | Per-site hazards |
| GET | `/hazards/:id` | Full record + image reference |
| PATCH | `/hazards/:id/status` | Status transition + reviewer stamp |
| POST/GET | `/safety/workers` | Create / list workers with safety history (`siteId`) |
| GET | `/safety/assessments` | Filters: `siteId`, `imageId`, `workerId`, `compliant`, `verified`, `severity`, `workerCode`, `repeated`, `page` |
| PATCH | `/safety/assessments/:id/worker` | Assign/reassign a worker (`workerId` or `workerCode`) and recompute history |
| GET | `/safety/alerts` | Filters: `siteId`, `workerId`, `status`, `severity`, `violationType`, `repeated`, `page` |
| PATCH | `/safety/alerts/:id/status` | `Open` / `Acknowledged` / `Resolved` + reviewer stamps |
| GET | `/dashboard/safety-overview` | Compliance, verified/unverified, violations, repeats, alert severity breakdown |
| GET | `/dashboard/safety-trends` | Daily (`days`) or weekly (`granularity=week&weeks=`) compliance series |
| GET | `/dashboard/overview` | Stat cards |
| GET | `/dashboard/risk-distribution` | Pie chart data |
| GET | `/dashboard/category-distribution?siteId=` | Category bars (global or per-site) |
| GET | `/dashboard/hazard-trends?days=30` | Daily counts (`$dateToString`) |
| GET | `/dashboard/site-summary?siteId=` | Site aggregation |

AI service: `GET /health`, `GET /model-info`, `POST /analyze` (multipart `image`, form
`annotate`), `POST /analyze-video` (multipart `video`, form `annotate`).

---

## Tests

```bash
# Backend — 20 agent/scoring tests + 14 API integration tests (Atlas test DB)
cd backend && npm test

# AI service — 8 pytest tests (loads the real checkpoints)
cd ai-service && ./.venv/bin/pytest -q

# Frontend — 7 Vitest tests
cd frontend && npm test

# Full scripted E2E against running services (M1 + M2)
./e2e_test.sh
```

The integration suite runs against an isolated `construction_risk_test` database on the same
Atlas cluster, derived from `MONGODB_URI` (override with `MONGODB_URI_TEST`). It refuses to run
unless the database name contains `test`, so the development database is never touched.

Totals: **20 agent/scoring + 14 API integration + 8 AI-service + 7 frontend = 49 tests**, plus
the scripted E2E below.

```bash
# Run every service together
./scripts/dev.sh
```

### Database

The app uses the database named in `MONGODB_URI` (default: `construction_risk_m1` on Atlas).
There is no local MongoDB dependency and no seeded demo data — every site, image, hazard,
worker observation and alert is created through the API.

Indexes that matter for correctness:

- `MonitoringImage {siteId, fileHash}` unique — upload idempotency.
- `SafetyAssessment {imageId, observationIndex}` unique — no duplicate observations on retry.
- `SafetyAlert {dedupeKey}` unique — no duplicate alerts for the same observation/violation.
- `Worker {siteId, code}` unique (partial, non-empty codes) — worker register integrity.

---

## Error handling

| Scenario | Behaviour |
| --- | --- |
| Invalid MIME / oversize / fake image | 400, nothing persisted |
| Duplicate upload | Existing analysis returned with `duplicated: true` |
| AI service down | 502 with the underlying code; `MonitoringImage.status='Failed'` and the error text are saved |
| Model failed to load | FastAPI `/analyze` returns 503, `/health` reports `modelError` |
| Pipeline failure mid-write | Derived hazards, assessments and alerts are deleted before the image is marked Failed |
| Bad/unknown route | Structured `{error, path}` 404 |
| Unhandled exception | Logged as structured JSON, generic 500 (no internals leaked) |

---

## Scope boundaries

Implemented (M1–M2): site management with PPE policy, image **and video** upload + analysis,
dual-checkpoint detection (PPE + dedicated site-condition/electrical), rule-based Site Risk and
Safety Agents, S×L scoring, hazard CRUD/status, worker register + observation assignment,
repeat-violation escalation, evidence-based PPE alerts with occurrence tracking and review
workflow, daily/weekly safety analytics, annotated media, idempotency, 49 automated tests +
scripted E2E.

Not implemented (deliberately): LLM/LangGraph agents, cross-image worker re-identification
(tracking is manual assignment), Compliance/Insurance/Reporting agents, trip-hazard detection,
live CCTV, IoT, cloud storage, multi-user auth.

See [`docs/model.md`](docs/model.md) for dataset, checkpoint and metric provenance, including
the honest note about the surviving checkpoint.
