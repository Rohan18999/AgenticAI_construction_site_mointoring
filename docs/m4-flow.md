# Milestone 4 — Reporting Intelligence & Enterprise Deployment

M4 turns the persisted M1–M3 findings into one project-level decision surface. It adds three
pieces and deliberately does not add a sixth perception agent:

1. **Construction Risk Intelligence Engine** (`src/agents/riskIntelligenceAgent.js`) — consolidates
   hazards, worker safety, compliance and insurance into a project score, recurring patterns,
   a 7-day early warning and ranked recommendations.
2. **Reporting Agent** (`src/agents/reportingAgent.js`) — renders four deterministic reports from
   the same intelligence snapshot and evidence.
3. **Orchestration workflow** (`src/services/orchestrator.js`) — a workflow service that
   coordinates the existing agents, persists every step and handles retries/idempotency.

The Executive Command Center and Report Center are the presentation layer for all three.

---

## Invariants

- **No new facts.** The engine only reads records already stored by M1–M3. It never re-detects,
  re-scores a hazard, invents a compliance finding or estimates a probability.
- **Explainable by construction.** Every component, top risk, pattern, forecast driver and
  recommendation carries a stable key, a rationale and (where applicable) evidence references.
- **Missing evidence is not compliance.** A missing component is excluded from the score and the
  result is marked provisional. It is never treated as a zero-risk signal.
- **Deterministic.** The same evidence and `now` produce the same result. There is no LLM call in
  the M4 path.
- **Versioned.** `m4-intelligence-v1`, `m4-reporting-v1` and `m4-orchestration-v1` are stored with
  every result so historical rows remain interpretable after a rules upgrade.

---

## Data flow

```
M1 MonitoringImage / Hazard
M2 SafetyAssessment / SafetyAlert
M3 ComplianceAssessment / ComplianceCheck / InsuranceCase / InsurancePolicy
        │
        ▼
collectIntelligenceEvidence(siteId)
        │  one stable evidence object + latest M3 run
        ▼
runRiskIntelligenceAgent(evidence, { now })
        │
        ├── components  (hazards, safety, compliance, insurance)
        ├── projectRiskScore / projectRiskLevel / dataCompleteness
        ├── topRisks    (grouped, evidence-linked)
        ├── patterns    (7-day vs preceding 7-day trend)
        ├── forecast    (rule-based 7-day early warning)
        └── recommendations (P1/P2/P3)
        │
        ▼
ProjectIntelligence snapshot
        │
        ├── refreshExecutiveAlerts()  → ExecutiveAlert upsert + auto-resolve
        └── runReportingAgent()       → ProjectReport (4 types) → PDF
```

---

## Project risk score

Each component is expressed as a **0–100 risk value, where higher is worse**.

### Hazard component (weight 30)

Open hazards (`Open`, `Acknowledged`, `In Progress`) are grouped by risk band and converted to
points:

| Band | Points per open hazard |
| --- | --- |
| Low | 1 |
| Medium | 2 |
| High | 4 |
| Critical | 8 |

`hazardRisk = min(100, totalPoints × 4)`. Twenty-five points of open-hazard load — for example
three Critical hazards — reaches 100. If monitoring evidence exists but no open hazard is
recorded, the component is `0` (a measured clean state). With no monitoring evidence at all the
component is unavailable.

### Safety component (weight 25)

Built from the M2 PPE observations and unresolved alerts:

```
violationRate = nonCompliantObservations / observations × 100
repeatPenalty = min(20, repeatViolations × 4)
alertPenalty  = min(15, highCriticalOpenAlerts × 3)
safetyRisk    = clamp(violationRate + repeatPenalty + alertPenalty)
```

No observation means the component is unavailable, not compliant.

### Compliance component (weight 25)

When an M3 assessment exists:

```
complianceRisk = assessment.complianceScore == null
  ? 60                                  // assessed but not verifiable
  : clamp(100 - assessment.complianceScore)
```

A 90% compliance score therefore contributes a 10 risk value. A non-verifiable assessment is kept
at a neutral 60 and flagged as a data gap so it cannot look like a perfect result.

