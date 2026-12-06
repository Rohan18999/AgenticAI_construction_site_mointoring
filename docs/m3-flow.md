# Milestone 3 — Compliance & Insurance Intelligence

This document describes the implemented M3 flow: what the two agents consume, how they decide,
what they persist, how the dashboard presents it and what the system deliberately does **not**
claim.

The implementation is deterministic and rule-based (no LLM, no orchestration). It reuses M1
hazards and M2 safety records instead of re-detecting anything.

---

## 1. End-to-end flow

```
M1 Site Risk Agent ── hazards ─┐
M2 Safety Agent ── assessments + alerts ─┤
Incident register ── incidents ───────────┼──► Compliance Agent ──► compliance_checks
Insurance policy record ── policy ────────┘          │
                                                     ▼
                                            Insurance Agent ──► insurance_cases
                                                     │
                                                     ▼
                              Compliance & Insurance dashboard + PDF report
```

1. A user opens **Compliance & insurance** and selects a site.
2. **Run assessment** calls `POST /api/compliance/assess`.
3. The backend collects the site's evidence (section 2), evaluates all 19 requirements, stores
   the run and every finding, then gives the findings to the Insurance Agent.
4. The dashboard reads `GET /api/compliance/overview` for KPIs, category results, checks and the
   insurance case. History is read from `GET /api/compliance/history`.
5. **Download report** calls `GET /api/compliance/report` and receives a PDF document.

Re-running creates a new history record. Nothing in M1 or M2 is modified.

---

## 2. Evidence collection and validation

`backend/src/services/compliance.js` loads, for one site:

| Source | Query | Notes |
| --- | --- | --- |
| Hazards (M1) | all open hazards + hazards detected in the last 180 days | `Dismissed` excluded; detections below **0.35** confidence excluded |
| Safety assessments (M2) | last 180 days, max 1,000 | positive PPE evidence and missing-PPE observations |
| Safety alerts (M2) | unresolved alerts + alerts seen in the last 180 days | `Resolved` alerts are not violations |
| Incidents (M3) | last 180 days | entered by a person, never inferred |
| Insurance policies (M3) | site's confirmed policies; up to 100 loaded per assessment | optional; values are user-supplied or reviewer-confirmed |
| Monitoring media | most recent `Analyzed` image/video | freshness is 30 days |

Every evidence item keeps its source ID and a dashboard path, so a reviewer can open the original
hazard, alert, observation, incident or policy.

An open hazard is never ignored just because it is old. A resolved hazard inside the window is
positive evidence that corrective action happened.

---

## 3. Compliance Agent

Implementation: `backend/src/agents/complianceAgent.js`; rule catalogue:
`backend/src/config/complianceRules.js`.

### 3.1 Statuses

| Status | Meaning |
| --- | --- |
| `Compliant` | Evidence shows the requirement is met, or no matching open hazard exists in fresh monitoring evidence (labelled `evidenceBasis: monitoring`). |
| `Non-compliant` | At least one unresolved record contradicts the requirement. |
| `Pending` | The requirement applies but the evidence cannot decide it. |
| `Not applicable` | The requirement cannot apply to the site's recorded activity (e.g. incident documentation with no incidents). |

A detection-based `Compliant` result is explicitly a **monitoring indicator**, not proof of a
statutory inspection. The report says so.

### 3.2 Rule catalogue (19 requirements)

