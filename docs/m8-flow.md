# Module 8 — Notification, Escalation, and Mitigation Workflows

This document covers the Module 8 implementation: how notification events are
routed, how channels deliver or record skips, how unacknowledged alerts escalate,
how recommendations become owned mitigation tasks, and the scheduled maintenance
jobs that keep them current. Everything here is deterministic and rule-based;
no LLM sits in any notification or workflow decision path.

---

## 1. Design rules

1. **Skipped is not delivered.** Each channel has an independent transport
   adapter. When the transport is not configured, the attempt is written to the
   `notifications` collection with `status: "Skipped"` and the reason. The UI
   and summary counts always distinguish `Sent`, `Skipped`, `Failed`, and
   `Pending`.
2. **Routing is explicit.** `backend/src/config/notificationRules.js` maps each
   event category to default channels and declares which severity escalates.
   Site contacts declare the channels and minimum severity they accept.
3. **Workspace fallbacks are last resort.** If a site has no eligible contact
   for an eligible channel, the channel's workspace recipient variable
   (`NOTIFY_EMAIL_TO`, `NOTIFY_SMS_TO`, `SLACK_WEBHOOK_URL`,
   `TEAMS_WEBHOOK_URL`) is used. Nothing is invented for a person.
4. **One attempt per event/channel/recipient/escalation level.** A dedupe key
   is stored on the notification; retries update the same logical row through
   the explicit retry endpoint rather than creating duplicate dispatches.
5. **Human records are never inferred.** Incidents, attendance, and inspections
   come from people or imports. The platform never creates an incident from a
   detection.
6. **Escalation is bounded and audited.** High/Critical alerts escalate once
   after the configured window and record `escalatedAt` and `escalationLevel`.

---

## 2. Event matrix

`NOTIFICATION_EVENTS` in `config/notificationRules.js`:

| Category | Label | Default channels | Escalates at | Trigger |
| --- | --- | --- | --- | --- |
| `safety_alert` | Safety alert | email | High | New or escalated High/Critical safety alert from the Safety Agent |
| `executive_alert` | Project risk alert | email, slack | High | New High/Critical executive/project alert |
| `incident` | Incident escalation | email, sms | High | A person records an incident via `POST /api/compliance/incidents` |
| `escalation` | Escalation | email, sms, teams | Medium | Alert remains unacknowledged past the escalation window |
| `mitigation` | Risk mitigation task | email | Critical | New P1/P2 mitigation task created from an intelligence run |
| `inspection` | Inspection | email | High | Overdue or scheduled inspection sweep |
| `test` | Test notification | email, slack, teams | Critical | Manual verification from `/api/notifications/test` or the Notifications page |

**Critical events** widen to all four channels (`email`, `sms`, `slack`, `teams`)
so a stand-down notice is not limited to one inbox.

### Contact resolution

A site stores `notificationContacts[]`, each with:

- `name`, `role` (`Manager`, `Supervisor`, `Safety Officer`, `Insurer`, `Other`)
- `email`, `phone`
- `channels` — subset of `email`, `sms`, `slack`, `teams`; defaults to `["email"]`
- `minSeverity` — `Low`, `Medium`, `High`, or `Critical`; defaults to `High`

For each event, the eligible channel list is the event's default channels (or
all four for Critical). A contact is targeted on a channel when the contact
accepts that channel and the event severity is at or above the contact's
`minSeverity`. Contacts without a usable address for a channel are not targeted
on that channel.

For Slack and Teams, the webhook URL is the recipient. For SMS the contact's
`phone` is the recipient; for email it is the contact's `email`.

---

## 3. Channels and environment variables

All transports are optional. With no configuration, the platform records
`Skipped` attempts and remains fully usable.