### Insurance component (weight 20)

The Insurance Agent's exposure score is already a 0–100 risk value, so it is used directly. No
assessment means the component is unavailable.

### Weighting and completeness

```
availableWeight = sum(weights of components with evidence)
projectRisk     = Σ(componentRisk × weight) / availableWeight
dataCompleteness = round(availableWeight / 100 × 100)
provisional      = dataCompleteness < 75 or projectRisk == null
```

Bands:

| Score | Level |
| --- | --- |
| ≥ 80 | Critical |
| ≥ 60 | High |
| ≥ 35 | Medium |
| < 35 | Low |

The snapshot stores the weights, per-component score/availability/detail, `dataCompleteness`,
`provisional`, and human-readable `dataGaps`. A project with no evidence at all returns
`projectRiskScore: null` and `projectRiskLevel: 'Unknown'` rather than a fabricated zero.

---

## Top risks

Top risks are consolidated groups, not raw rows:

- **Site Risk Agent** — open hazard groups by category + hazard type; severity is the highest in
  the group and the score is `max(S×L) × 4`.
- **Safety Agent** — PPE violations grouped by PPE type; score combines severity rank, repeat
  occurrences and unresolved related alerts.
- **Compliance Agent** — every non-compliant check, scored from its requirement weight.
- **Insurance Agent** — elevated exposure (≥ 60), missing confirmed policy and expired policies.

The eight highest-scoring groups are returned. Every group carries `count`, `source`, `detail`
and an `evidence` array with record IDs and dashboard paths.

---

## Recurring patterns

Hazards, PPE violations and incident types are grouped by stable keys. A group is only a pattern
when it has **at least two occurrences**. For each group:

```
recentCount   = occurrences in the last 7 days
previousCount = occurrences in the preceding 7 days
trend = increasing  when recentCount > previousCount and recentCount ≥ 2
      = decreasing  when recentCount < previousCount
      = stable      otherwise
      = insufficient_data when both windows are empty
```

Patterns are sorted by increasing trend, recent volume, total occurrences and severity. The
latest ten are stored. This is a description of recurrence, not a statistical test.

---

## 7-day early warning

The forecast is intentionally a **rule-based early warning**, not a probability:

```
score = projectRisk × 0.4
      + min(20, openHighCriticalHazards × 4)
      + min(20, increasingPatterns × 8)
      + min(15, repeatPpeViolations × 3)
      + min(10, openComplianceViolations × 2)
      + 10 if insurance exposure ≥ 70
```

Bands: `≥ 60 High`, `≥ 35 Medium`, otherwise `Low`.
Confidence is derived from data completeness: `≥ 75 High`, `≥ 50 Medium`, otherwise `Low`.

The result includes the score, band, confidence, every driver and this disclaimer:

> This is a rule-based early warning, not a guarantee or a statistical probability that an
> incident will occur.

It must not be presented as a prediction of a specific incident, a date or a financial loss.

---

## Recommendations

Recommendations are generated from top risks, increasing patterns, open compliance violations,
forecast band, insurance exposure, policy state and data gaps. Each has:

- `priority` — `P1` (immediate), `P2` (this week), `P3` (housekeeping),
- `title` and `action`,
- `rationale`, `source`, `dueInDays`,
- `relatedRisks` — keys linking back to the top-risk list.

Duplicates are collapsed by title, then sorted by priority and due window and capped at ten. If
no risk is found, the engine still returns a "maintain current controls" action rather than an
empty screen.

---

## Executive alerts

`ExecutiveAlert` is a project-level alert, separate from M2 PPE alerts. Conditions are derived
from the intelligence snapshot with stable dedupe keys:

`project-risk`, `data-quality`, `top-risk:<key>`, `pattern:<key>`, `forecast:7-day`,
`compliance:open-violations`, `insurance:exposure`, `insurance:policy`.