| Key | Category | Weight | Evidence used |
| --- | --- | --- | --- |
| `head_protection` | safety | 3 | helmet observations / missing-helmet alerts |
| `high_visibility` | safety | 2 | vest observations / missing-vest alerts |
| `eye_protection` | safety | 2 | goggles observations / missing-goggle alerts |
| `hand_protection` | safety | 2 | gloves observations / missing-glove alerts |
| `foot_protection` | safety | 2 | boots observations / missing-boot alerts |
| `electrical_safety` | safety | 3 | `exposed_wires`, `exposed_panel_wiring` hazards |
| `housekeeping` | safety | 2 | `debris`, `segregated_material`, `tangled_cables` hazards |
| `fall_and_impalement` | safety | 3 | `incomplete_finishes`, `exposed_rebar` hazards |
| `incident_reporting` | safety | 3 | incident statuses; `Not applicable` when none |
| `monitoring_inspection` | safety | 2 | latest analysed media age (30-day window) |
| `panel_enclosure` | building | 3 | `exposed_panel_wiring` hazards |
| `structural_integrity` | building | 2 | `rusted_steel`, `incomplete_finishes` hazards |
| `site_egress` | building | 2 | `debris`, `segregated_material` hazards |
| `water_management` | environmental | 2 | `water_ponding`, `damped_surface` hazards |
| `waste_management` | environmental | 2 | `debris` hazards |
| `environmental_incident_response` | environmental | 2 | incidents matching spill/chemical/environment/waste/water/fuel/dust keywords; `Not applicable` when none |
| `insurance_coverage` | insurance | 3 | policy record and validity dates |
| `incident_documentation` | insurance | 2 | incident description + reporter completeness; `Not applicable` when none |
| `corrective_action_tracking` | insurance | 3 | open High/Critical hazards + unresolved PPE alerts |

A policy record without an expiry date is `Pending`: the record exists, but its currency cannot be
verified. An expired policy is `Non-compliant`; a policy that starts in the future is `Pending`.

Each rule returns a `finding`, optional `violation`, `recommendation`, `evidenceBasis` and up to
eight evidence records.

### 3.3 Scoring

```
complianceScore = Σ weight(Compliant) / Σ weight(Compliant + Non-compliant) × 100
auditReadiness  = Σ weight(Compliant + Non-compliant) / Σ weight(applicable) × 100
```

- `Pending` is **excluded from the compliance score** but reduces audit readiness.
- `Not applicable` is excluded from both.
- If nothing could be verified, the score is `null` and the UI shows `—`, not a fabricated 0%.
- Category scores use the same formula within each category.
- `openViolations` counts non-compliant findings whose corrective-action status is `Open`.

### 3.4 Resolution and history

- Resolving a check stores `violationStatus: Resolved`, reviewer, timestamp and optional note.
- Each finding gets a fingerprint of `requirementKey + sorted evidence IDs`.
- On re-assessment, a resolution is carried forward only when the fingerprint is unchanged. New
  evidence changes the fingerprint and reopens the finding.
- Old runs remain available through the history endpoint; resolving a check updates the open
  violation count for its run.

---

## 4. Insurance Agent

Implementation: `backend/src/agents/insuranceAgent.js`.

### 4.1 Factors and weights

| Factor | Weight | Inputs |
| --- | --- | --- |
| Site hazard exposure | 30% | open hazards; points Low 1 / Medium 2 / High 4 / Critical 7; score capped at 100 |
| Incident severity and frequency | 30% | incidents in the window; points Low 3 / Medium 6 / High 12 / Critical 20; ×1.5 when within 90 days |
| PPE compliance | 15% | non-compliant worker observations + repeat violations |
| Compliance findings | 15% | non-compliant and pending compliance weights (pending counted at 50%) |
| Policy status | 10% | current 0, validity not stated 15, not yet active 25, not on file 35, expired 60 |

`riskScore` is the weighted sum (0–100, higher = more exposure). Bands: **High ≥ 70**,
**Medium 40–69**, **Low < 40**.

`claimRisk` uses incident factor × 60% + compliance factor × 40%, with the same bands.
`severity` is the highest severity among open hazards and recorded incidents.

### 4.2 What it produces

- exposure score and classification;
- claim-risk classification and its arithmetic basis;
- incident summary (count, open, recent, by severity, highest);
- compliance summary (score, audit readiness, open violations, pending);
- coverage status, every confirmed policy and counts for active / upcoming / expired /
  incomplete / unreviewed records;
- per-factor score and explanation;
- prioritised recommendations;
- claim documentation links to source records;
- evidence gaps and the methodology statement.

### 4.3 Hard boundaries