| Channel | Adapter | Configuration |
| --- | --- | --- |
| Email | `nodemailer` SMTP transport | `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `NOTIFY_EMAIL_FROM`, `NOTIFY_EMAIL_REPLY_TO`, fallback `NOTIFY_EMAIL_TO` |
| SMS | Twilio-compatible REST API via `fetch` | `SMS_PROVIDER_URL` or `TWILIO_ACCOUNT_SID` + `TWILIO_AUTH_TOKEN`, `SMS_FROM` (or `TWILIO_FROM`), fallback `NOTIFY_SMS_TO` |
| Slack | Incoming webhook `POST` | `SLACK_WEBHOOK_URL` |
| Microsoft Teams | Incoming webhook `POST` | `TEAMS_WEBHOOK_URL` |

Global controls:

| Variable | Default | Purpose |
| --- | --- | --- |
| `NOTIFICATIONS_ENABLED` | `true` | Master switch; `false` makes dispatch return a disabled no-op |
| `APP_BASE_URL` | empty | Base URL used to build evidence links in notification messages |
| `ALERT_ESCALATION_MINUTES` | `30` | Default minutes before an unacknowledged High/Critical alert escalates; a site can override with `Site.escalationMinutes`; `0` disables escalation |
| `NOTIFY_TIMEOUT_MS` | `10000` | Per-request timeout for webhook/SMS transports |
| `M4_AUTO_ORCHESTRATE` | `true` | Enables the optional scheduled orchestration timer (disabled when `NODE_ENV=test`) |
| `M4_AUTO_ORCHESTRATE_INTERVAL_MIN` | `0` | Minutes between scheduled workflows for active sites; `0` turns the timer off |

`NOTIFICATIONS_ENABLED=false` is an explicit kill switch, not a fake success:
dispatch returns `{ disabled: true, sent: 0, failed: 0, skipped: 0, total: 0, notifications: [] }`.

---

## 4. Escalation

`escalateUnacknowledged()` is run by the scheduler and is also safe to call
directly in tests.

1. **Safety alerts:** `SafetyAlert` rows at High or Critical severity that are not
   resolved, have `escalatedAt: null`, and are older than the escalation window.
2. **Executive alerts:** `ExecutiveAlert` rows at High or Critical severity that
   are not resolved, have `escalatedAt: null`, and are older than the window.
3. For each eligible alert, the service dispatches category `escalation` at
   `escalationLevel + 1`, then stamps `escalatedAt` and `escalationLevel` on the
   alert. Because `escalatedAt: null` is part of the query, an alert escalates
   only once unless it is explicitly reset.
4. The escalation notice includes the alert title, severity, site, and the
   reason (no acknowledgement recorded in time), with a link built from
   `APP_BASE_URL` when set.

The escalation window is `Site.escalationMinutes` when set and positive;
otherwise `config.notifications.escalationMinutes` (`ALERT_ESCALATION_MINUTES`).

**Incidents** are notified immediately when recorded (`POST /api/compliance/incidents`)
using the `incident` category and the incident severity, with the incident type,
site, zone, reporter, and link. The incident record stores the dispatch result's
initial escalation state; no automatic causal claim is made.

---

## 5. Notification audit model

Collection: `notifications` (`backend/src/models/Notification.js`).

| Field | Meaning |
| --- | --- |
| `siteId` | Owning site when known |
| `channel` | `email`, `sms`, `slack`, `teams` |
| `category` | One of the event categories above |
| `severity` | `Low`–`Critical` |
| `recipient`, `recipientName` | Address/phone/webhook and the contact name when known |
| `subject`, `message` | Rendered content (bounded lengths) |
| `escalationLevel` | 0 for first dispatch, incremented for escalation |
| `sourceType`, `sourceId` | Record that caused the event (safety alert, incident, task, etc.) |
| `dedupeKey` | Stable key for event/channel/recipient/level |
| `link` | Evidence link into the app when `APP_BASE_URL` is configured |
| `status` | `Pending`, `Sent`, `Skipped`, `Failed` |
| `detail` | Skip reason or failure text (never credentials) |
| `providerMessageId` | Provider id when the transport returns one |
| `sentAt` | Time of successful delivery |

Indexes:

- `dedupeKey` unique sparse — the service builds it as
  `<event>:<channel>:<recipient>:<escalationLevel>`, preventing duplicate
  dispatch of the same logical notification.
- `{ siteId, createdAt }`, `{ siteId, status, createdAt }`, `{ category, createdAt }` —
  delivery log and summary queries; channel, status, category, and severity are
  indexed individually as well.

Retry (`POST /api/notifications/:id/retry`):

- A `Sent` record is returned unchanged with `retried: false`.
- If the channel transport is not configured, the request returns `400` with the
  channel label and the missing configuration is left to the operator.
- A `Failed` or previously `Skipped` row is re-sent through the adapter; success
  marks it `Sent` with a fresh `sentAt` and cleared `detail`, failure marks it
  `Failed` and returns `502` with the detail.

---

## 6. Mitigation workflow

Collection: `mitigation_tasks` (`backend/src/models/MitigationTask.js`).

### Sync from intelligence

`syncMitigationTasks(siteId, intelligence)` runs inside the orchestration
workflow (the `mitigation` step) and can be triggered manually by
`POST /api/mitigation/sync`.

- Only the latest intelligence run's top 10 recommendations are synced.
- Each recommendation gets a stable key: its explicit `key` or
  `"<priority>:<slugified title>"`.
- New tasks are created with `Open` status, the recommendation's priority,
  title, action, rationale, source, and related risks, an owner resolved from
  the site's preferred notification contact roles (`Safety Officer`,
  `Supervisor`, `Manager`), and a due date from the recommendation's
  `dueInDays` (default 7 days).
- Existing tasks keep their owner, status, closure notes, and activity history.
  Only open tasks (`Open`, `In Progress`, `Blocked`) have descriptive fields and
  the due date refreshed by a newer run. Closed and cancelled tasks are never
  reopened.
- New P1/P2 tasks dispatch a `mitigation` notification; P3 tasks do not.

### Lifecycle

Statuses: `Open`, `In Progress`, `Blocked`, `Closed`, `Cancelled`.

- `PATCH /api/mitigation/tasks/:id` updates status, owner, owner email,
  priority, due date, or closure note.
- A status change appends an activity entry with time, actor, transition, and
  note. `Closed` requires a non-empty closure note and stamps `closedAt` and
  `closedBy`. Moving away from `Closed` clears `closedAt`/`closedBy`.
- Changing `dueAt` clears any stored `overdueAt` marker.
- Manual tasks can be created with `POST /api/mitigation/tasks`; they get a
  `manual:<timestamp>` key and default to P2 with a 7-day due date if no
  priority/due date is supplied.

### Summary

`GET /api/mitigation/summary?siteId=` returns:

- `total`, `open`, `inProgress`, `blocked`, `closed`, `cancelled`
- `overdue` — non-closed/non-cancelled tasks with `dueAt` in the past
- `dueSoon` — non-closed/non-cancelled tasks due within 3 days
- `byPriority` — counts for `P1`, `P2`, `P3`
- `closureRate` — `closed / (total - cancelled) * 100` rounded to 2 decimals
- `meanClosureDays` — mean days from `createdAt` to `closedAt` for closed tasks
  with a closure time, or `null`

The Recommendations panel on the Risk Overview dashboard joins intelligence
recommendations to their mitigation task (`/api/dashboard/recommendations`) so
priority, action, owner, status, and overdue state are visible together.

---

## 7. Attendance and inspections (Module 8 data ingestion)

### Attendance

Collection: `attendance_records` (`backend/src/models/Attendance.js`).

- `POST /api/safety/attendance` records one row per worker per shift date.
  A worker may be identified by `workerId` or `workerCode` from the site's
  register, or by explicit `workerName`/`workerCode` text for an access-control
  import. At least one identifier is required.
- `status`: `Checked In`, `Checked Out`, `Absent`. Check-out computes shift
  `hours`. A repeat post for the same worker and shift date updates the same
  row rather than creating a second one.
- `GET /api/safety/attendance` lists rows with `workerId` populated (name, code,
  status).
- `GET /api/safety/attendance/summary?siteId=&days=` returns today's present
  count, checked-in-now count, absent count, hours logged today, the attendance
  rate against active workers, and daily roll-up series.
- Attendance is never inferred from image detections.

### Inspections

Collection: `inspections` (`backend/src/models/Inspection.js`).

- `POST /api/compliance/inspections` schedules an inspection with `type`
  (`Routine`, `Statutory`, `Insurance`, `Special`), `title`, `scheduledFor`,
  `inspector`, `zone`, and optional `linkedRequirementKey`.
- `PATCH /api/compliance/inspections/:id` updates findings, completion,
  cancellation, status, or assignment. Completing stamps `completedAt`.
- Derived status adds `Overdue` when a scheduled inspection's date has passed.
  The scheduler refreshes stored overdue state every 5 minutes and dispatches
  an `inspection` notification for newly overdue inspections.
- A completed inspection is collected by the Compliance Agent as direct evidence
  for the `monitoring_inspection` requirement. An overdue inspection is flagged;
  it is never auto-completed.

---

## 8. Scheduler

`backend/src/services/scheduler.js` starts background timers on server boot
unless `NODE_ENV=test`.

- **Maintenance timer** runs every 5 minutes when notifications are enabled or
  the orchestration interval is positive:
  1. escalation sweep for unacknowledged High/Critical safety and executive alerts,
  2. overdue inspection refresh,
  3. overdue mitigation task refresh.
  Each job is isolated; one failure is logged and does not block the others.
- **Optional orchestration timer** runs every
  `M4_AUTO_ORCHESTRATE_INTERVAL_MIN` minutes when that value is positive and
  `M4_AUTO_ORCHESTRATE=true`. It schedules the normal orchestration workflow
  (`trigger: "schedule"`) for each active site.
- Both timers call `unref()` so they do not keep the process alive on their own.
- The scheduler performs maintenance only; analysis still happens on upload, on
  demand, or through a workflow run.

---

## 9. API reference

All routes are prefixed with `/api`.

### Notifications

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/notifications/config` | Channel configuration (`configured`, detail), event routing rules, and sites/contacts |
| GET | `/notifications` | Paginated delivery log; filters `siteId`, `channel`, `category`, `status`, `sourceType`, `sourceId`, `page`, `limit` |
| GET | `/notifications/summary?siteId=` | Totals by status, per-channel counts, and `lastSentAt` |
| POST | `/notifications/test` | Dispatch a test notification through every channel (`siteId` optional) |
| POST | `/notifications/:id/retry` | Re-send one `Failed`/`Skipped` notification when transport is configured |

