# M2 — Safety Intelligence

The Safety Agent turns raw YOLO detections into explainable, worker-level PPE assessments and
alerts. It is deterministic and rule-based: every persisted decision can be traced back to a
detection, a confidence value and a rule version.

Rule version: `m2-safety-rules-v2`.

## Flow

```
monitoring image detections
        │
        ▼
Safety Agent (backend/src/agents/safetyAgent.js)
  1. one-to-one PPE → worker association
  2. per-item evidence evaluation
  3. per-site required PPE policy
        │
        ├── SafetyAssessment (one per person box)
        └── SafetyAlert (one per assessment + violation type, upserted)
                │
                ▼
        Safety Analytics (MongoDB aggregations)
```

## PPE knowledge base

Defined in `backend/src/config/safetyRules.js`.

| Item | Positive class | Explicit negative class | Base severity |
| --- | --- | --- | --- |
| Safety Helmet | `helmet` | `no_helmet` | Critical |
| Safety Vest | `vest` | `no_vest` | High |
| Safety Gloves | `gloves` | `no_gloves` | High |
| Safety Boots | `boots` | `no_boots` | High |
| Safety Goggles | `goggles` | `no_goggle` | Medium |

Sites control which of these are enforced through `Site.requiredPpe` (default: all five). A
site that does not require goggles will not generate goggle violations or unverified findings.

## Association

Each PPE detection must be matched to a worker before it can affect compliance.

1. Compute an association score for every `(detection, person)` pair:
   - intersection / detection area (`cover`),
   - intersection over union (`IoU`),
   - whether the detection centre falls inside the person box (with a 12% margin).
   - A pair is a candidate only if the centre is inside **or** `cover >= 0.35`.
   - `score = 0.7 × cover + 0.15 × IoU + 0.15 × centre-inside`.
2. Sort all candidates by score and assign greedily: each detection goes to **at most one**
   worker, each worker may receive multiple detections.
3. The best detection per class is kept for that worker.

This replaces the old "any overlapping box" rule, which credited a single helmet to every
neighbouring worker and made both compliance and violation counts unreliable in crowds.

## Evidence rules

For every required item, using the worker's assigned detections:

| Situation | Result |
| --- | --- |
| `no_*` detection ≥ 0.50 and (no positive, or positive < 0.35, or negative confidence > positive confidence) | **Violation** with the negative detection's confidence |
| Positive detection ≥ 0.35 (and not contradicted by a stronger negative) | **Compliant item** |
| Neither confident positive nor confident negative | **Unverified item** — no violation |

Consequences:

- Absence of a `helmet` detection is *not* a violation. It becomes an unverified item, because
  the model may simply not have seen the head.
- A worker with a 93% `helmet` and an overlapping 81% `no_helmet` is compliant for the helmet.
- Violations always carry non-zero detection confidence, so every alert has evidence.

Assessment semantics:

- `compliant = true` when no violation was observed **and** at least one required item was
  positively verified. Items that were simply not visible are tracked as `unknownItems`; they
  reduce verification coverage but do not turn the worker into a violation.
- `verified = true` when every required item was either positively seen or explicitly violated.
- `severity` is the highest violation severity (`Low` when there is no violation).
- `repeatCount` starts at 1 and is maintained by the worker-history service.

Two observations can therefore both be compliant while only one is fully verified. The
dashboard reports both numbers: `complianceRate` (no violations) and `verifiedCoverage`
(share of observations where every item was visible).

## Worker history and repeat violations

Worker identity is not inferred across images. A supervisor labels an observation with a
registered worker (or a new site-local code) from the Safety page or:

```
PATCH /api/safety/assessments/:id/worker
{ "workerId": "..." }            // or { "workerCode": "W-12", "workerName": "..." }
```

On assignment:

1. `SafetyAssessment.workerId` / `workerCode` are set and linked alerts are updated.
2. All assessments for that worker are replayed chronologically.
3. Each violation stores `baseSeverity`, `severity` and `repeatCount` (occurrences of that
   violation type for the worker).
4. At the **third** occurrence the severity escalates one step (High → Critical, Medium → High,
   Low → Medium) and a dedicated `Repeated … violation` alert is created.
5. `GET /api/safety/workers` exposes observations, violations, repeat violations, last
   observation and an `attention` flag (repeat violation, 3+ non-compliant observations or a
   repeat streak ≥ 3).

## Alerts

- One alert per `(assessment, violation type)`, so two workers missing helmets in the same image
  produce two alerts.
- `dedupeKey = siteId:assessmentId:violationType` with a **unique** index and atomic upsert, so
  concurrent or retried processing cannot duplicate an alert.
- `occurrences` and `lastSeenAt` are refreshed when the same observation is processed again.
- Status workflow: `Open → Acknowledged → Resolved` with reviewer and timestamp stamps.
- Pipeline failures delete derived assessments and alerts before marking the image `Failed`, so
  an orphan can never suppress future alerts.

## Analytics definitions

`GET /api/dashboard/safety-overview`

| Field | Meaning |
| --- | --- |
| `observations` / `totalWorkers` | Number of persisted worker assessments (not unique people) |
| `compliantWorkers` | No explicit violation and at least one required item verified |
| `violationWorkers` | At least one explicit missing-PPE violation |
| `unverifiedWorkers` | No violation, but at least one required item was not visible |
| `verifiedWorkers` | Every required item was positively seen or explicitly violated |
| `complianceRate` | `compliantWorkers / observations × 100` |
| `verifiedCoverage` | `verifiedWorkers / observations × 100` — how much of the image was legible |
| `verifiedComplianceRate` | `fullyVerifiedCompliant / verifiedWorkers × 100` |
| `repeatViolations` | Violations with `repeatCount >= 2` |
| `openAlerts` | Open alerts (not observations) |
| `alertsBySeverity` | Open alert counts per severity |
| `violationBreakdown` | Counts by PPE item |

`GET /api/dashboard/safety-trends`

- `granularity=day` (default, `days` 1–365) or `granularity=week` (`weeks` 1–52).
- Compliance is `null` for periods with no observations. The UI leaves a gap instead of drawing
  a misleading 0% line.
- Weekly grouping uses ISO weeks (`%G-W%V`, UTC).

## Post-upgrade migration

When the rule version or thresholds change, historical assessments computed under older rules
are not comparable. Rebuild them from the stored detections:

```bash
cd backend && npm run safety:recompute
```

The script:

1. preserves manual worker labels by `(imageId, observationIndex)`;
2. re-runs the Safety Agent for every analysed image using the site's PPE policy;
3. replaces assessments and regenerates alerts;
4. recalculates worker repeat streaks and ensures the unique indexes exist.

## Known limitations

- Worker identity is manual; there is no cross-image re-identification.
- Association is 2D geometric; occlusion can still produce unverified items.
- Confidence thresholds are global, not per-class tuned.
- Notification transport is provided by the Module 8 notification service (Email/SMS/Slack/Teams) and documented in [`notifications-flow.md`](notifications-flow.md). Alerts remain visible in the dashboard API/UI; channels without configured transport are recorded as `Skipped`, never as delivered.