The agent does **not** estimate:

- premiums or pricing;
- claim amounts or financial losses;
- coverage limits (the field is shown only when a user enters the real policy figure);
- legal liability or underwriting decisions.

A missing policy is recorded as an evidence gap, not as proof that the site is uninsured.
An unreviewed extraction is never counted as verified cover; it is reported as a data gap and a
recommendation until a reviewer confirms or discards it.

---

## 5. Persistence

| Collection | Purpose | Key fields |
| --- | --- | --- |
| `safety_incidents` | incident register | `siteId`, `incidentType`, `severity`, `occurredAt`, `status`, `reportedBy`, `description` |
| `compliance_assessments` | one row per run | `siteId`, `complianceScore`, `auditReadiness`, `openViolations`, counts, weights, `dataGaps`, `assessedAt`, `insuranceCaseId` |
| `compliance_checks` | one row per requirement per run | `assessmentId`, `requirementKey`, `category`, `status`, `evidence[]`, `finding`, `violation`, `recommendation`, `violationStatus`, `violationFingerprint` |
| `insurance_cases` | one row per run | `assessmentId`, `riskScore`, `riskLevel`, `claimRisk`, `severity`, `factors[]`, `recommendations[]`, `documentation[]`, `coverage`, `dataGaps` |
| `insurance_policies` | confirmed policies for a site | `siteId`, `insurer`, `policyName`, `policyNumber`, `policyType`, `coverageLimit`, `currency`, `validFrom`, `validTo`, `insuredParty`, `projectDetails`, `coverageConditions`, `exclusions`, `otherInfo`, `verificationStatus`, `sourceDocumentId`, `sourcePages`, `notes` |
| `insurance_documents` | uploaded PDFs and unreviewed extraction results | `siteId`, `originalName`, `storedPath`, `sha256`, `status`, `pageCount`, `usedOcr`, `extractionMethod`, `policies[]`, `confirmedPolicyIds[]`, `error` |

Indexes that matter:

- `ComplianceCheck {assessmentId, requirementKey}` unique — one finding per requirement per run.
- `InsurancePolicy {siteId, validTo, updatedAt}` — site policy listing and expiry ordering.
- `InsuranceDocument {siteId, sha256}` unique — prevents the same PDF being stored twice for a site.
- `ComplianceAssessment {siteId, assessedAt}` and `InsuranceCase {siteId, assessedAt}` for history.

Deleting a site cascades to incidents, assessments, checks, insurance cases, policies and uploaded
documents (including their stored PDF files).
For an existing database, run `cd backend && npm run migrate:insurance-policies` once to remove
the legacy unique `siteId` policy index; the server also calls `InsurancePolicy.syncIndexes()` at
startup so the old index is dropped automatically.

### 5.1 Multiple-policy evaluation

A site can store multiple confirmed policy records. Every assessment evaluates all confirmed
policies, snapshots each one in `insurance.coverage.policies`, and stores the policy the agent
treated as primary in `policyId`. Primary selection is deterministic: an Active policy with the
latest expiry, otherwise the Upcoming policy with the earliest start, otherwise the most recently
expired policy. The overview returns `policies` in display order plus `primaryPolicyId`.

The agent flags expired, upcoming and incomplete records, and counts them separately. A record
missing an insurer, policy number or expiry is marked incomplete rather than silently treated as
full cover. The dashboard lists every recorded policy, lets a user add, edit or remove one, and
marks the policy currently selected for assessment.

### 5.2 Insurance PDF intake and review

`POST /compliance/documents` accepts a multipart PDF in the `document` field. The backend checks
the bytes (not just the extension), enforces the size limit, computes SHA-256 for duplicate
prevention, stores the file under the `insurance` upload category with a server-generated filename,
and sends it to `POST /insurance/extract` on the Python service.

Extraction is deterministic and local. PyMuPDF reads the embedded text layer; pages without enough
text are rendered and passed to Tesseract OCR. The service splits combined PDFs into policy
segments and returns only values supported by a pattern. Unrecognised fields are empty and listed
in `missingFields`; no coverage amount, date or party is invented.