### Mitigation

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/mitigation/tasks?siteId=` | Paginated tasks; filters `status`, `priority`, `owner`, `overdue=true` |
| GET | `/mitigation/summary?siteId=` | Counts, priority breakdown, closure rate, mean closure days |
| POST | `/mitigation/tasks` | Create a manual task |
| PATCH | `/mitigation/tasks/:id` | Update status, owner, priority, due date, closure note |
| POST | `/mitigation/sync` | Sync tasks from the latest intelligence run (`siteId`) |

### Related endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/dashboard/recommendations?siteId=` | Intelligence recommendations joined with mitigation tasks |
| GET | `/dashboard/risk-heatmap?siteId=&days=` | Probability × impact matrix (inherent and residual) |
| GET | `/dashboard/zones?siteId=&days=` | Zone risk map and high-risk zones |
| GET | `/safety/behavior?siteId=&days=` | Unsafe-behaviour flags, rate, and by-zone counts |
| GET | `/safety/attendance?siteId=` | Attendance rows |
| GET | `/safety/attendance/summary?siteId=&days=` | Attendance roll-up |
| POST | `/safety/attendance` | Record attendance |
| PATCH | `/safety/attendance/:id/checkout` | Check out a worker |
| GET | `/safety/zones?siteId=` | Known zone names |
| GET | `/compliance/inspections?siteId=` | Inspection register |
| GET | `/compliance/inspections/summary?siteId=` | Inspection counts and latest completed |
| POST | `/compliance/inspections` | Schedule an inspection |
| PATCH | `/compliance/inspections/:id` | Update/complete/cancel an inspection |
| POST | `/monitoring/snapshot` | Ingest one CCTV/NVR still frame (`image`, `siteId`, `camera`, optional `zone`) |
| POST | `/reports/generate` | Defaults to the four standard reports; `reportTypes: ["incident"]` generates an on-demand per-incident report |

