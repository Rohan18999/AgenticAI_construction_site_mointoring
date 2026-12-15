# Milestone 2 — Safety Intelligence: end-to-end flow and changes

This document describes how Milestone 2 actually works in the current codebase and, separately,
what was wrong in the first (Copilot-generated) implementation and what replaced it. It is written
to be shared as-is.

Rule version: `m2-safety-rules-v2`.

---

## 1. Scope

Milestone 2 adds worker-level PPE intelligence on top of the Milestone 1 hazard pipeline:

- per-worker PPE assessment from a single image,
- per-site required-PPE policy,
- worker register and manual observation labelling,
- repeat-violation detection with severity escalation,
- safety alerts with dedupe and an acknowledge/resolve workflow,
- safety analytics (compliance, violations, repeats, unverified items, daily/weekly trends).

Architecture is unchanged:

```
React (Vite :5173)
      │ REST + multipart
      ▼
Node / Express (:4100)        validation, business rules, ALL MongoDB writes
      │ multipart (axios)
      ▼
Python FastAPI (:8000)        stateless YOLOv8 inference, no DB
      │
      ▼
MongoDB (Atlas)               sites, images, hazards, assessments, alerts, workers
```

Python only reports detections. Every judgement (is this a violation? whose PPE is it? is it a
repeat?) is made in Node and is explainable.

---

## 2. Runtime flow

### Step 1 — Site and PPE policy

`POST /api/sites` creates a site. `Site.requiredPpe` defaults to
`['helmet','vest','gloves','boots','goggles']`. The value is sanitised by
`normaliseRequiredPpe()` in `backend/src/config/safetyRules.js`; unknown values are dropped and an
empty/invalid list falls back to the default. A site can therefore enforce a subset (e.g. no
goggles), and the Safety Agent will not evaluate or report the excluded items.

### Step 2 — Upload and validation

`POST /api/monitoring/upload` (field `image`, plus `siteId`).

1. Rate limited (20/min), held in memory by multer.
2. `validateFile()` checks MIME type, 10 MB limit and magic bytes.
3. `sha256(buffer)` + unique index `MonitoringImage {siteId, fileHash}` make uploads idempotent.
   A duplicate returns `duplicated: true` plus the existing analysis; nothing is re-run.

### Step 3 — Perception

The buffer is sent to FastAPI `POST /analyze`. FastAPI decodes with OpenCV and runs
`model.predict(conf=0.35, iou=0.45)` on the YOLOv8s checkpoint (`ppe_v1.pt`, 19 classes).
Response: detections with `className`, `confidence`, `boundingBox {x1,y1,x2,y2}`, plus image
dimensions.

### Step 4 — Site Risk Agent (M1, unchanged)

`backend/src/agents/siteRiskAgent.js` + `engine/riskScoring.js` map `no_*` and site-condition
classes through `riskRules.js`, run the forklift/worker proximity rule, and score each hazard as
`Severity × Likelihood` (1–25 → Low/Medium/High/Critical).

### Step 5 — Safety Agent (M2 core)

`backend/src/agents/safetyAgent.js`, pure function `run(detections, context)`.

**5a. Collect workers.** Every `person` detection becomes one observation
(`observationIndex` = position among person detections). PPE detections are everything else.

**5b. One-to-one PPE → worker association.** For each `(PPE detection, person)` pair:

```
cover   = intersection area / detection area
IoU     = intersection / union
inside  = detection centre inside person box, with a 12% box-size margin

candidate only if  inside OR cover >= 0.35
score = 0.7*cover + 0.15*IoU + 0.15*(inside ? 1 : 0)
```

All candidate pairs are sorted by score descending and assigned greedily: each detection is
credited to **at most one** worker; a worker may receive several detections. For each class the
highest-confidence detection assigned to that worker is kept.

This is the key correctness property: in a crowd, one helmet box can no longer be credited to
three overlapping worker boxes.

**5c. Evidence evaluation per required item.**

| Situation | Result |
|---|---|
| `no_*` >= 0.50 and (no positive, or positive < 0.35, or negative confidence > positive) | **violation**, carries the negative detection's confidence |
| positive >= 0.35 and not contradicted by a stronger negative | **compliant item** |
| neither | **unverified item** (`unknownItems`) |

Consequences:

- Absence of a `helmet` detection is **not** a violation. The model may simply not have seen the
  head. It becomes an unverified item.
- Every persisted violation has non-zero detection confidence, so every alert has evidence.
- If both `helmet` (0.93) and `no_helmet` (0.81) match, the stronger detection wins.