The dedupe key stored in MongoDB is `<siteId>:<condition>`, so re-running the engine **updates**
the same alert and increments `occurrences` instead of creating duplicates. Alerts are
auto-resolved when their condition disappears, and reopen if it returns. A reviewer can move an
alert through `Open → Acknowledged → Resolved`; the reviewer and timestamp are stored.

---

## The four reports

| Type | Audience | What it contains |
| --- | --- | --- |
| `daily` | Site supervisor | Last 24 hours: new hazards, observations, violations, incidents, outstanding actions |
| `executive` | Management | Project score, component position, top risks, forecast, prioritised actions |
| `audit` | Auditor / insurer | Evidence register, hazard register, PPE findings, compliance findings, policy status, limitations |
| `health` | Project leadership | Component health, patterns, forecast, agent performance, data quality |
| `incident` | Supervisor / insurer / investigator | On-demand per-incident report: the recorded incident, its site/zone context, linked evidence, and corrective actions; it restates records and does not assert a cause |

The four standard types are generated by default. The per-incident type (`incident`) is
`onDemand`: it is only generated when explicitly requested with
`reportTypes: ["incident"]`, which produces one report for each of the most recent recorded
incidents (up to five). Asking for it alongside `reportTypes: ["daily"]` generates both sets.

Every report is persisted as a `ProjectReport` with:

- the `intelligenceId` it was generated from,
- `periodFrom` / `periodTo`, `summary`, `sections` and `metrics`,
- `reportVersion` and `generatedBy`.

Sections are either narrative (`body`), bullet lists (`bullets`) or structured `items` with
`label`, `value`, `detail`, `status`, `severity`, `refId` and `path`. This is what makes the
audit report traceable: each item points at the M1–M3 record it came from.

PDFs are rendered server-side with PDFKit (`src/services/projectReportPdf.js`). The renderer
uses the same stored report and intelligence snapshot, so the download is deterministic and does
not require a browser. A missing report returns `404`; a non-PDF or unknown ID is rejected by
validation.

---

## Orchestration

`POST /api/executive/orchestrate` runs one workflow per request:

| Step | Work |
| --- | --- |
| `collect` | Collect M1–M3 evidence and summarise it |
| `compliance` | Run the M3 Compliance + Insurance Agents |
| `intelligence` | Run the Intelligence Engine and refresh executive alerts |
| `alerts` | Record the alert upsert/auto-resolve counts |
| `reports` | Generate the four project reports |
| `mitigation` | Sync ranked recommendations into mitigation tasks (Module 8) |
| `publish` | Mark the result available on the executive dashboard |

Each step persists `status`, `startedAt`, `finishedAt`, `durationMs`, `detail` and `error`.

### Failure handling

- A failed `collect` or `compliance` step is recorded; the workflow continues where safe.
- A failed `intelligence` step skips the dependent `alerts`, `reports` and `publish` steps and
  the run ends `Failed`.
- A failed `reports` step still leaves the intelligence snapshot and alerts published; the run
  ends `Partial`.
- The `mitigation` step synchronises the mitigation register from the new intelligence run. A
  failure there is recorded on that step and does not discard the reports. See
  [`notifications-flow.md`](notifications-flow.md) for task lifecycle, ownership, and closure rules.
- Every run stores the failed-step errors and a human summary.

### Idempotency

`WorkflowRun.idempotencyKey` is unique. A repeated request with the same key returns the existing
run with `duplicated: true` (HTTP 200) instead of re-running.

- Manual requests may send `Idempotency-Key` (header or body). A double-clicked manual run is
  also guarded by a 60-second running-workflow check.
- Automatic monitoring runs use the `monitoring:<imageId>` key (scoped to the site), so a
  duplicate upload reuses the workflow created for the original analysis.
- `POST /api/executive/workflows/:id/retry` starts a fresh run with a new key.

Manual orchestration is limited by `WORKFLOW_RATE_MAX` per `WORKFLOW_RATE_WINDOW_MS`
(default 6 per minute). Uploads remain limited by the existing upload limiter.

### Automatic trigger

After a successful new monitoring analysis, the upload route schedules the workflow with
`setImmediate`, so the upload response is not blocked. It is controlled by
`M4_AUTO_ORCHESTRATE` (default on, forced off in `NODE_ENV=test`):