Cascade deletion of a site removes `notifications`, `mitigation_tasks`,
`attendance_records`, `inspections`, and the other M1–M4 records.

---

## 10. Frontend

- **Risk Overview (`/`)**: risk heatmap (inherent/residual toggle), high-risk
  zone ranking, and recommended actions joined to mitigation task status; polls
  read endpoints every 30 seconds and shows the last refresh time.
- **Safety Intelligence (`/safety`)**: worker attendance panel with check-in /
  check-out and daily roll-up, plus an unsafe-behaviour panel with flags and
  zone counts.
- **Compliance & Insurance (`/compliance`)**: inspection register with schedule
  form, derived status, and mark-complete action; incident creation notifies
  configured contacts.
- **Insurance Analytics (`/insurance`)**: exposure score, factors, coverage
  status/gaps, and recommended actions, with a direct assessment trigger.
- **Mitigation Register (`/workflows`)**: tasks with priority, owner, due date,
  status transition, closure-note prompt, summary tiles, manual task creation,
  and "Sync recommendations".
- **Notifications (`/notifications`)**: channel configuration cards, routing rule
  table, test dispatch results, delivery log with filters, status summary, and
  retry action.
- **Sites (`/sites`)**: project start date, zones, and notification contact
  fields (role, email, phone, channels, minimum severity).