**5d. Assessment fields.**

```
compliant = violations.length === 0 && (compliantItems + missingItems) > 0
verified  = unknownItems.length === 0
severity  = highest violation severity, else 'Low'
repeatCount = 1 at creation (maintained later by worker history)
```

So `compliant` currently means *"no evidence of a missing-PPE violation, and at least one required
item was actually seen"*. It does **not** mean all PPE was positively verified; that is reported
separately as `verified` / `verifiedCoverage`. This is a deliberate trade-off and an open decision
(see §9).

### Step 6 — Persistence and alerts

`backend/src/services/monitoring.js`:

1. `SafetyAssessment.insertMany(...)` with unique index `{imageId, observationIndex}` — retries
   cannot duplicate observations.
2. `persistSafetyAlerts()` upserts one alert per `(assessment, violation type)`:
   - `dedupeKey = siteId:assessmentId:violationType`, **unique index**
   - `bulkWrite` upsert with `$setOnInsert` for first sighting and
     `$inc: { occurrences: 1 }`, `$set: { lastSeenAt }` on repeats
   - race-safe: concurrent or retried processing cannot create duplicates
3. If any step fails, derived hazards, assessments and alerts are deleted before the image is
   marked `Failed`, so orphans can never block future writes.

Alerts are per observation, not per site. Two workers missing helmets in one image produce two
alerts. The old site-wide collapse is gone.

### Step 7 — Worker identity and repeat violations

Worker identity is **not** inferred across images; a supervisor labels an observation:

```
PATCH /api/safety/assessments/:id/worker
{ "workerId": "..." }                       // existing worker
{ "workerCode": "W-12", "workerName": "..." } // auto-creates a site-local worker
```

`backend/src/services/safetyWorkers.js`:

1. validates that the worker and assessment belong to the same site,
2. sets `workerId` / `workerCode` and updates linked alerts,
3. replays **all** of that worker's assessments chronologically,
4. for each violation type stores `baseSeverity`, `severity`, `repeatCount`,
5. at the **3rd occurrence** escalates severity one step (High→Critical, Medium→High, Low→Medium)
   and creates a dedicated `repeat_missing_*` alert,
6. recomputes the previous worker too when an observation is reassigned.

`GET /api/safety/workers` returns per worker: observations, violations, repeat violations,
max repeat, last observation, and an `attention` flag (any repeat, 3+ non-compliant observations,
or a repeat streak >= 3).

### Step 8 — Analytics

`backend/src/routes/dashboard.js` aggregations over `SafetyAssessment` / `SafetyAlert`:

- `GET /api/dashboard/safety-overview`: observations, compliant, violation workers, unverified,
  verified, fully-verified-compliant, compliance rate, verified coverage, repeat violations,
  open alerts by severity, violation breakdown by PPE item, tracked workers.
- `GET /api/dashboard/safety-trends?granularity=day|week`: compliance series. Periods with no
  observations return `complianceRate: null` instead of a misleading 0%, so the chart leaves a
  gap.

### Step 9 — UI

- `frontend/src/pages/Safety.jsx`: compliance/violations/repeat/unverified/open-alert cards,
  daily vs weekly trend toggle, missing-PPE breakdown, worker register, observation list with
  worker assignment, alert queue with acknowledge/resolve and severity filter.
- `frontend/src/pages/Dashboard.jsx`: PPE compliance and open-safety-alert cards plus a recent
  open alerts panel.
- `frontend/src/pages/Monitoring.jsx`: per-upload safety table now shows unverified items and a
  "Compliant (partial)" state.
- `frontend/src/services/api.js`: `assignAssessmentWorker`, `getSafetyOverview`,
  `getSafetyTrends({days,weeks,granularity,siteId})`, `getSafetyAlerts`, `getWorkers`,
  `createWorker`, `updateSafetyAlertStatus`.

---