Uploaded documents start as `Requires Review`. The API never exposes `storedPath`. A reviewer sees
the extracted fields, missing-field indicators, source pages, source text and OCR notes, can edit
the values, then confirms or discards the extraction. Confirmation creates `InsurancePolicy`
records with `verificationStatus: Confirmed` and links them to the source document. Until then,
the Insurance Agent ignores the extraction. Password-protected, corrupt, empty, oversized,
non-PDF and unreadable documents are rejected; failed extractions are recorded as `Failed` and can
be retried by uploading the same file again.

The original `GET/PUT /compliance/policy` routes remain as compatibility wrappers for clients that
expect one policy. New clients should use the `/compliance/policies` collection and ID-specific
update/delete routes.

---

## 6. API

All endpoints are under `/api`.

| Method | Endpoint | Purpose |
| --- | --- | --- |
| GET | `/compliance/requirements` | Rule catalogue + categories |
| POST | `/compliance/assess` | `{siteId, assessedBy?}` → run both agents and persist |
| GET | `/compliance/overview?siteId=` | Latest assessment, checks, categories, insurance, policy, incidents, KPIs |
| GET | `/compliance/checks?siteId=` | Filters: `assessmentId`, `status`, `category`, `violationStatus`, `page`, `limit` |
| PATCH | `/compliance/checks/:id/resolve` | `{resolvedBy?, note?}` |
| GET | `/compliance/insurance?siteId=` | Latest insurance case |
| GET | `/compliance/history?siteId=&limit=` | Previous runs with insurance results |
| GET | `/compliance/assessments/:id` | One run + checks + insurance |
| GET | `/compliance/report?siteId=` | PDF download; `format=json` for structured data |
| POST/GET | `/compliance/incidents` | Create / list incidents |
| PATCH | `/compliance/incidents/:id` | Update status, description, reporter, severity |
| GET/POST | `/compliance/policies` | List / add the site's confirmed policy records |
| PATCH | `/compliance/policies/:id` | Update one policy record |
| DELETE | `/compliance/policies/:id` | Remove one policy record |
| GET/PUT | `/compliance/policy` | Compatibility read / upsert for the selected policy |
| GET | `/compliance/documents?siteId=` | Uploaded PDFs with processing/review status |
| POST | `/compliance/documents` | Multipart upload (`document` field); extracts policy candidates |
| GET | `/compliance/documents/:id?siteId=` | One document with extracted policies and evidence |
| POST | `/compliance/documents/:id/confirm` | Confirm reviewed policies and create records |
| POST | `/compliance/documents/:id/discard` | Discard an unreviewed extraction |
| DELETE | `/compliance/documents/:id?siteId=` | Remove the document and stored PDF; keeps confirmed policies |
| GET | `/compliance/documents/:id/file?siteId=` | Site-scoped source PDF download |

Validation rules: object IDs are checked; unknown sites return 404 for mutations and detail reads,
while site-scoped list endpoints return an empty collection; invalid enums/numbers/dates return
400; duplicate policy numbers and duplicate PDFs return 409; and report generation requires an
existing assessment.

---

## 7. Dashboard

Route: `/compliance` (`frontend/src/pages/Compliance.jsx`).

- **KPI cards:** Compliance score, Open violations, Insurance risk score, Audit readiness.
- **Compliance by category:** stacked bars for compliant / non-compliant / pending / not
  applicable.
- **Insurance exposure:** score, risk and claim badges, per-factor bars and explanations,
  recommendations, claim-documentation links and evidence gaps.
- **Assessment details:** every requirement with regulation, status, violation state, expandable
  evidence and a Resolve action.
- **Incident register:** log an incident, view severity/status and close it.
- **Current insurance policies:** all confirmed policy records for the site, with policy name/type,
  insurer, number, coverage limit, currency, validity dates and a live **Active / Expired /
  Upcoming** status. The primary record is marked. Actions: add, edit, remove and open the source
  PDF when one is linked.
