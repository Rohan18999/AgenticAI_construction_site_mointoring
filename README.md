# Construction Safety & Risk Intelligence Platform

**AI-assisted construction site monitoring, worker safety, regulatory compliance, and project-level risk intelligence.**

<p align="center">
  <img alt="Node.js 20+" src="https://img.shields.io/badge/Node.js-20%2B-339933?logo=node.js&logoColor=white" />
  <img alt="Python 3.10–3.13" src="https://img.shields.io/badge/Python-3.10--3.13-3776AB?logo=python&logoColor=white" />
  <img alt="React 18" src="https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=black" />
  <img alt="FastAPI" src="https://img.shields.io/badge/FastAPI-0.115%2B-009688?logo=fastapi&logoColor=white" />
  <img alt="MongoDB Atlas" src="https://img.shields.io/badge/MongoDB-Atlas-47A248?logo=mongodb&logoColor=white" />
  <img alt="142 tests" src="https://img.shields.io/badge/tests-142-2ea44f" />
</p>

## Overview

Construction Safety & Risk Intelligence is an end-to-end platform that turns site photos and video clips into explainable hazard, worker-safety, compliance, insurance, and project-risk records. It combines custom-trained computer vision with deterministic decision agents and presents the results through a React dashboard with downloadable PDF reports.

The platform is delivered in four milestones:

| Milestone | Focus |
| --- | --- |
| **M1** | Site and media monitoring: dual YOLOv8 checkpoints, hazard interpretation, and Severity × Likelihood scoring |
| **M2** | Worker safety: PPE-to-worker association, evidence-based violations, repeat escalation, and alerts |
| **M3** | Compliance and insurance: 19 evidence-based requirements, multi-policy management, and exposure scoring |
| **M4** | Reporting intelligence: project risk score, recurring patterns, 7-day early warning, four reports, orchestration, and an executive dashboard |

### Design principles

- **Evidence over assumption.** Missing or invisible PPE is reported as unverified, not as a violation.
- **Explainability by construction.** Every score, finding, pattern, forecast driver, and recommendation carries a rationale and, where applicable, source-record references.
- **Determinism.** The same evidence produces the same result. No LLM is used in the decision, scoring, or reporting paths.
- **Data completeness is explicit.** Missing evidence lowers a project's completeness score and marks the result provisional; it is never silently treated as zero risk.
- **Auditability.** Reports and workflows retain versions, timestamps, reviewer stamps, and evidence links.

## Contents