## 3. API surface (M2)

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/safety/workers` | Create a worker (validates site, requires code or name) |
| GET | `/api/safety/workers?siteId=` | Workers with computed safety history |
| GET | `/api/safety/assessments` | Filters: `siteId`, `imageId`, `workerId`, `workerCode`, `compliant`, `verified`, `severity`, `repeated`, `page`, `limit` |
| PATCH | `/api/safety/assessments/:id/worker` | Assign/reassign worker, recompute history and repeats |
| GET | `/api/safety/alerts` | Filters: `siteId`, `workerId`, `status`, `severity`, `violationType`, `repeated`, `page`, `limit` |
| PATCH | `/api/safety/alerts/:id/status` | `Open` / `Acknowledged` / `Resolved` + reviewer and timestamps |
| GET | `/api/dashboard/safety-overview` | Compliance and alert aggregates |
| GET | `/api/dashboard/safety-trends` | Daily (`days`) or weekly (`granularity=week&weeks=`) series |

---

## 4. Data model

**SafetyAssessment** (one per person box per image)

```
siteId, imageId, workerId, workerCode, observationIndex, boundingBox,
compliant, verified, rulesVersion, requiredPpe,
compliantItems[], missingItems[], unknownItems[],
violations[{ ppeType, type, severity, baseSeverity, confidence, repeatCount, description }],
severity, repeatCount, timestamps

unique (imageId, observationIndex)
```

**SafetyAlert**

```
siteId, imageId, assessmentId, workerId, workerCode,
violationType, ppeType, severity, title, message,
status (Open|Acknowledged|Resolved),
dedupeKey (unique), occurrences, firstSeenAt, lastSeenAt,
acknowledgedBy/At, resolvedBy/At, timestamps
```

**Worker**: `siteId, code, name, status`; unique `(siteId, code)` partial index where `code > ''`.

**Site**: adds `requiredPpe[]`.

---

## 5. PPE policy and thresholds

From `backend/src/config/safetyRules.js`:

| Item | Positive class | Negative class | Base severity |
|---|---|---|---|
| Safety Helmet | `helmet` | `no_helmet` | Critical |
| Safety Vest | `vest` | `no_vest` | High |
| Safety Gloves | `gloves` | `no_gloves` | High |
| Safety Boots | `boots` | `no_boots` | High |
| Safety Goggles | `goggles` | `no_goggle` | Medium |

Thresholds: violation `no_*` >= **0.50**; positive PPE >= **0.35**. Severity escalation happens at
the 3rd occurrence of the same violation type for the same worker.

---

## 6. What Copilot originally built, and what changed

The first M2 implementation ran end-to-end but produced results that did not survive inspection.
Each row below was verified against the real samples and the database, not inferred from style.

| # | Area | Copilot version (before) | Observed problem | Replacement |
|---|---|---|---|---|
| 1 | PPE → worker association | Any PPE box overlapping a person box was credited to that person | One helmet in a crowd was credited to 3–4 workers; compliance and violations were wrong | Scored one-to-one greedy assignment (`cover`/IoU/centre), each detection credited once |
| 2 | Violation rule | Missing positive detection ⇒ violation, with `confidence: 0` | Fabricated violations for PPE the model simply did not see; 37 violations on `ppe_violations.jpg` | Violation requires explicit `no_*` >= 0.50 with real confidence; absence becomes `unknownItems` |
| 3 | Positive/negative conflict | Both could be counted | `helmet` + `no_helmet` on the same worker produced contradictory results | Higher-confidence detection wins |
| 4 | Compliance semantics | Binary "all items present" | Every observation looked non-compliant; dashboard read 0% | `compliant` = no violation and at least one verified item; `verified`/`verifiedCoverage` reported separately |
| 5 | Site policy | All five items always enforced | Sites could not opt out of rarely visible items (goggles) | `Site.requiredPpe` + `normaliseRequiredPpe()` |
| 6 | Alert identity | Keyed by site + violation type, overwriting | Different workers collapsed into a handful of alerts; evidence lost | One alert per `(assessment, violationType)` with unique `dedupeKey`; atomic upsert + `occurrences` |
| 7 | Worker tracking | Model fields existed, no code wrote them; no assignment endpoint | Worker history, repeats and per-worker analytics were dead code | Worker register, assignment endpoint, chronological replay, computed history |
| 8 | Repeat violations | Not implemented | No escalation, no repeat alerts, no attention flag | Streak per violation type; 3rd occurrence escalates severity and raises `repeat_*` alert |
| 9 | Trends | Empty days plotted as 0% | Compliance chart showed fake drops to zero on days with no uploads | `complianceRate: null` for empty periods; added weekly granularity |
| 10 | Indexes / migrations | No unique assessment index; duplicate alert keys already in DB | Retries could duplicate observations; unique alert index failed to build on existing data | Unique `(imageId, observationIndex)` and `dedupeKey`; `npm run safety:recompute` rebuilds data and syncs indexes |
| 11 | Worker partial index | `partialFilterExpression: { code: { $ne: '' } }` | MongoDB/Atlas rejects `$ne` in partial indexes; startup index build failed | `{ code: { $gt: '' } }` |
| 12 | Failure cleanup | Derived records could survive a failed pipeline | Orphan assessments/alerts could suppress future alerts | Delete derived records and files before marking the image Failed |
| 13 | AI service | Two inference code paths / stale M1-only comments | Duplicated logic and misleading docs | Single `run_inference(..., annotate_image=)` path; comments updated |
| 14 | Docs / tests | README still said Milestone 1; tests encoded old rules | Claims and tests did not match behaviour | README rewritten for M1–M2; `docs/m2-safety.md`; tests updated and extended |

Concrete before/after on the real `ppe_violations.jpg` sample:

```
before: 37 violations, 0% compliance, no unverified concept
after:  17 evidence-backed violations, 21 items correctly marked unverified,
        only explicit no_* detections raise alerts