- **Insurance PDFs:** upload one or more PDFs. Documents show processing status, page count, OCR
  use and extracted-policy count. **Review** opens the editable extraction with missing-field
  indicators, source pages, source text and OCR notes; **Confirm policies** creates confirmed
  records, while **Discard** creates nothing. **Remove** deletes the stored PDF and unlinks it from
  confirmed policies.
- Manual policy entry remains available as a fallback and can record coverage conditions,
  exclusions, insured party and project details.
- Both evidence forms are available before the first assessment, so a policy or incident can be
  recorded before the Compliance and Insurance Agents first run.
- **Assessment history:** historical runs, explicitly labelled as assessment results rather than
  policies. Each row shows the assessment date, Insurance Risk Score, risk classification, Claim
  Risk classification and compliance result; **View details** loads the stored checks and insurance
  case through `GET /compliance/assessments/:id`.
- **Report:** downloads `compliance-report-<site>-<date>.pdf`.

---

## 8. Report contents

1. Executive summary (score, open violations, audit readiness, insurance risk, claim risk).
2. Compliance by category.
3. Compliance checks with regulation, status, violation state and evidence.
4. Violations and corrective actions with source evidence.
5. Insurance assessment with factor table, recommendations and methodology.
6. Incident register.
7. Evidence and traceability (unique source IDs).
8. Data gaps and limitations.

---

## 9. Example walk-through

A site has three open hazards (one Critical electrical), five PPE observations with missing vests,
two incidents (one still open) and no policy record.

Expected behaviour:

- `high_visibility` and `corrective_action_tracking` become **Non-compliant** with the specific
  alert/observation/hazard IDs as evidence.
- `incident_reporting` becomes **Non-compliant** because one incident is still open.
- `insurance_coverage` becomes **Pending** (no policy record), not “uninsured”.
- The compliance score is computed only from the requirements that could be verified; audit
  readiness is below 100% because of the pending items.
- The Insurance Agent adds hazard, incident, PPE and compliance points, marks policy status as
  “Not on file”, and recommends closing the high-severity findings and recording the policy.
- The report lists every source ID and states the monitoring/underwriting limitations.

The numbers are data-dependent; the UI example values in the project brief (82%, 5, Medium, 85%)
are illustrative only and are not hard-coded.

---

## 10. Tests

```bash
# Agent tests (no database)
cd backend && npx vitest run tests/complianceAgent.test.js tests/insuranceAgent.test.js

# Full backend suite (needs MongoDB; isolated *test* database)
cd backend && MONGODB_URI="mongodb://127.0.0.1:27017/construction_risk_test" npx vitest run

# Frontend
cd frontend && npm test
```

Coverage includes: evidence-backed PPE/electrical violations, pending vs compliant behaviour,
confidence filtering, stale monitoring, incident/policy rules, category scoring, high/low
insurance exposure, multiple-policy status and counts, unreviewed-extraction gating, score bounds,
missing policy handling, PDF text/OCR extraction, combined multi-policy PDFs, corrupt and
password-protected PDFs, upload duplicate prevention, review/confirm/discard, persistence,
resolution carry-over, report generation, cascade deletion and the dashboard workflow.

---

## 11. Deliberate limitations

- No LLM or multi-agent orchestration; M4 owns that.
- Compliance rules are a configurable internal baseline referencing common standards, not legal
  advice. A qualified HSE/legal reviewer must validate applicability for a real project.
- Detection-based compliance is a monitoring indicator; absence of a detection is not proof of
  compliance.
- Incidents are human-entered. The platform never infers an incident from an image.
- The Insurance Agent is an exposure model, not an underwriting or claims engine.
- Policy coverage is never invented; empty fields remain empty.
- PDF extraction is a document-reading aid, not legal or underwriting verification. OCR output can
  misread numbers and dates, so every extracted policy requires human review against the source
  PDF before it is used by the agent.
- Uploaded PDFs are stored on the server and served only through a site-scoped endpoint; document
  contents and storage paths are never logged.