- [Key capabilities](#key-capabilities)
- [Architecture](#architecture)
- [Screenshots](#screenshots)
- [Quick start](#quick-start)
- [Repository layout](#repository-layout)
- [Processing pipeline](#processing-pipeline)
- [Risk and intelligence models](#risk-and-intelligence-models)
- [API reference](#api-reference)
- [Testing](#testing)
- [Database and indexes](#database-and-indexes)
- [Error handling](#error-handling)
- [Scope](#scope)
- [Documentation](#documentation)

## Key capabilities

| Area | Capabilities |
| --- | --- |
| **Media monitoring** | Image and video upload, duplicate detection, two YOLOv8 checkpoints, annotated evidence, and per-frame video timelines |
| **Hazard intelligence** | Rule-based hazard interpretation, forklift–worker proximity checks, `S × L` scoring, status workflow, and review stamps |
| **Worker safety** | One-to-one PPE-to-worker association, per-site PPE policy, explicit `no_*` evidence, repeat-violation escalation, and alert review |
| **Compliance** | 19 evidence-based requirements across safety standards, building codes, environmental regulations, and insurance, with audit-readiness scoring |
| **Insurance** | Explainable 0–100 exposure model, multi-policy management, PDF extraction with OCR, and human confirmation before verification |
| **Project intelligence** | Consolidated project risk score, data-completeness reporting, top-risk grouping, recurring-pattern detection, and ranked recommendations |
| **Early warning** | Deterministic 7-day warning with explicit drivers, confidence, and a non-guarantee disclaimer |
| **Reporting** | Daily Site Report, Executive Risk Summary, audit-ready documentation, and Project Health Report with server-rendered PDFs |
| **Orchestration** | Six-step workflow with per-step audit, idempotency keys, retries, partial-failure handling, and rate limiting |
| **Operations** | Health and deployment checks, single-origin production serving, index synchronization, cascade deletion, and structured logging |

## Architecture

```text
React (Vite, :5173)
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
        ├── M4 Reporting Agent          intelligence + evidence → four project reports
        └── M4 Orchestrator             coordinates the agents, persists every step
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

## Quick start

### Requirements

- Node.js 20+
- Python 3.10–3.13 (Python 3.15 is not yet supported by PyTorch; use `python3.13`)
- A MongoDB Atlas cluster
- The two model checkpoints: `ai-service/models/ppe_v1.pt` and `ai-service/models/env_v1.pt`

### Development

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
npm run dev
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
  src/agents/reportingAgent.js         M4 daily / executive / audit / health reports
  src/config/safetyRules.js            PPE policy, thresholds, severity escalation
  src/config/complianceRules.js        19 compliance requirements and evidence rules
  src/config/m4Rules.js                M4 versions, weights, risk bands, report types
  src/engine/hazardInterpreter.js      detections → hazard drafts + proximity rule
  src/engine/riskScoring.js            Severity × Likelihood → risk band
  src/config/riskRules.js              hazard rule knowledge base
  src/services/monitoring.js           upload pipeline, dedupe, safety alert upserts
  src/services/safetyWorkers.js        worker assignment, repeat-violation history
  src/services/compliance.js           evidence collection, assessment runs, reports
  src/services/insurancePolicies.js    multi-policy status, ordering, primary selection
  src/services/insuranceDocuments.js   PDF upload, review/confirm, secure source retrieval
  src/services/intelligence.js         M4 evidence collection + intelligence persistence
  src/services/executiveAlerts.js      project-level alert upsert and auto-resolve
  src/services/reporting.js            report generation, history, latest-by-type
  src/services/projectReportPdf.js     server-side PDF rendering for project reports
  src/services/orchestrator.js         M4 workflow runner, idempotency, step audit
  src/services/executive.js            executive overview + deployment health
  src/services/aiService.js            FastAPI client and error mapping
  src/services/storage.js              UUID files and path-traversal-safe resolution
  src/models/                          Site, MonitoringImage, Hazard, Worker,
                                       SafetyAssessment, SafetyAlert, Incident,
                                       ComplianceAssessment, ComplianceCheck,
                                       InsuranceCase, InsurancePolicy, InsuranceDocument,
                                       ProjectIntelligence, ProjectReport,
                                       ExecutiveAlert, WorkflowRun
  src/routes/                          sites, monitoring, hazards, safety, compliance,
                                       intelligence, reports, executive, dashboard, health
  scripts/recompute-safety.js          rebuild safety records after a rules upgrade
  scripts/migrate-insurance-policies.js remove the legacy single-policy index
  tests/                               57 agent/scoring + 38 API/document/integration tests

frontend/              React + Vite dashboard
  src/pages/                           Dashboard, Sites, Monitoring, Hazards,
                                       HazardDetail, Safety, Compliance,
                                       Executive, Reports
  src/components/BoundingBoxes.jsx     letterbox-safe overlay of raw detections
  src/components/VideoPlayer.jsx       video playback + nearest-sampled-frame overlay
  src/components/Layout.jsx            application shell and navigation
  src/pages/tests/                     25 Vitest tests

uploads/               original/ and annotated/ server-generated files
docs/model.md          checkpoint, dataset, and metric provenance
docs/m2-safety.md      Safety Agent rules, alerts, and analytics semantics
docs/m3-flow.md        Compliance and Insurance Agent flow, rules, scoring, and API
docs/m4-flow.md        Reporting Intelligence and Enterprise Deployment flow and API
docs/deployment.md     production deployment, reliability, security, and monitoring
e2e_test.sh            scripted end-to-end check (M1 + M2 + M3 + M4)
```

## Processing pipeline

1. `POST /api/sites` creates the site that every record belongs to. Sites store a `requiredPpe` policy that defaults to helmet, vest, gloves, boots, and goggles.
2. `POST /api/monitoring/upload` (multipart field `image`, plus `siteId`) or `POST /api/monitoring/upload-video` (field `video`) is rate-limited to 20 requests per minute. Files are read into memory by multer and are never written to disk before validation.
3. `validateFile()` and `validateVideoFile()` check MIME type, size (10 MB image or 120 MB video), and magic bytes.
4. `sha256(buffer)` plus `MonitoringImage.findOne({siteId, fileHash})` returns the existing analysis for a duplicate upload. The unique index `{siteId, fileHash}` is the concurrency backstop.
5. The buffer is sent to FastAPI `/analyze` or `/analyze-video`. FastAPI validates content type and size, decodes with OpenCV, and runs both checkpoints (`conf=0.35` for PPE, `0.30` for environment, `iou=0.45`). Videos are sampled to at most 24 frames, inferred per frame, and aggregated into same-class IoU tracks with first- and last-seen timestamps.
6. Detections and image dimensions, or video metadata and frames, return to Node.
7. **Site Risk Agent:** `interpret()` maps missing-PPE and site-condition classes through `classRules` and runs the forklift–worker proximity rule. `riskScoring` computes **S × L**.
8. **Safety Agent:** one-to-one PPE-to-worker association, evidence-based violation rules, per-site required PPE, and `unknownItems` for PPE that was not visible.
9. Records are persisted: hazards, worker observations, and one alert per `(assessment, violation type)` with occurrence tracking. Derived records are deleted if any persistence step fails, so retries cannot be blocked by orphans.
10. The dashboard renders the original image with client-side boxes, or a video player with the nearest sampled-frame overlay. Safety Intelligence renders compliance, worker history, alerts, and daily or weekly trends.
11. **Compliance and Insurance:** `POST /api/compliance/assess` collects the site's hazards, PPE observations, unresolved alerts, incidents, and policy records; evaluates every compliance requirement; persists each finding; and passes the findings to the Insurance Agent. Re-running creates a new history record. Resolving a finding carries forward only while the underlying evidence is unchanged.
12. **M4 orchestration:** `POST /api/executive/orchestrate` coordinates the existing agents as a workflow: collect evidence → run the M3 Compliance and Insurance Agents → run the Risk Intelligence Engine → refresh executive alerts → generate the four reports → publish. Each step is persisted with its status and duration, and an idempotency key prevents duplicate runs. A successful monitoring upload can trigger the same workflow automatically.
13. **Intelligence Engine:** consolidates hazards, PPE observations, compliance findings, and insurance exposure into one explainable 0–100 project risk score. It re-normalizes weights when evidence is missing, marks the result provisional, detects recurring patterns, produces a rule-based 7-day early warning, and ranks operational recommendations.
14. **Reporting Agent:** turns the same intelligence run and evidence into a Daily Site Report, Executive Risk Summary, audit-ready documentation, and a Project Health Report. Reports are stored with the intelligence run that produced them and can be downloaded as server-rendered PDFs from the Report Center.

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
- **Reporting.** `GET /api/compliance/report` downloads a PDF containing the executive summary, category breakdown, every check with evidence, violations and corrective actions, the confirmed-policy table, the insurance factor table, the incident register, and limitations. The PDF is rendered server-side from the stored assessment, so the download is deterministic and needs no browser.

### M4 — Reporting Intelligence and Orchestration

See [`docs/m4-flow.md`](docs/m4-flow.md) for the full model, formulas, and API. In summary:

- **Consolidation, not a new opinion.** The Intelligence Engine only reads persisted M1–M3 findings. It never re-detects, re-scores, or invents a record. Every component links back to a hazard, observation, compliance check, or insurance factor.
- **Project risk score.** `hazards 30% + safety 25% + compliance 25% + insurance 20%`, where each component is a 0–100 risk value and higher is worse. Unavailable evidence is dropped and the remaining weights are re-normalized. The snapshot records `dataCompleteness` and `provisional`, so a score based on partial evidence can never masquerade as complete. Bands: `≥ 80 Critical`, `≥ 60 High`, `≥ 35 Medium`, otherwise `Low`.
- **Patterns.** Recurring hazard classes and PPE violations are grouped by stable keys and compared over the latest 7 days versus the preceding 7 days. Only patterns with at least two occurrences are reported; the trend is `increasing`, `decreasing`, or `stable`.
- **Forecast.** A deterministic 7-day early-warning score based on hazard severity, increasing patterns, repeat violations, open compliance violations, and insurance exposure, labelled `Low`, `Medium`, or `High`. It carries an explicit disclaimer: it is **not** a guarantee or a statistical probability that an incident will occur.
- **Recommendations.** Ranked `P1`, `P2`, and `P3` actions, each with a rationale, due window, and the agent or risk it addresses. P1 is reserved for Critical conditions and immediate controls.
- **Four reports.** Daily Site Report, Executive Risk Summary, audit-ready documentation, and Project Health Report are generated from one intelligence snapshot. Every section is deterministic and references the evidence IDs used. PDFs are rendered server-side.
- **Executive Command Center.** One screen shows project health, the consolidated score, agent status, top risks, recurring patterns, forecast, recommendations, executive alerts, report downloads, workflow history, and links to every existing dashboard.
- **Orchestration.** The workflow service, which is not an AI agent, persists `WorkflowRun` documents with six steps, per-step status and duration, errors, an idempotency key, and a final `Completed`, `Partial`, or `Failed` status. A failed intelligence step skips the dependent steps; a failed report step still publishes the intelligence and alerts. Manual runs are rate-limited.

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
| GET/PUT/DELETE | `/sites/:id` | Detail, update (including `requiredPpe`), or cascade delete |

### Monitoring

| Method | Endpoint | Purpose |
| --- | --- | --- |
| POST | `/monitoring/upload` | Rate-limited multipart image upload and full pipeline |
| POST | `/monitoring/upload-video` | Rate-limited multipart video upload and sampled-frame pipeline |
| GET | `/monitoring/images` | Paginated media listing (`siteId`, `mediaType`, `page`, `limit`) |
| GET | `/monitoring/images/:id` | Image detail with hazards and safety assessments or alerts |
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
| POST/GET | `/compliance/incidents` | Create or list incidents (`siteId`, `status`, `severity`) |
| PATCH | `/compliance/incidents/:id` | Update status, description, or reporter; closing stamps the reviewer |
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
| POST | `/reports/generate` | Generate all or selected report types |
| GET | `/reports?siteId=` | Report history (filters: `reportType`, `intelligenceId`, `page`) |
| GET | `/reports/latest?siteId=&reportType=` | Latest report per type, or one type |
| GET | `/reports/:id` | One report with its site and intelligence run |
| GET | `/reports/:id/pdf` | Download the server-rendered project report PDF |

### Dashboard

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/dashboard/overview` | Stat cards |
| GET | `/dashboard/risk-distribution` | Pie chart data |
| GET | `/dashboard/category-distribution?siteId=` | Category bars, global or per site |
| GET | `/dashboard/hazard-trends?days=30` | Daily counts via `$dateToString` |
| GET | `/dashboard/site-summary?siteId=` | Site aggregation |

### AI service

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/health` | Checkpoint state and service health |
| GET | `/model-info` | Loaded models and class metadata |
| POST | `/analyze` | Multipart `image`, form `annotate` |
| POST | `/analyze-video` | Multipart `video`, form `annotate` |
| POST | `/insurance/extract` | PDF text and OCR extraction |

## Testing

```bash
# Backend: agent/scoring, API/document, and M1–M4 integration tests (isolated MongoDB)
cd backend && npm test

# AI service: 22 pytest tests (loads the real checkpoints and PDF/OCR extraction)
cd ai-service && ./.venv/bin/pytest -q

# Frontend: 25 Vitest tests
cd frontend && npm test

# Full scripted end-to-end run against running services (M1 + M2 + M3 + M4)
./e2e_test.sh
```

The integration suites run against isolated databases on the same MongoDB server, derived from `MONGODB_URI` and overridable with `MONGODB_URI_TEST`. The M1–M3 suite uses `construction_risk_test`; the M4 suite uses `construction_risk_m4_test`, so both can run in parallel. Both suites refuse to run unless the database name contains `test`, ensuring the development database is never touched.

**Totals: 95 backend + 22 AI-service + 25 frontend = 142 tests**, plus the scripted E2E suite.

To run every service together:

```bash
./scripts/dev.sh
```

## Database and indexes

The application uses the database named in `MONGODB_URI` (default: `construction_risk_m1` on Atlas). There is no local MongoDB dependency and no seeded demo data. Every site, image, hazard, worker observation, and alert is created through the API.

Indexes that matter for correctness:

- `MonitoringImage {siteId, fileHash}` unique — upload idempotency.
- `SafetyAssessment {imageId, observationIndex}` unique — no duplicate observations on retry.
- `SafetyAlert {dedupeKey}` unique — no duplicate alerts for the same observation or violation.
- `Worker {siteId, code}` unique, partial and non-empty — worker register integrity.
- `ComplianceCheck {assessmentId, requirementKey}` unique — one finding per requirement per run.
- `InsurancePolicy {siteId, validTo, updatedAt}` — multiple policies per site, ordered by expiry.
- `InsuranceDocument {siteId, sha256}` unique — the same PDF cannot be stored twice per site.
- `ExecutiveAlert {dedupeKey}` unique — one alert per stable project condition per site.
- `WorkflowRun {idempotencyKey}` unique — a retried workflow request cannot create a second run.
- `ProjectIntelligence {siteId, generatedAt}` and `ProjectReport {siteId, reportType, generatedAt}` — fast latest and history queries for the executive dashboard and report center.
- Legacy databases: `npm run migrate:insurance-policies` (also run automatically at startup via `syncIndexes()`) removes the old unique `siteId` index from `insurance_policies`.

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

## Scope

### Implemented

- Site management with a configurable PPE policy
- Image and video upload, validation, deduplication, and analysis
- Dual-checkpoint detection for PPE and site-condition hazards
- Rule-based Site Risk and Safety Agents with `S × L` scoring
- Hazard management, status workflow, and reviewer stamps
- Worker register, observation assignment, and repeat-violation escalation
- Evidence-based PPE alerts with occurrence tracking and review
- Daily and weekly safety analytics
- Evidence-based Compliance Agent with 19 requirements
- Explainable Insurance Agent with multi-policy support
- PDF policy extraction with OCR and mandatory human review
- Incident register and assessment history
- Compliance reporting with server-rendered PDFs
- Construction Risk Intelligence Engine: project score, patterns, 7-day early warning, and recommendations
- Reporting Agent: daily, executive, audit-ready, and project-health reports with PDF download
- Executive Command Center and Report Center
- Six-step orchestration workflow with step audit, idempotency, and retries
- Production static frontend serving, deployment health, and monitoring support
- 142 automated tests plus a scripted end-to-end suite

### Out of scope by design

- LLM or LangGraph agents
- Cross-image worker re-identification (tracking is assigned manually)
- Statistical incident prediction (the M4 forecast is an explicit rule-based early warning)
- Automatic premium or claim-amount calculation
- Trip-hazard detection
- Live CCTV, IoT integration, and cloud object storage
- Multi-user authentication, SSO, and multi-tenant authorization
- Mobile applications

## Documentation

| Document | Contents |
| --- | --- |
| [`docs/model.md`](docs/model.md) | Dataset, checkpoint, and metric provenance, including limitations of the available PPE checkpoint |
| [`docs/m2-safety.md`](docs/m2-safety.md) | Safety Agent rules, alerts, and analytics semantics |
| [`docs/m3-flow.md`](docs/m3-flow.md) | Compliance and Insurance Agent flow, rule catalogue, scoring, and API |
| [`docs/m4-flow.md`](docs/m4-flow.md) | Intelligence Engine, four reports, orchestration, and M4 API |
| [`docs/deployment.md`](docs/deployment.md) | Production deployment, reliability, security, and monitoring |
| [`docs/annotation-guide.md`](docs/annotation-guide.md) | Annotation conventions for the environment and electrical checkpoint |