```bash
M4_AUTO_ORCHESTRATE=false   # disable automatic orchestration
M4_AUTO_ORCHESTRATE_INTERVAL_MIN=0   # optional scheduled cycle in minutes (0 = off)
```

A failure in the scheduled workflow is logged and never affects the upload. When
`M4_AUTO_ORCHESTRATE_INTERVAL_MIN` is positive, the scheduler runs the workflow for each active
site on that interval while the backend process is alive (disabled in `NODE_ENV=test`).

---

## Persistence

| Collection | Purpose | Important index |
| --- | --- | --- |
| `project_intelligence` | One immutable snapshot per engine run | `{siteId, generatedAt}` |
| `project_reports` | Generated reports linked to an intelligence run | `{siteId, reportType, generatedAt}` |
| `executive_alerts` | Project-level alert state | `{dedupeKey}` unique |
| `workflow_runs` | Orchestration audit trail | `{idempotencyKey}` unique |

All four cascade-delete with the site. `server.js` syncs the new unique indexes at startup so a
legacy development database cannot keep duplicate keys.

---

## API

| Method | Endpoint | Purpose |
| --- | --- | --- |
| POST | `/api/executive/orchestrate` | Full M4 workflow |
| GET | `/api/executive/overview?siteId=` | Consolidated dashboard payload |
| GET | `/api/executive/trends?siteId=&days=` | Risk/compliance/insurance/hazard series |
| GET | `/api/executive/workflows?siteId=` | Workflow history |
| GET | `/api/executive/workflows/:id` | Workflow detail |
| POST | `/api/executive/workflows/:id/retry` | New run for the same site |
| GET | `/api/executive/alerts?siteId=` | Alert list with filters |
| PATCH | `/api/executive/alerts/:id/status` | Update alert state |
| GET | `/api/executive/deployment` | Health, versions and counts |
| POST | `/api/intelligence/assess` | Run the engine only |
| GET | `/api/intelligence/overview?siteId=` | Latest run, history and open alerts |
| GET | `/api/intelligence/history?siteId=` | Snapshot history |
| GET | `/api/intelligence/:id` | One snapshot |
| POST | `/api/reports/generate` | Generate the four standard reports or selected report types (e.g. on-demand `incident`) |
| GET | `/api/reports?siteId=` | Report history |
| GET | `/api/reports/latest?siteId=` | Latest report per type |
| GET | `/api/reports/:id` | Report detail + site + intelligence |
| GET | `/api/reports/:id/pdf` | Download the PDF |

All site-scoped endpoints validate `siteId` as an ObjectId and return `400` for malformed IDs and
`404` for a missing site. Unknown report types are rejected with `400`.

---

## Tests

- `tests/riskIntelligenceAgent.test.js` — scoring, re-normalisation/completeness, patterns,
  forecast disclaimer, recommendations and evidence-linked top risks.
- `tests/reportingAgent.test.js` — all four types, executive content, audit references, daily
  24-hour window and the refusal to report without an intelligence run.
- `tests/m4.integration.test.js` — full workflow, idempotency, overview payload, PDF bytes,
  alert review, deployment health, validation and cascade delete. It uses the isolated
  `construction_risk_m4_test` database.
- `frontend/src/pages/tests/m4.test.jsx` — Executive Command Center rendering, workflow trigger,
  alert acknowledgement, empty state, Report Center generation/detail/deep link.
- `e2e_test.sh` — scripted M1 → M2 → M3 → M4 flow including report PDF download and cascade
  deletion.

---

## Limitations

- The forecast is a rule-based warning, not a statistical model, trained predictor or guarantee.
- Project risk is a management index, not an insurance actuarial rating or a regulatory verdict.
- Reports summarise the available evidence. Missing evidence reduces completeness and is called
  out; it is never filled in with invented data.
- The engine cannot see conditions that were never uploaded, recorded or detected.
- Authentication/SSO and multi-tenant access control remain outside this milestone.