- **Media Monitoring (`/monitoring`)**: zone selector, Manual vs CCTV snapshot
  source, and camera name for snapshots.
- **Reports (`/reports`)**: per-incident report type generated on demand.

---

## 11. Tests and verification

- Backend: `cd backend && npm test` — 9 files, 95 tests, including the M4
  integration suite updated for the seven-step workflow and default four
  reports.
- AI service: `cd ai-service && ./.venv/bin/python -m pytest tests -q` — 22 tests.
- Frontend: `cd frontend && npx vitest run` — 4 files, 30 tests; `m8.test.jsx`
  covers the heatmap toggle, zone ranking, mitigation sync/status update,
  notification configuration/test dispatch/skipped rows, and the Insurance
  dashboard.
- End-to-end: `./e2e_test.sh` against running services covers the 7-step
  workflow, default 4-report types, Module 8 endpoints (heatmap, zones,
  recommendations, mitigation, notifications, behaviour, inspections), and
  cascade deletion of the new collections. Set `AI_URL` if the AI service is
  bound to a non-default port; the script expects the backend at
  `http://127.0.0.1:4100/api`.

---

## 12. Known limitations

- **Transport is configuration, not simulation.** With no SMTP/SMS/webhook
  credentials, notifications are recorded as `Skipped`. The platform does not
  pretend a message left the building.
- **No inbound acknowledgement webhook.** Alert acknowledgement happens in the
  app; escalation triggers only for High/Critical safety and executive alerts.
- **SMS provider support** is Twilio-compatible HTTP API only.
- **No delivery receipts or retry queue daemon.** Retry is an explicit API/UI
  action; there is no exponential backoff worker.
- **MITIGATION sync is capped at the top 10 recommendations** per intelligence
  run, matching the Intelligence Engine output cap.
- **Scheduled workflow depends on the backend process being alive**; the
  timers are in-process and `unref()`-ed, not a distributed job queue.
- **Attendance is manual/imported.** There is no biometric or badge hardware
  integration; the schema stores the source (`Manual`, `Access Control`,
  `Biometric`, `Import`) for future imports.
- **Inspection overdue notices require the maintenance timer to run** (every 5
  minutes while the server is up).

---

## 13. File map

```text
backend/src/config/notificationRules.js     channels, events, severity routing, contact normalisation
backend/src/config/index.js                 notifications + scheduler configuration
backend/src/models/Notification.js          notification delivery audit record
backend/src/models/MitigationTask.js        mitigation task workflow record
backend/src/models/Attendance.js            attendance record + unique worker/shift index
backend/src/models/Inspection.js            inspection register record
backend/src/services/notifications.js       dispatch, adapters, dedupe, escalation sweep, summary
backend/src/services/mitigation.js          recommendation sync, CRUD workflow, overdue, summary
backend/src/services/attendance.js          check-in/out, list, daily summary
backend/src/services/inspections.js         schedule/update, derived status, overdue sweep, summary
backend/src/services/zones.js               risk heatmap, zone risk map, zone name list
backend/src/services/scheduler.js           maintenance + optional orchestration timers
backend/src/routes/notifications.js         /notifications API
backend/src/routes/mitigation.js            /mitigation API
backend/src/routes/safety.js                behaviour, attendance, zones endpoints
backend/src/routes/compliance.js            inspections endpoints, incident notification hook
backend/src/routes/monitoring.js            /monitoring/snapshot endpoint, zone/camera/sourceType
backend/src/routes/dashboard.js             risk-heatmap, zones, recommendations endpoints
backend/src/agents/safetyAgent.js           behaviour flags and recommendations
backend/src/agents/reportingAgent.js        on-demand per-incident reports
frontend/src/pages/Workflows.jsx            mitigation register UI
frontend/src/pages/Notifications.jsx        notification center UI
frontend/src/pages/Insurance.jsx            dedicated Insurance dashboard
frontend/src/pages/Dashboard.jsx            heatmap, zone ranking, recommendations, polling
frontend/src/pages/tests/m8.test.jsx       Vitest coverage for Module 8 UI
docs/m8-flow.md                             this document
```
