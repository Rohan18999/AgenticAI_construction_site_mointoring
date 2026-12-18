<div align="center">

# Construction Safety & Risk Intelligence Platform

**AI-assisted construction site monitoring, worker safety, regulatory compliance, and project-level risk intelligence.**

[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933?logo=node.js&logoColor=white)](#tech-stack)
[![Python](https://img.shields.io/badge/Python-3.10--3.13-3776AB?logo=python&logoColor=white)](#tech-stack)
[![React](https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black)](#tech-stack)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.115%2B-009688?logo=fastapi&logoColor=white)](#tech-stack)
[![MongoDB Atlas](https://img.shields.io/badge/MongoDB-Atlas-47A248?logo=mongodb&logoColor=white)](#tech-stack)
[![Tests](https://img.shields.io/badge/tests-147-2ea44f)](#testing)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](#license)

[Overview](#overview) · [Quick start](#quick-start) · [Architecture](#architecture) · [API reference](#api-reference) · [Documentation](#documentation)

</div>

---

## Overview

**Construction Safety & Risk Intelligence** turns site photos, video clips, and CCTV snapshots into explainable hazard, worker-safety, compliance, insurance, and project-risk records. Custom-trained computer-vision models detect site conditions; deterministic decision agents interpret those detections, link them to evidence, and persist auditable results. A React dashboard and server-rendered PDF reports present the findings to site managers, safety officers, compliance reviewers, and insurers.

The platform is organised into four milestones:

| Milestone | Focus |
| --- | --- |
| **M1 — Site monitoring** | Dual YOLOv8 checkpoints, hazard interpretation, `Severity × Likelihood` scoring, risk heatmap, and zone risk map |
| **M2 — Worker safety** | PPE-to-worker association, evidence-based violations, unsafe-behaviour analytics, attendance, repeat escalation, and alerts |
| **M3 — Compliance & insurance** | 19 evidence-based requirements, inspection register, multi-policy management, exposure scoring, and an Insurance dashboard |
| **M4 — Reporting intelligence** | Consolidated project risk score, recurring patterns, 7-day early warning, four reports plus per-incident reports, orchestration, notifications, mitigation workflows, and an Executive Command Center |

### Design principles

| Principle | What it means in practice |
| --- | --- |
| **Evidence over assumption** | Missing or invisible PPE is reported as *unverified*, never as a violation. |
| **Explainability by construction** | Every score, finding, pattern, forecast driver, and recommendation carries a rationale and source-record references. |
| **Determinism** | The same evidence produces the same result. No LLM is used in decision, scoring, or reporting paths. |
| **Explicit completeness** | Missing evidence lowers the completeness score and marks results provisional; it is never treated as zero risk. |
| **Auditability** | Reports and workflows retain versions, timestamps, reviewer stamps, and evidence links. |
| **Honest notifications** | Every dispatch attempt is recorded. A channel without a configured transport is stored as `Skipped`, never as delivered. |
| **Human records stay human** | Attendance, incidents, inspections, and injury reports are entered by a person or imported; they are never inferred from a detection. |

---

## Contents

- [Key capabilities](#key-capabilities)
- [Architecture](#architecture)
- [Tech stack](#tech-stack)
- [Screenshots](#screenshots)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [Repository layout](#repository-layout)
- [Processing pipeline](#processing-pipeline)
- [Risk and intelligence models](#risk-and-intelligence-models)
- [API reference](#api-reference)
- [Testing](#testing)
- [Database and indexes](#database-and-indexes)
- [Error handling](#error-handling)
- [Scope and limitations](#scope-and-limitations)
- [Documentation](#documentation)
- [Acknowledgements](#acknowledgements)
- [License](#license)

---

## Key capabilities

| Area | Capabilities |
| --- | --- |
| **Media monitoring** | Image and video upload, CCTV snapshot ingestion (`sourceType`, camera, zone), duplicate detection, two YOLOv8 checkpoints, annotated evidence, and per-frame video timelines |
| **Hazard intelligence** | Rule-based hazard interpretation, forklift–worker proximity checks, `S × L` scoring, status workflow, review stamps, probability × impact risk heatmap, and zone risk map |
| **Worker safety** | One-to-one PPE-to-worker association, per-site PPE policy, explicit `no_*` evidence, unsafe-behaviour analytics, worker attendance register, repeat-violation escalation, and alert review |
| **Compliance** | 19 evidence-based requirements across safety standards, building codes, environmental regulations, and insurance, with audit-readiness scoring and an inspection register |
| **Insurance** | Explainable 0–100 exposure model, multi-policy management, PDF extraction with OCR, human confirmation before verification, and a dedicated Insurance dashboard |
| **Project intelligence** | Consolidated project risk score, data-completeness reporting, top-risk grouping, recurring-pattern detection, ranked recommendations, live dashboard refresh, and zone risk ranking |
| **Early warning** | Deterministic 7-day warning with explicit drivers, confidence, and a non-guarantee disclaimer |
| **Reporting** | Daily Site Report, Executive Risk Summary, audit-ready documentation, Project Health Report, and on-demand per-incident reports with server-rendered PDFs |
| **Orchestration** | Seven-step workflow with per-step audit, idempotency keys, retries, partial-failure handling, and rate limiting |
| **Notifications** | Email (SMTP), SMS (Twilio-compatible), Slack, and Microsoft Teams delivery for safety, executive, incident, inspection, and mitigation events, with per-attempt audit and escalation of unacknowledged High/Critical alerts |
| **Mitigation workflows** | Recommendations become owned mitigation tasks with priority, due date, status transitions, closure notes, overdue tracking, and summary metrics |
| **Operations** | Health and deployment checks, single-origin production serving, index synchronization, cascade deletion, scheduled maintenance/compliance runs, and structured logging |

---

## Architecture

```text
React + Vite (:5173)
        │  REST + multipart
        ▼
Node.js / Express (:4100)
        │  validation, deduplication, business rules, all MongoDB writes
        │
        ├── M1 Site Risk Agent          detections → scored hazard records
        ├── M2 Safety Agent             detections → worker PPE assessments → alerts
        ├── M3 Compliance Agent         M1/M2 records + incidents + policies → findings
        ├── M3 Insurance Agent          hazards + incidents + findings → exposure score
        ├── M4 Intelligence Engine      persisted findings → project score, patterns, forecast
        ├── M4 Reporting Agent          intelligence + evidence → four reports + incident reports
        ├── Notification Service        rule-based routing → Email / SMS / Slack / Teams, escalation
        ├── Mitigation Service          recommendations → owned mitigation tasks
        └── Workflow Orchestrator       coordinates the agents and persists every step
        │
        ├── multipart (60s image / 240s video timeout)
        ▼
Python FastAPI (:8000)
        ├── YOLOv8 PPE checkpoint        models/ppe_v1.pt   (12 active classes)
        └── YOLOv8 site-condition model  models/env_v1.pt   (8 environment/electrical classes)
        │
        ▼
MongoDB Atlas
```

**Service boundaries.** Python owns the ML stack (Ultralytics, PyTorch, OpenCV). Node owns REST, Mongoose, risk and safety rules, and every database write. Browsers communicate only with Node, so validation, rate limiting, and persistence cannot be bypassed.

**Perception versus judgement.** FastAPI reports that a bounding box is 91% likely to be `no_helmet`. The Node Safety Agent decides whether that detection belongs to a specific worker and whether it constitutes a violation under the site's PPE policy.

**Two checkpoints.** The PPE checkpoint reliably detects its 12 PPE and machinery classes. A second, dedicated 8-class site-condition model handles environmental and electrical hazards. If `models/env_v1.pt` is absent, the service degrades gracefully to PPE-only and reports this in `/health`.

---

## Tech stack

| Layer | Technology |
| --- | --- |
| **Frontend** | React 18, Vite 6, React Router 6, Recharts, Axios |
| **Backend API** | Node.js 20+, Express 5, Mongoose 8, Multer, Helmet, PDFKit, Nodemailer |
| **AI service** | Python 3.10–3.13, FastAPI, Uvicorn, Ultralytics YOLOv8, PyTorch, OpenCV, PyMuPDF, Tesseract OCR |
| **Database** | MongoDB Atlas |
| **Testing** | Vitest (backend and frontend), pytest (AI service), scripted Bash E2E suite |

---

## Screenshots

| Dashboard | Image monitoring |
| --- | --- |
| ![Dashboard](docs/screenshots/dashboard.png) | ![Monitoring](docs/screenshots/monitoring.png) |

| Hazard management | Hazard detail |
| --- | --- |
| ![Hazards](docs/screenshots/hazards.png) | ![Hazard detail](docs/screenshots/hazard-detail.png) |

| Compliance and insurance | Compliance checks |
| --- | --- |
| ![Compliance and insurance](docs/screenshots/compliance.png) | ![Compliance checks](docs/screenshots/compliance-checks.png) |

| Current policies and assessment history |
| --- |
| ![Current insurance policies and assessment history](docs/screenshots/compliance-policy-history.png) |

The interface uses a neutral slate canvas, navy navigation, and a safety-blue accent. Raw detections are teal, confirmed PPE hazards are red, and site-condition hazards are amber. Every hazard row displays `S × L = score`. The Safety Intelligence page applies the same system to PPE compliance, worker history, and alerts. The Compliance & Insurance page uses green for compliant requirements, red for open violations, amber for pending evidence, and an explainable 0–100 insurance exposure score.

---

## Quick start

### Requirements

- Node.js 20+
- Python 3.10–3.13 (Python 3.15 is not yet supported by PyTorch; use `python3.13`)
- A MongoDB Atlas cluster
- The two model checkpoints: `ai-service/models/ppe_v1.pt` and `ai-service/models/env_v1.pt`

### Option A — One-command setup

```bash
make setup   # install backend + frontend dependencies and create the AI venv
make dev     # start AI service, backend API, and frontend together via scripts/dev.sh
```

`scripts/dev.sh` requires `MONGODB_URI` to be set in `backend/.env` and starts all three services with coordinated shutdown on exit.

### Option B — Manual setup

```bash
git clone https://github.com/Rohan18999/AgenticAI_construction_site_mointoring.git
cd AgenticAI_construction_site_mointoring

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
# Set MONGODB_URI to your Atlas URI, including the database name:
# mongodb+srv://<user>:<password>@<cluster>.mongodb.net/construction_risk_m1?retryWrites=true&w=majority
npm run dev   # listens on :4100

# 3. Frontend (new terminal)
cd frontend
npm install
cp .env.example .env
npm run dev   # http://localhost:5173
```

Open <http://localhost:5173>, create a site, and upload an image or video from **Media monitoring**. The application starts with an empty database; no seed data is included.

### Production build

For a single-origin deployment, build the React application and let Express serve it:

```bash
cd frontend && npm run build
cd ../backend
NODE_ENV=production SERVE_FRONTEND=true node src/server.js
```

See [`docs/deployment.md`](docs/deployment.md) for the complete production checklist, security guidance, health checks, and monitoring.

### Model checkpoints

The checkpoints are not committed. See [`docs/model.md`](docs/model.md) for dataset, checkpoint, and metric provenance.

To train the M1 environment and electrical checkpoint, add `ROBOFLOW_API_KEY` to `ai-service/.env` and run:

```bash
cd ai-service
./.venv/bin/pip install -r requirements-training.txt
./.venv/bin/python scripts/train_environment_model.py
```

The script downloads the CC BY 4.0 Construction-OHMDJ dataset, verifies that all eight supported environment, electrical, and structural classes are present, trains with MPS on supported Macs or CPU otherwise for up to 80 epochs by default, evaluates a held-out test split when available, and writes `models/env_v1.pt`. Restart the AI service after training so it loads the new checkpoint.

---

## Configuration

Every service ships with an `.env.example`. Copy it to `.env` and adjust as needed. Secrets (`.env`), runtime uploads, and model weights (`.pt`) are excluded from version control.

### Backend (`backend/.env`)

| Variable | Purpose |
| --- | --- |
| `MONGODB_URI` | **Required.** MongoDB Atlas connection string, including database name |
| `PORT` | API port (default `4100`) |
| `NODE_ENV` | `development`, `production`, or `test` |
| `AI_SERVICE_URL` | FastAPI base URL (default `http://127.0.0.1:8000`) |
| `CORS_ORIGIN` | Comma-separated allowed frontend origins |
| `UPLOAD_DIR` | Local storage directory for original and annotated media |
| `MAX_UPLOAD_MB`, `MAX_VIDEO_MB`, `MAX_INSURANCE_MB` | Size limits for images, videos, and insurance PDFs |
| `UPLOAD_RATE_WINDOW_MS`, `UPLOAD_RATE_MAX` | Upload rate limiting (default: 20 requests/minute) |
| `M4_AUTO_ORCHESTRATE` | Run the orchestration workflow after successful uploads (default `true`) |
| `M4_AUTO_ORCHESTRATE_INTERVAL_MIN` | Optional scheduled orchestration interval (`0` disables) |
| `NOTIFICATIONS_ENABLED` | Enable notification dispatch and the maintenance scheduler |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `NOTIFY_EMAIL_FROM`, `NOTIFY_EMAIL_REPLY_TO`, `NOTIFY_EMAIL_TO` | Email transport and workspace fallback recipient |
| `SMS_PROVIDER_URL`, `SMS_PROVIDER_TOKEN`, `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `SMS_FROM`, `NOTIFY_SMS_TO` | SMS transport configuration |
| `SLACK_WEBHOOK_URL`, `TEAMS_WEBHOOK_URL` | Slack and Microsoft Teams incoming webhooks |
| `ALERT_ESCALATION_MINUTES` | Default escalation window for unacknowledged High/Critical alerts |
| `SERVE_FRONTEND` | Serve the built React app from Express in production |

### AI service (`ai-service/.env`)

| Variable | Purpose |
| --- | --- |
| `MODEL_PATH`, `MODEL_VERSION` | PPE checkpoint path and reported version |
| `ENV_MODEL_PATH` | Environment/electrical checkpoint path |
| `CONF_THRESHOLD`, `ENV_CONF_THRESHOLD`, `IOU_THRESHOLD` | Detection thresholds (default `0.35` PPE, `0.30` environment, `0.45` IoU) |
| `VIDEO_MAX_FRAMES`, `VIDEO_MAX_SECONDS` | Video sampling limits |
| `INSURANCE_OCR_DPI`, `INSURANCE_OCR_LANG` | PDF OCR settings |
| `ROBOFLOW_API_KEY` | Only needed for dataset download and training |

### Frontend (`frontend/.env`)

| Variable | Purpose |
| --- | --- |
| `VITE_API_URL` | Backend API base URL (default `http://127.0.0.1:4100/api`) |

---

## Repository layout

```text
ai-service/            FastAPI + Ultralytics perception service
  app/main.py            application factory, /health, /model-info
  app/routers/analyze.py POST /analyze and POST /analyze-video
  app/services/detector.py validate → predict (PPE + environment) → annotate
  app/services/video.py   frame sampling → per-frame inference → track aggregation
  app/services/insurance.py PDF text/OCR extraction and multi-policy segmentation
  app/services/model_manager.py load both checkpoints once at startup
  app/routers/insurance.py POST /insurance/extract
  models/ppe_v1.pt      fine-tuned YOLOv8 PPE checkpoint (12 active classes)
  models/env_v1.pt      dedicated YOLOv8 site-condition checkpoint (8 classes)
  tests/                22 pytest tests

backend/               Node/Express API
  src/agents/siteRiskAgent.js          deterministic hazard agent
  src/agents/safetyAgent.js            deterministic worker PPE agent
  src/agents/complianceAgent.js        evidence-based requirement evaluation
  src/agents/insuranceAgent.js         explainable 0–100 exposure model
  src/agents/riskIntelligenceAgent.js  M4 project score, patterns, forecast, actions
  src/agents/reportingAgent.js         M4 daily / executive / audit / health + incident reports
  src/config/safetyRules.js            PPE policy, thresholds, severity escalation
  src/config/complianceRules.js        19 compliance requirements and evidence rules
  src/config/m4Rules.js                M4 versions, weights, risk bands, report types
  src/config/notificationRules.js      notification channels, event routing, severity thresholds
  src/config/riskRules.js              hazard rule knowledge base
  src/engine/hazardInterpreter.js      detections → hazard drafts + proximity rule
  src/engine/riskScoring.js            Severity × Likelihood → risk band
  src/services/monitoring.js           upload pipeline, dedupe, safety alert upserts
  src/services/safetyWorkers.js        worker assignment, repeat-violation history
  src/services/compliance.js           evidence collection, assessment runs, reports
  src/services/insurancePolicies.js    multi-policy status, ordering, primary selection
  src/services/insuranceDocuments.js   PDF upload, review/confirm, secure source retrieval
  src/services/intelligence.js         M4 evidence collection + intelligence persistence
  src/services/executiveAlerts.js      project-level alert upsert and auto-resolve
  src/services/reporting.js            report generation, history, latest-by-type
  src/services/projectReportPdf.js     server-side PDF rendering for project reports
  src/services/orchestrator.js         workflow runner (7 steps), idempotency, step audit
  src/services/executive.js            executive overview + deployment health
  src/services/zones.js                risk heatmap, zone risk map, zone name resolution
  src/services/attendance.js           worker attendance register and roll-up
  src/services/inspections.js          inspection register, derived status, overdue sweep
  src/services/notifications.js        Email/SMS/Slack/Teams dispatch, audit log, escalation sweep
  src/services/mitigation.js           recommendation → mitigation task sync and workflow
  src/services/scheduler.js            periodic maintenance, overdue sweeps, optional orchestration
  src/services/aiService.js            FastAPI client and error mapping
  src/services/storage.js              UUID files and path-traversal-safe resolution
  src/models/                          Site, MonitoringImage, Hazard, Worker,
                                       SafetyAssessment, SafetyAlert, Incident,
                                       ComplianceAssessment, ComplianceCheck,
                                       InsuranceCase, InsurancePolicy, InsuranceDocument,
                                       ProjectIntelligence, ProjectReport,
                                       ExecutiveAlert, WorkflowRun, Notification,
                                       MitigationTask, Attendance, Inspection
  src/routes/                          sites, monitoring, hazards, safety, compliance,
                                       intelligence, reports, executive, dashboard, health,
                                       notifications, mitigation
  scripts/recompute-safety.js          rebuild safety records after a rules upgrade
  scripts/migrate-insurance-policies.js remove the legacy single-policy index
  tests/                               95 agent/scoring, API/document, and integration tests

frontend/              React + Vite dashboard
  src/pages/                           Dashboard, Sites, Monitoring, Hazards,
                                       HazardDetail, Safety, Compliance, Insurance,
                                       Executive, Reports, Workflows, Notifications
  src/components/BoundingBoxes.jsx     letterbox-safe overlay of raw detections
  src/components/VideoPlayer.jsx       video playback + nearest-sampled-frame overlay
  src/components/Layout.jsx            application shell and navigation
  src/pages/tests/                     30 Vitest tests

uploads/               original/ and annotated/ server-generated files
docs/                  model provenance, module flows, deployment guide, screenshots
e2e_test.sh            scripted end-to-end check (M1 + M2 + M3 + M4)
scripts/dev.sh         start all three services together
Makefile               setup / dev / test / build / e2e / clean shortcuts
```

---

## Processing pipeline

1. **Site setup.** `POST /api/sites` creates the site that every record belongs to. Sites store a `requiredPpe` policy that defaults to helmet, vest, gloves, boots, and goggles, plus an optional `startDate`, named `zones`, `notificationContacts`, and `escalationMinutes`.
2. **Ingestion.** `POST /api/monitoring/upload` (multipart field `image`, plus `siteId`) or `POST /api/monitoring/upload-video` (field `video`) is rate-limited to 20 requests per minute. `POST /api/monitoring/snapshot` ingests one CCTV/NVR still frame with a camera name and optional zone; it runs through the same validation and analysis pipeline. Files are read into memory by multer and are never written to disk before validation. An optional `zone` on any upload assigns resulting hazards, assessments, alerts, and incidents to a named site zone.
3. **Validation.** `validateFile()` and `validateVideoFile()` check MIME type, size (10 MB image or 120 MB video), and magic bytes.
4. **Deduplication.** `sha256(buffer)` plus `MonitoringImage.findOne({siteId, fileHash})` returns the existing analysis for a duplicate upload. The unique index `{siteId, fileHash}` is the concurrency backstop.
5. **Perception.** The buffer is sent to FastAPI `/analyze` or `/analyze-video`. FastAPI validates content type and size, decodes with OpenCV, and runs both checkpoints (`conf=0.35` for PPE, `0.30` for environment, `iou=0.45`). Videos are sampled to at most 24 frames, inferred per frame, and aggregated into same-class IoU tracks with first- and last-seen timestamps.
6. **Return of results.** Detections and image dimensions, or video metadata and frames, return to Node.
7. **Site Risk Agent.** `interpret()` maps missing-PPE and site-condition classes through `classRules` and runs the forklift–worker proximity rule. `riskScoring` computes **S × L**.
8. **Safety Agent.** One-to-one PPE-to-worker association, evidence-based violation rules, per-site required PPE, and `unknownItems` for PPE that was not visible.
9. **Persistence.** Hazards, worker observations, and one alert per `(assessment, violation type)` are saved with occurrence tracking. Derived records are deleted if any persistence step fails, so retries cannot be blocked by orphans.
10. **Presentation.** The dashboard renders the original image with client-side boxes, or a video player with the nearest sampled-frame overlay. Safety Intelligence renders compliance, worker history, alerts, and daily or weekly trends.
11. **Compliance and Insurance.** `POST /api/compliance/assess` collects the site's hazards, PPE observations, unresolved alerts, incidents, and policy records; evaluates every compliance requirement; persists each finding; and passes the findings to the Insurance Agent. Re-running creates a new history record. Resolving a finding carries forward only while the underlying evidence is unchanged.
12. **M4 orchestration.** `POST /api/executive/orchestrate` coordinates the existing agents as a seven-step workflow: collect evidence → run the M3 Compliance and Insurance Agents → run the Risk Intelligence Engine → refresh executive alerts → generate the four reports → sync mitigation tasks → publish. Each step is persisted with its status and duration, and an idempotency key prevents duplicate runs. A successful monitoring upload can trigger the same workflow automatically, and an optional timer (`M4_AUTO_ORCHESTRATE_INTERVAL_MIN`) runs scheduled compliance/orchestration cycles.
13. **Intelligence Engine.** Consolidates hazards, PPE observations, compliance findings, and insurance exposure into one explainable 0–100 project risk score. It re-normalizes weights when evidence is missing, marks the result provisional, detects recurring patterns, produces a rule-based 7-day early warning, and ranks operational recommendations.
14. **Reporting Agent.** Turns the same intelligence run and evidence into a Daily Site Report, Executive Risk Summary, audit-ready documentation, and a Project Health Report. A fifth report type, the per-incident report, is generated on demand (one report for each of the most recent recorded incidents, up to five) from the stored incident record, related evidence, and corrective actions. Reports are stored with the intelligence run that produced them and can be downloaded as server-rendered PDFs from the Report Center.
15. **Notifications and mitigation workflows.** `Notification` rows are written for each eligible site contact or channel fallback. Email, SMS, Slack, and Teams each have an independent adapter; unconfigured channels are recorded as `Skipped`. High/Critical alerts that stay unacknowledged for the configured escalation window are escalated once and re-notified. `MitigationTask` rows are synced from ranked recommendations, then owned, worked, and closed with status transitions, closure notes, and overdue tracking. A periodic maintenance sweep marks overdue inspections and refreshes overdue tasks.

---

## Risk and intelligence models

### M1 — Hazard scoring

| Factor | Meaning |
| --- | --- |
| Severity 1–5 | Consequence if the hazard materializes (from `riskRules.js`) |
| Likelihood 1–5 | Exposure likelihood; model confidence can add +1 at ≥ 0.80 |
| Score `S × L` | ≤ 4 Low · 5–9 Medium · 10–16 High · 17–25 Critical |

A lone `forklift` is deliberately **not** a hazard. A proximity hazard is created only when a `person` box is inside the forklift box expanded by 10% of its diagonal, or within 12% of the image diagonal from its center. This is explicitly labelled an approximate image-space indicator. Compliant PPE classes (`helmet`, `vest`, `boots`, `gloves`, `goggles`) and a lone forklift create no hazards. Environmental classes such as `exposed_wires`, `debris`, `water_ponding`, and `rusted_steel` become hazards through the same explainable rule engine.

### M2 — Safety Agent

See [`docs/m2-safety.md`](docs/m2-safety.md) for full detail. In summary:

- **One-to-one association.** Each PPE box is matched to at most one worker using a containment and center-inside score with greedy best-match. A helmet shared by overlapping worker boxes is not credited to both.
- **Evidence, not absence.** A `no_*` detection above 0.50 confidence is a violation. A positive `helmet`, `vest`, or similar detection above 0.35 is compliant. If neither is visible, the item is `unverified` — never a fabricated violation with confidence 0.
- **Conflict resolution.** When both a positive and negative box for the same item match a worker, the higher-confidence detection wins.
- **Per-site policy.** `Site.requiredPpe` limits which items are evaluated.
- **Repeat escalation.** Assigning observations to a registered worker recomputes violation streaks. The third occurrence escalates severity by one step and creates a `Repeated … violation` alert.
- **Alerts.** One alert per observation or violation, with `occurrences` and `lastSeenAt`. A unique dedupe key plus atomic upsert prevents duplicates without collapsing distinct workers.
- **Analytics.** Compliance rate counts observations with no missing-PPE violation. PPE that was not visible is reported separately as unverified with a verified-coverage percentage. Daily and weekly trends leave empty periods as `null` instead of plotting a misleading 0%.
- **Unsafe behaviour and zones.** Beyond missing PPE, rule flags cover multiple simultaneous PPE failures, unverifiable protective items, and approximate machinery proximity; they are surfaced on the Safety Intelligence page and by `/api/safety/behavior`. Zones let hazards, alerts, observations, and incidents be ranked in a zone risk map; the zone index is a prioritisation score, not a probability.
- **Attendance.** `/api/safety/attendance` records check-in/check-out or absence per worker per shift date, with a daily roll-up. Attendance is never inferred from image detections.

After changing the safety rule version, rebuild historical records from stored detections:

```bash
cd backend && npm run safety:recompute
```

### M3 — Compliance and Insurance Agents

See [`docs/m3-flow.md`](docs/m3-flow.md) for the full rule catalogue, scoring, and API. In summary:

- **Evidence, not assertion.** Every finding links to hazard IDs, safety-alert or assessment IDs, incident IDs, or the policy record. Detections below 0.35 confidence are excluded, and `Pending` is used when the evidence cannot decide the requirement.
- **Four statuses.** `Compliant`, `Non-compliant`, `Pending`, and `Not applicable`. The compliance score is computed only from verified requirements; audit readiness reports how much of the applicable set could actually be verified.
- **19 requirements** across safety standards, building codes, environmental regulations, and insurance requirements, with per-requirement weight, regulation reference, and corrective action.
- **Insurance exposure** is a 0–100 model: hazards 30%, incidents 30%, PPE compliance 15%, compliance findings 15%, and policy status 10%. It never estimates premiums, claim amounts, or financial losses. Policy limits are shown only when a user enters the real figure.
- **Multiple policies.** A site can hold several confirmed policies. Every assessment evaluates all of them and snapshots each record, flagging expired, upcoming, incomplete, and unreviewed documents. Primary selection is deterministic: latest active expiry, then earliest upcoming, then most recent expiry.
- **PDF intake and review.** Uploaded PDFs are byte-validated, size-limited, hashed for duplicate prevention, stored with server-generated names, and parsed locally with PyMuPDF and Tesseract OCR. Combined PDFs can yield several policy candidates. Nothing is verified until a reviewer checks the fields, missing-field indicators, source pages, and source text, then confirms or discards. Password-protected, corrupt, and unreadable PDFs are rejected.
- **History and resolution.** Each run is stored with its checks and insurance case. Resolving a violation records the reviewer and note. A re-assessment keeps the resolution while the evidence fingerprint is unchanged and reopens it when new evidence appears.
- **Policies versus history.** The dashboard lists current policies separately from assessment runs. Policies show live `Active`, `Expired`, `Upcoming`, or `Missing` status plus source PDF, edit, and remove actions. Historical rows show the Insurance Risk Score, risk classification, and Claim Risk recorded at that time, and can open the stored checks and insurance case.
- **Inspection register.** `/api/compliance/inspections` tracks Routine, Statutory, Insurance, and Special inspections with scheduled/completed/cancelled status, inspector, zone, findings, and derived overdue state. A completed inspection is direct evidence for the current-inspection requirement; an overdue inspection is flagged and notified, never auto-completed.
- **Reporting.** `GET /api/compliance/report` downloads a PDF containing the executive summary, category breakdown, every check with evidence, violations and corrective actions, the confirmed-policy table, the insurance factor table, the incident register, and limitations. The PDF is rendered server-side from the stored assessment, so the download is deterministic and needs no browser. A dedicated Insurance dashboard presents the exposure score, factor breakdown, coverage status and gaps, and recommended actions.

### M4 — Reporting Intelligence and Orchestration

See [`docs/m4-flow.md`](docs/m4-flow.md) for the full model, formulas, and API. In summary:

- **Consolidation, not a new opinion.** The Intelligence Engine only reads persisted M1–M3 findings. It never re-detects, re-scores, or invents a record. Every component links back to a hazard, observation, compliance check, or insurance factor.
- **Project risk score.** `hazards 30% + safety 25% + compliance 25% + insurance 20%`, where each component is a 0–100 risk value and higher is worse. Unavailable evidence is dropped and the remaining weights are re-normalized. The snapshot records `dataCompleteness` and `provisional`, so a score based on partial evidence can never masquerade as complete. Bands: `≥ 80 Critical`, `≥ 60 High`, `≥ 35 Medium`, otherwise `Low`.
- **Patterns.** Recurring hazard classes and PPE violations are grouped by stable keys and compared over the latest 7 days versus the preceding 7 days. Only patterns with at least two occurrences are reported; the trend is `increasing`, `decreasing`, or `stable`.
- **Forecast.** A deterministic 7-day early-warning score based on hazard severity, increasing patterns, repeat violations, open compliance violations, and insurance exposure, labelled `Low`, `Medium`, or `High`. It carries an explicit disclaimer: it is **not** a guarantee or a statistical probability that an incident will occur.
- **Recommendations.** Ranked `P1`, `P2`, and `P3` actions, each with a rationale, due window, and the agent or risk it addresses. P1 is reserved for Critical conditions and immediate controls.
- **Reports.** Daily Site Report, Executive Risk Summary, audit-ready documentation, and Project Health Report are generated from one intelligence snapshot. Every section is deterministic and references the evidence IDs used. The per-incident report is generated on demand as one report per recent incident (up to five) and restates its recorded facts without asserting a cause. PDFs are rendered server-side.
- **Risk visualizations.** The Construction Risk dashboard renders a probability × impact heatmap (inherent = all hazards in the window; residual = still-open hazards) and a site zone risk map with high-risk zones; the dashboard polls its read endpoints every 30 seconds for near-real-time refresh.
- **Executive Command Center.** One screen shows project health, the consolidated score, agent status, top risks, recurring patterns, forecast, recommendations, executive alerts, report downloads, workflow history, and links to every existing dashboard.
- **Orchestration.** The workflow service, which is not an AI agent, persists `WorkflowRun` documents with seven steps, per-step status and duration, errors, an idempotency key, and a final `Completed`, `Partial`, or `Failed` status. A failed intelligence step skips the dependent steps; a failed report step still publishes the intelligence and alerts. Manual runs are rate-limited.

### Notifications and mitigation workflows

See [`docs/notifications-flow.md`](docs/notifications-flow.md) for the full routing matrix, escalation rules, and API. In summary:

- **Four channels, one audited log.** Email (SMTP via nodemailer), SMS (Twilio-compatible REST API), Slack webhook, and Microsoft Teams webhook each have an independent adapter. A channel without configured transport records a `Skipped` row with the reason; it is never reported as delivered.
- **Deterministic routing.** `config/notificationRules.js` maps event categories (`safety_alert`, `executive_alert`, `incident`, `escalation`, `mitigation`, `inspection`, `test`) to default channels and severities. Site notification contacts specify channels and a minimum severity; workspace fallback recipients are used only when a site has no eligible contact.
- **Idempotency.** Dedupe keys prevent the same event, channel, recipient, and escalation level from being sent twice. A retry endpoint re-sends a Failed or previously Skipped row once a transport is configured.
- **Incident escalation.** High/Critical safety and executive alerts that remain unacknowledged past the site's `escalationMinutes` (default from `ALERT_ESCALATION_MINUTES`) are escalated once, stamped with the new level and time, and notified through the escalation routing.
- **Mitigation workflow.** Ranked intelligence recommendations sync into `MitigationTask` rows with stable keys, owners, due dates, and priority. Tasks move through `Open`, `In Progress`, `Blocked`, `Closed`, and `Cancelled`; closing requires a closure note. Re-syncs refresh open tasks without reopening closed ones, and overdue status is derived on every read.
- **Live configuration view.** The Notifications page shows channel configuration, routing rules, delivery log, summary counts, and a test dispatch action that records skipped channels honestly. Sites without notification transport configured remain fully functional; notifications simply appear as `Skipped`.

---

## API reference

All endpoints are prefixed with `/api`.

### Health

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/health` | Service, MongoDB, and AI-service health |

### Sites

| Method | Endpoint | Purpose |
| --- | --- | --- |
| POST/GET | `/sites` | Create or list sites, with per-site counts |
| GET/PUT/DELETE | `/sites/:id` | Detail, update (including `requiredPpe`, `startDate`, `zones`, `notificationContacts`, `escalationMinutes`), or cascade delete |

### Monitoring

| Method | Endpoint | Purpose |
| --- | --- | --- |
| POST | `/monitoring/upload` | Rate-limited multipart image upload and full pipeline |
| POST | `/monitoring/upload-video` | Rate-limited multipart video upload and sampled-frame pipeline |
| GET | `/monitoring/images` | Paginated media listing (`siteId`, `mediaType`, `page`, `limit`) |
| GET | `/monitoring/images/:id` | Image detail with hazards and safety assessments or alerts |
| POST | `/monitoring/snapshot` | Ingest one CCTV/NVR still frame (`image`, `siteId`, `camera`, optional `zone`) through the analysis pipeline |
| GET | `/monitoring/files/:category/:filename` | Serve original or annotated files safely |

### Hazards

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/hazards` | Filters: `status`, `riskLevel`, `category`, `siteId`, `q`, `minRisk`, `sort`, `page` |
| GET | `/hazards/site/:siteId` | Per-site hazards |
| GET | `/hazards/:id` | Full record with image reference |
| PATCH | `/hazards/:id/status` | Status transition and reviewer stamp |

### Safety

| Method | Endpoint | Purpose |
| --- | --- | --- |
| POST/GET | `/safety/workers` | Create or list workers with safety history (`siteId`) |
| GET | `/safety/assessments` | Filters: `siteId`, `imageId`, `workerId`, `compliant`, `verified`, `severity`, `workerCode`, `repeated`, `page` |
| PATCH | `/safety/assessments/:id/worker` | Assign or reassign a worker (`workerId` or `workerCode`) and recompute history |
| GET | `/safety/alerts` | Filters: `siteId`, `workerId`, `status`, `severity`, `violationType`, `repeated`, `page` |
| PATCH | `/safety/alerts/:id/status` | Set `Open`, `Acknowledged`, or `Resolved` with reviewer stamps |
| GET | `/safety/behavior?siteId=&days=` | Unsafe-behaviour flag counts, rate, and breakdown by zone |
| GET | `/safety/zones?siteId=` | Zone names configured on the site plus zones found in records |
| GET | `/safety/attendance?siteId=` | Paginated attendance rows (`date`, `workerId`, `status`, `page`, `limit`) |
| GET | `/safety/attendance/summary?siteId=&days=` | Daily attendance roll-up: present today, on-site now, hours, rate |
| POST | `/safety/attendance` | Record check-in or absence for a worker (`siteId`, `workerId`/`workerCode`, optional `zone`, `note`) |
| PATCH | `/safety/attendance/:id/checkout` | Check a worker out and compute shift hours |
| GET | `/dashboard/safety-overview` | Compliance, verified and unverified observations, violations, repeats, and alert severity breakdown |
| GET | `/dashboard/safety-trends` | Daily (`days`) or weekly (`granularity=week&weeks=`) compliance series |

### Compliance and insurance

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/compliance/requirements` | Compliance rule catalogue and categories |
| POST | `/compliance/assess` | Run the Compliance and Insurance Agents and persist a history record |
| GET | `/compliance/overview?siteId=` | Latest assessment, checks, category breakdown, insurance case, and KPIs |
| GET | `/compliance/checks?siteId=` | Findings; filters `assessmentId`, `status`, `category`, `violationStatus`, `page` |
| PATCH | `/compliance/checks/:id/resolve` | Mark a violation resolved with reviewer and note |
| GET | `/compliance/insurance?siteId=` | Latest insurance assessment |
| GET | `/compliance/history?siteId=&limit=` | Previous assessment runs with their insurance result |
| GET | `/compliance/assessments/:id` | One stored assessment with its checks and insurance case |
| GET | `/compliance/report?siteId=` | Download the PDF report, or `format=json` for structured data |
| POST/GET | `/compliance/incidents` | Create or list incidents (`siteId`, `status`, `severity`); creating an incident dispatches the incident notification |
| PATCH | `/compliance/incidents/:id` | Update status, description, or reporter; closing stamps the reviewer |
| GET/POST | `/compliance/inspections` | List (`status`, `type` filters) or schedule an inspection (`siteId`, `type`, `title`, `scheduledFor`, `inspector`, `zone`) |
| GET | `/compliance/inspections/summary?siteId=` | Completed, scheduled, overdue counts, and latest completed inspection |
| PATCH | `/compliance/inspections/:id` | Update inspection status, findings, completion, or cancellation |
| GET/POST | `/compliance/policies` | List or add confirmed policy records (`siteId`) |
| PATCH/DELETE | `/compliance/policies/:id` | Update or remove one policy record |
| GET/PUT | `/compliance/policy` | Compatibility read or upsert for the selected policy |
| GET/POST | `/compliance/documents` | List uploaded PDFs or upload a PDF (`document` multipart field) |
| GET/DELETE | `/compliance/documents/:id` | Document detail, or remove a PDF and unlink policies |
| POST | `/compliance/documents/:id/confirm` | Confirm reviewed extraction into policy records |
| POST | `/compliance/documents/:id/discard` | Discard an unreviewed extraction |
| GET | `/compliance/documents/:id/file` | Site-scoped source PDF download |

### M4 intelligence, reporting, and executive operations

| Method | Endpoint | Purpose |
| --- | --- | --- |
| POST | `/executive/orchestrate` | Run the full M4 workflow (optional `Idempotency-Key`) |
| GET | `/executive/overview?siteId=` | Executive project health, agent status, alerts, reports, and modules |
| GET | `/executive/trends?siteId=&days=` | Project-risk, compliance, insurance, and hazard series |
| GET | `/executive/workflows?siteId=` | Workflow history with status and steps |
| GET | `/executive/workflows/:id` | One workflow run, including its reports |
| POST | `/executive/workflows/:id/retry` | Re-run the workflow for the same site |
| GET | `/executive/alerts?siteId=` | Project-level alerts with status, severity, and category filters |
| PATCH | `/executive/alerts/:id/status` | Set `Open`, `Acknowledged`, or `Resolved` with reviewer stamp |
| GET | `/executive/deployment` | Deployment health, versions, and database counts |
| GET | `/intelligence/overview?siteId=` | Latest intelligence, history, and open alerts |
| POST | `/intelligence/assess` | Run the Intelligence Engine without reports |
| GET | `/intelligence/history?siteId=&limit=` | Stored intelligence snapshots |
| GET | `/intelligence/alerts?siteId=` | Alias for project-level alerts |
| GET | `/intelligence/:id` | One stored intelligence run |
| POST | `/reports/generate` | Generate all/selected report types (defaults to the four standard reports; `incident` is on demand) |
| GET | `/reports?siteId=` | Report history (filters: `reportType`, `intelligenceId`, `page`) |
| GET | `/reports/latest?siteId=&reportType=` | Latest report per type, or one type |
| GET | `/reports/:id` | One report with its site and intelligence run |
| GET | `/reports/:id/pdf` | Download the server-rendered project report PDF |

### Notifications, escalation, and mitigation

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/notifications/config` | Channel configuration status, event routing rules, and per-site contacts |
| GET | `/notifications` | Delivery log (`siteId`, `channel`, `category`, `status`, `sourceType`, `page`) |
| GET | `/notifications/summary?siteId=` | Sent/skipped/failed/pending counts, per-channel roll-up, last send time |
| POST | `/notifications/test` | Send one test notification through every channel (`siteId` optional) |
| POST | `/notifications/:id/retry` | Re-send one Failed or previously Skipped notification when transport is configured |
| GET | `/mitigation/tasks?siteId=` | List mitigation tasks (`status`, `priority`, `page`, `limit`) |
| GET | `/mitigation/summary?siteId=` | Open/blocked/overdue/due-soon counts, priority breakdown, closure metrics |
| POST | `/mitigation/tasks` | Create a manual corrective-action task |
| PATCH | `/mitigation/tasks/:id` | Update task status, owner, due date, or closure note through the workflow |
| POST | `/mitigation/sync` | Refresh the mitigation register from the latest intelligence run (`siteId`) |

### Dashboard

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/dashboard/overview` | Stat cards |
| GET | `/dashboard/risk-distribution` | Pie chart data |
| GET | `/dashboard/category-distribution?siteId=` | Category bars, global or per site |
| GET | `/dashboard/hazard-trends?days=30` | Daily counts via `$dateToString` |
| GET | `/dashboard/site-summary?siteId=` | Site aggregation |
| GET | `/dashboard/risk-heatmap?siteId=&days=` | Probability × impact matrix for inherent and residual risk |
| GET | `/dashboard/zones?siteId=&days=` | Zone risk map and high-risk zone ranking |
| GET | `/dashboard/recommendations?siteId=` | Ranked recommendations joined with mitigation task ownership and status |

### AI service

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/health` | Checkpoint state and service health |
| GET | `/model-info` | Loaded models and class metadata |
| POST | `/analyze` | Multipart `image`, form `annotate` |
| POST | `/analyze-video` | Multipart `video`, form `annotate` |
| POST | `/insurance/extract` | PDF text and OCR extraction |

---

## Testing

```bash
# Backend: agent/scoring, API/document, and M1–M4 integration tests (isolated MongoDB)
cd backend && npm test

# AI service: 22 pytest tests (loads the real checkpoints and PDF/OCR extraction)
cd ai-service && ./.venv/bin/pytest -q

# Frontend: 30 Vitest tests
cd frontend && npm test

# Full scripted end-to-end run against running services (M1 + M2 + M3 + M4)
./e2e_test.sh
```

Convenience targets: `make test` runs all three suites; `make e2e` runs the scripted end-to-end check; `make build` builds the production frontend.

The integration suites run against isolated databases on the same MongoDB server, derived from `MONGODB_URI` and overridable with `MONGODB_URI_TEST`. The M1–M3 suite uses `construction_risk_test`; the M4 suite uses `construction_risk_m4_test`, so both can run in parallel. Both suites refuse to run unless the database name contains `test`, ensuring the development database is never touched.

**Totals: 95 backend + 22 AI-service + 30 frontend = 147 tests**, plus the scripted E2E suite.

To run every service together:

```bash
./scripts/dev.sh
```

---

## Database and indexes

The application uses the database named in `MONGODB_URI` (default: `construction_risk_m1` on Atlas). There is no local MongoDB dependency and no seeded demo data. Every site, image, hazard, worker observation, and alert is created through the API.

### Spec schema mapping — PostgreSQL reference to MongoDB collections

The specification's database schema is drawn as PostgreSQL tables. The implementation uses MongoDB Atlas with Mongoose documents; the logical entities, relationships, and audit fields are preserved, while each logical table maps to a collection as follows:

| Spec module / logical table | Implementation collection(s) | Notes |
| --- | --- | --- |
| `PROJECTS` | `sites` | Site name, location, status, `requiredPpe`, `startDate`, `zones`, `notificationContacts`, `escalationMinutes` |
| `SITE_RISKS` | `hazards` | Per-detection hazards with severity, likelihood, `S × L` score, status, reviewer stamp, zone, source image, rationale |
| `PPE_VIOLATIONS` | `safety_assessments` | Worker-level PPE observations, verified/missing/unknown items, behaviour flags, recommendation, zone, worker link |
| `SAFETY_INCIDENTS` | `safety_incidents` | Human-entered incidents; the collection name matches the spec table |
| `COMPLIANCE_CHECKS` | `compliance_checks` | Per-assessment requirement findings with evidence references and resolution state |
| `INSURANCE_CASES` | `insurance_cases` | Exposure score, factors, coverage snapshot, claim risk, recommendations |
| `ALERTS` | `safety_alerts`, `executive_alerts` | Observation/violation alerts at worker level and consolidated project-level alerts with dedupe keys |
| `REPORTS` | `project_reports` | Versioned reports tied to an intelligence snapshot, with section items and metrics |
| Notification & workflow module | `notifications`, `mitigation_tasks`, `attendance_records`, `inspections` | Delivery audit log, mitigation tasks, human-recorded attendance, and inspection register |

MongoDB-specific supporting collections are `monitoring_images`, `workers`, `compliance_assessments`, `insurance_policies`, `insurance_documents`, `project_intelligence`, and `workflow_runs`. Mongoose schemas enforce required fields, enums, lengths, references, and unique indexes in the same role a relational schema would use constraints.

### Indexes that matter for correctness

- `MonitoringImage {siteId, fileHash}` unique — upload idempotency.
- `SafetyAssessment {imageId, observationIndex}` unique — no duplicate observations on retry.
- `SafetyAlert {dedupeKey}` unique — no duplicate alerts for the same observation or violation.
- `Worker {siteId, code}` unique, partial and non-empty — worker register integrity.
- `ComplianceCheck {assessmentId, requirementKey}` unique — one finding per requirement per run.
- `InsurancePolicy {siteId, validTo, updatedAt}` — multiple policies per site, ordered by expiry.
- `InsuranceDocument {siteId, sha256}` unique — the same PDF cannot be stored twice per site.
- `ExecutiveAlert {dedupeKey}` unique — one alert per stable project condition per site.
- `WorkflowRun {idempotencyKey}` unique — a retried workflow request cannot create a second run.
- `Notification {dedupeKey}` unique sparse — `dedupeKey` embeds event, channel, recipient, and escalation level, so the same logical notification cannot be dispatched twice.
- `MitigationTask {siteId, key}` unique — one task per recommendation key per site.
- `Attendance {siteId, workerId, shiftDate}` lookup index — the service upserts one row per identified worker per shift date; unidentified import rows remain distinct.
- `Inspection {siteId, status, scheduledFor}` — ordered inspection register and overdue lookups.
- `ProjectIntelligence {siteId, generatedAt}` and `ProjectReport {siteId, reportType, generatedAt}` — fast latest and history queries for the executive dashboard and report center.
- Legacy databases: `npm run migrate:insurance-policies` (also run automatically at startup via `syncIndexes()`) removes the old unique `siteId` index from `insurance_policies`.

---

## Error handling

| Scenario | Behavior |
| --- | --- |
| Invalid MIME, oversize, or fake image | `400`, nothing persisted |
| Duplicate upload | Existing analysis returned with `duplicated: true` |
| AI service unavailable | `502` with the underlying code; `MonitoringImage.status='Failed'` and the error text are saved |
| Model failed to load | FastAPI `/analyze` returns `503`; `/health` reports `modelError` |
| Pipeline failure mid-write | Derived hazards, assessments, and alerts are deleted before the image is marked `Failed` |
| Bad or unknown route | Structured `{error, path}` `404` |
| Unhandled exception | Structured JSON log and a generic `500` response with no internal details leaked |

---

## Scope and limitations

### Implemented

- Site management with a configurable PPE policy
- Image and video upload, validation, deduplication, and analysis
- Dual-checkpoint detection for PPE and site-condition hazards
- Rule-based Site Risk and Safety Agents with `S × L` scoring
- Hazard management, status workflow, and reviewer stamps
- Worker register, observation assignment, and repeat-violation escalation
- Evidence-based PPE alerts with occurrence tracking and review
- Daily and weekly safety analytics, unsafe-behaviour analytics, and a human-recorded attendance register with roll-up
- Zone model and zone risk map with high-risk zone ranking
- Risk heatmap (probability × impact, inherent and residual)
- Evidence-based Compliance Agent with 19 requirements
- Inspection register with derived overdue state and inspection evidence
- Explainable Insurance Agent with multi-policy support and a dedicated Insurance dashboard
- PDF policy extraction with OCR and mandatory human review
- Incident register, incident notifications, and assessment history
- Compliance reporting with server-rendered PDFs
- Construction Risk Intelligence Engine: project score, patterns, 7-day early warning, and recommendations
- Reporting Agent: daily, executive, audit-ready, and project-health reports, plus on-demand per-incident reports, with PDF download
- Executive Command Center, Report Center, and 30-second live dashboard polling
- Seven-step orchestration workflow with step audit, idempotency, and retries
- Notification service: Email, SMS, Slack, and Teams channels with per-attempt audit, skipped-channel recording, retries, and escalation
- Mitigation workflow: recommendation-to-task sync, ownership, due dates, status transitions, closure notes, and overdue tracking
- CCTV/NVR still-frame snapshot ingestion with camera and zone attribution
- Scheduled maintenance and optional orchestration runs
- Production static frontend serving, deployment health, and monitoring support
- 147 automated tests plus a scripted end-to-end suite

### Out of scope by design

- LLM or LangGraph agents
- Cross-image worker re-identification (tracking is assigned manually)
- Statistical incident prediction (the M4 forecast is an explicit rule-based early warning)
- Automatic premium or claim-amount calculation
- Trip-hazard detection
- Live CCTV streaming/video analytics and IoT sensor integration (still-frame snapshots are accepted; cloud object storage is out of scope)
- Multi-user authentication, SSO, and multi-tenant authorization
- Mobile applications

---

## Documentation

| Document | Contents |
| --- | --- |
| [`docs/model.md`](docs/model.md) | Dataset, checkpoint, and metric provenance, including limitations of the available PPE checkpoint |
| [`docs/m1-flow.md`](docs/m1-flow.md) | Site monitoring flow and hazard scoring |
| [`docs/m2-safety.md`](docs/m2-safety.md) | Safety Agent rules, alerts, and analytics semantics |
| [`docs/m2-flow.md`](docs/m2-flow.md) | Worker safety pipeline and API |
| [`docs/m3-flow.md`](docs/m3-flow.md) | Compliance and Insurance Agent flow, rule catalogue, scoring, and API |
| [`docs/m4-flow.md`](docs/m4-flow.md) | Intelligence Engine, reports, orchestration, and M4 API |
| [`docs/notifications-flow.md`](docs/notifications-flow.md) | Notification channels, escalation, mitigation workflows, and API |
| [`docs/deployment.md`](docs/deployment.md) | Production deployment, reliability, security, and monitoring |
| [`docs/annotation-guide.md`](docs/annotation-guide.md) | Annotation conventions for the environment and electrical checkpoint |

---

## Acknowledgements

- **Ultralytics** for YOLOv8 and the training/inference framework.
- The **Ultralytics Construction-PPE** dataset and the Roboflow Universe **Construction-OHMDJ** dataset (CC BY 4.0) used to train and evaluate the environment and electrical checkpoint. Full provenance and limitations are documented in [`docs/model.md`](docs/model.md).
- The open-source communities behind FastAPI, Express, React, Vite, MongoDB, PyMuPDF, and Tesseract OCR.

---

## License

This project is released under the **MIT License**.

```text
MIT License

Copyright (c) 2026 Rohan18999

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

See [`LICENSE`](LICENSE) for the canonical license text.