```

---

## 7. Data migration after a rule change

Historical assessments are not comparable across rule versions. Rebuild them from the stored
detections:

```bash
cd backend && npm run safety:recompute
```

`backend/scripts/recompute-safety.js`:

1. preserves manual worker labels by `(imageId, observationIndex)`,
2. re-runs the Safety Agent for every analysed image using that site's PPE policy,
3. replaces assessments and regenerates alerts,
4. recalculates worker repeat streaks,
5. syncs unique indexes (this also clears the legacy duplicate alert keys).

---

## 8. Verification

| Suite | Result (current repository) |
|---|---|
| Backend suite (agent/scoring, API/document, M1–M4 integration; 9 files) | 95 passed |
| Frontend Vitest (Dashboard, Safety, Compliance/Insurance, M4, Module 8; 4 files) | 30 passed |
| AI service pytest | 22 passed |
| `./e2e_test.sh` (full scripted run through M1–M4 and Module 8) | passed |
| `frontend` production build | passed |

Integration coverage includes: worker creation validation, cross-site assignment rejection,
repeat escalation at the 3rd occurrence, alert dedupe/status transitions, analytics math,
assessment filters, and cascade deletion of safety data. The Module 2 specifics were verified
when this milestone was delivered; totals above reflect the complete repository after M3, M4, and
Module 8 were added.

---

## 9. Open decisions / honest limitations

- **Compliance definition is a product decision.** Current: no violation + at least one item
  verified. Strict (all items verified) gives 0% on real images because goggles are rarely
  detected. Alternatives: require minimum coverage (e.g. 3 of 5 items), or item-level compliance.
- **No cross-image re-identification.** Worker identity is manual assignment; a worker observed in
  five images counts as five observations and must be labelled each time.
- **Association is 2D geometric.** Occlusion still produces unverified items.
- **Global thresholds**, not per-class tuned.
- **Notification transport is Module 8.** Alerts exist in MongoDB and the dashboard; the Module 8 notification service adds Email/SMS/Slack/Teams delivery, skipped-channel audit rows, and escalation. See [`notifications-flow.md`](notifications-flow.md).
- **No live CCTV streaming.** Video uploads are supported (`/monitoring/upload-video`), and one CCTV/NVR still frame can be ingested per request through `/monitoring/snapshot`; continuous RTSP/ONVIF streaming is out of scope.

---

## 10. File map

```
backend/src/agents/safetyAgent.js          association + evidence rules
backend/src/config/safetyRules.js          PPE policy, thresholds, severity helpers
backend/src/services/monitoring.js         upload pipeline, alert upserts, failure cleanup
backend/src/services/safetyWorkers.js      worker resolution, assignment, repeat history
backend/src/routes/safety.js               workers / assessments / alerts API
backend/src/routes/dashboard.js            safety overview + day/week trends
backend/src/models/SafetyAssessment.js     observation schema + unique index
backend/src/models/SafetyAlert.js          alert schema + unique dedupeKey
backend/src/models/Worker.js               worker register
backend/scripts/recompute-safety.js        rule-version migration
backend/tests/safetyAgent.test.js          rule unit tests
backend/tests/integration.test.js          API-level safety tests
frontend/src/pages/Safety.jsx              safety dashboard
frontend/src/pages/Dashboard.jsx           safety stat cards + recent alerts
frontend/src/pages/Monitoring.jsx          per-upload safety table
frontend/src/services/api.js               safety API client
docs/m2-safety.md                          detailed rule semantics
e2e_test.sh                                scripted end-to-end check
```
