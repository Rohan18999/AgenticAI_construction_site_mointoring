#!/usr/bin/env bash
# End-to-end M4 check:
# site -> upload -> YOLO -> Site Risk + Safety Agents -> Mongo -> analytics -> review
#      -> Compliance Agent + Insurance Agent -> orchestration -> intelligence
#      -> executive dashboard + reports.
# Requires the AI service (8000), backend (4100) and MongoDB to be running.
set -euo pipefail

BASE_URL="${BASE_URL:-http://127.0.0.1:4100/api}"
AI_URL="${AI_URL:-http://127.0.0.1:8000}"
SAMPLE_HAZARD="${SAMPLE_HAZARD:-samples/worker_near_forklift.jpg}"
SAMPLE_COMPLIANT="${SAMPLE_COMPLIANT:-samples/compliant_workers.jpg}"
KEEP="${KEEP:-0}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

pass() { printf '  \033[32m✓\033[0m %s\n' "$1"; }
fail() { printf '  \033[31m✗\033[0m %s\n' "$1"; exit 1; }
step() { printf '\n\033[1m%s\033[0m\n' "$1"; }

json_get() {
  # json_get '<json>' 'python expression on d'
  python3 -c "import json,sys; d=json.loads(sys.argv[1]); print($2)" "$1"
}

step "1. Service health"
health="$(curl -fsS "$BASE_URL/health")" || fail "backend /health unreachable"
ai_health="$(curl -fsS "$AI_URL/health")" || fail "AI service /health unreachable"
[[ "$(json_get "$health" "d['status']")" == "ok" ]] || fail "backend reports degraded: $health"
[[ "$(json_get "$ai_health" "str(d['loaded']).lower()")" == "true" ]] || fail "model not loaded: $ai_health"
pass "backend + MongoDB + AI model are healthy"

step "2. Create a site"
site="$(curl -fsS -X POST "$BASE_URL/sites" -H 'Content-Type: application/json' \
  -d "{\"name\":\"E2E M4 Site $(date +%s)\",\"location\":\"Hyderabad\",\"description\":\"Automated M4 E2E run\"}")"
SITE_ID="$(json_get "$site" "d['_id']")"
[[ -n "$SITE_ID" ]] || fail "site creation returned no id"
pass "site $SITE_ID created"

step "3. Upload an image with workers and missing PPE"
upload1="$(curl -fsS -X POST "$BASE_URL/monitoring/upload" \
  -F "siteId=$SITE_ID" -F "image=@$SAMPLE_HAZARD")" || fail "hazard upload failed"
status1="$(json_get "$upload1" "d['image']['status']")"
det1="$(json_get "$upload1" "len(d['detections'])")"
haz1="$(json_get "$upload1" "len(d['hazards'])")"
workers1="$(json_get "$upload1" "d['safety']['summary']['totalWorkers']")"
violations1="$(json_get "$upload1" "d['safety']['summary']['violationCount']")"
[[ "$status1" == "Analyzed" ]] || fail "image status is $status1: $upload1"
(( det1 > 0 )) || fail "model returned zero detections"
(( haz1 > 0 )) || fail "agent produced zero hazards for the proximity sample"
(( workers1 >= 1 )) || fail "Safety Agent produced zero worker observations"
(( violations1 >= 1 )) || fail "Safety Agent produced zero explicit PPE violations"
pass "analysed: $det1 detections, $haz1 hazard(s), $workers1 worker(s), $violations1 PPE violation(s)"

step "4. Safety Agent evidence is explainable (no zero-confidence violations)"
assessments="$(curl -fsS "$BASE_URL/safety/assessments?siteId=$SITE_ID&limit=100")"
[[ "$(json_get "$assessments" "d['total']")" -ge "$workers1" ]] || fail "assessments were not persisted"
[[ "$(json_get "$assessments" "all(v['confidence'] > 0 for a in d['items'] for v in a['violations'])")" == "True" ]] \
  || fail "found a violation with no detection evidence"
[[ "$(json_get "$assessments" "all('unknownItems' in a for a in d['items'])")" == "True" ]] \
  || fail "assessments are missing the unverified-items field"
pass "every violation has positive detection evidence; unverified PPE is reported separately"

step "5. Safety alerts are persisted with occurrence tracking"
alerts="$(curl -fsS "$BASE_URL/safety/alerts?siteId=$SITE_ID&limit=100")"
alert_total="$(json_get "$alerts" "d['total']")"
(( alert_total >= 1 )) || fail "no safety alert was generated for explicit violations"
[[ "$(json_get "$alerts" "all(a.get('occurrences', 1) >= 1 for a in d['items'])")" == "True" ]] \
  || fail "alerts are missing occurrence counters"
ALERT_ID="$(json_get "$alerts" "d['items'][0]['_id']")"
ack="$(curl -fsS -X PATCH "$BASE_URL/safety/alerts/$ALERT_ID/status" \
  -H 'Content-Type: application/json' -d '{"status":"Acknowledged","reviewedBy":"E2E Supervisor"}')"
[[ "$(json_get "$ack" "d['status']")" == "Acknowledged" ]] || fail "alert acknowledgement failed"
[[ "$(json_get "$ack" "str(bool(d['acknowledgedAt'])).lower()")" == "true" ]] || fail "acknowledgedAt missing"
pass "$alert_total alert(s) persisted; first alert acknowledged by E2E Supervisor"

step "6. Worker assignment builds worker-level safety history"
worker="$(curl -fsS -X POST "$BASE_URL/safety/workers" -H 'Content-Type: application/json' \
  -d "{\"siteId\":\"$SITE_ID\",\"code\":\"E2E-W1\",\"name\":\"E2E Worker\"}")"
WORKER_ID="$(json_get "$worker" "d['_id']")"
ASSESSMENT_ID="$(json_get "$assessments" "d['items'][0]['_id']")"
assigned="$(curl -fsS -X PATCH "$BASE_URL/safety/assessments/$ASSESSMENT_ID/worker" \
  -H 'Content-Type: application/json' -d "{\"workerId\":\"$WORKER_ID\"}")"
[[ "$(json_get "$assigned" "d['assessment']['workerId']['_id']")" == "$WORKER_ID" ]] \
  || fail "assessment was not linked to the worker"
workers="$(curl -fsS "$BASE_URL/safety/workers?siteId=$SITE_ID")"
[[ "$(json_get "$workers" "d[0]['safetyHistory']['observations']")" -ge 1 ]] \
  || fail "worker history was not updated"
pass "observation linked to $WORKER_ID; worker history now reports observations"

step "7. Duplicate upload is idempotent (sha256 + unique index)"
upload2="$(curl -fsS -X POST "$BASE_URL/monitoring/upload" \
  -F "siteId=$SITE_ID" -F "image=@$SAMPLE_HAZARD")"
dup="$(json_get "$upload2" "str(d['duplicated']).lower()")"
same_id="$(json_get "$upload2" "d['image']['_id']")"
original_id="$(json_get "$upload1" "d['image']['_id']")"
[[ "$dup" == "true" ]] || fail "duplicate upload was not flagged"
[[ "$same_id" == "$original_id" ]] || fail "duplicate upload created a new image record"
pass "duplicate returned the existing analysis (duplicated=true)"

step "8. A fully equipped worker sample reports compliant observations"
upload3="$(curl -fsS -X POST "$BASE_URL/monitoring/upload" \
  -F "siteId=$SITE_ID" -F "image=@$SAMPLE_COMPLIANT")" || fail "compliant upload failed"
comp_rate="$(json_get "$upload3" "d['safety']['summary']['complianceRate']")"
comp_workers="$(json_get "$upload3" "d['safety']['summary']['totalWorkers']")"
comp_violations="$(json_get "$upload3" "d['safety']['summary']['violationCount']")"
(( comp_workers >= 1 )) || fail "compliant sample produced no worker observations"
[[ "$comp_rate" == "100.0" || "$comp_rate" == "100" ]] || fail "compliant sample complianceRate is $comp_rate (expected 100)"
[[ "$comp_violations" == "0" ]] || fail "compliant sample generated $comp_violations violation(s)"
pass "compliant sample: $comp_workers worker(s), 100% compliance, zero violations"

step "9. Invalid upload is rejected with 400"
code="$(curl -sS -o "$TMP/bad.json" -w '%{http_code}' -X POST "$BASE_URL/monitoring/upload" \
  -F "siteId=$SITE_ID" -F "image=@README.md;type=text/plain")"
[[ "$code" == "400" ]] || fail "invalid mime returned HTTP $code: $(cat "$TMP/bad.json")"
pass "non-image upload rejected with 400"

step "10. Hazard listing and review workflow"
hazards="$(curl -fsS "$BASE_URL/hazards?siteId=$SITE_ID&limit=50")"
total="$(json_get "$hazards" "d['total']")"
(( total > 0 )) || fail "no hazards listed for the site"
first_id="$(json_get "$hazards" "d['items'][0]['_id']")"
first_type="$(json_get "$hazards" "d['items'][0]['hazardType']")"
reviewed="$(curl -fsS -X PATCH "$BASE_URL/hazards/$first_id/status" \
  -H 'Content-Type: application/json' -d '{"status":"Resolved","reviewedBy":"E2E Supervisor"}')"
[[ "$(json_get "$reviewed" "d['status']")" == "Resolved" ]] || fail "status transition failed"
[[ "$(json_get "$reviewed" "str(bool(d['reviewedAt'])).lower()")" == "true" ]] || fail "reviewedAt missing"
pass "$total hazard(s) listed; \"$first_type\" moved to Resolved by E2E Supervisor"

step "11. Safety analytics"
safety_overview="$(curl -fsS "$BASE_URL/dashboard/safety-overview?siteId=$SITE_ID")"
daily="$(curl -fsS "$BASE_URL/dashboard/safety-trends?siteId=$SITE_ID&days=30")"
weekly="$(curl -fsS "$BASE_URL/dashboard/safety-trends?siteId=$SITE_ID&granularity=week&weeks=12")"
overview_workers="$(json_get "$safety_overview" "d['observations']")"
(( overview_workers >= workers1 )) || fail "safety overview under-counts persisted observations"
[[ "$(json_get "$daily" "len(d)")" == "30" ]] || fail "daily trend series is not 30 points"
[[ "$(json_get "$weekly" "len(d)")" == "12" ]] || fail "weekly trend series is not 12 points"
[[ "$(json_get "$daily" "any(r['complianceRate'] is not None for r in d)")" == "True" ]] \
  || fail "daily trends contain no compliance data"
pass "overview=$overview_workers observations, daily=30 points, weekly=12 points"

step "12. Dashboard aggregations (M1 hazards)"
overview="$(curl -fsS "$BASE_URL/dashboard/overview")"
distribution="$(curl -fsS "$BASE_URL/dashboard/risk-distribution")"
trends="$(curl -fsS "$BASE_URL/dashboard/hazard-trends?days=30")"
summary="$(curl -fsS "$BASE_URL/dashboard/site-summary?siteId=$SITE_ID")"
(( $(json_get "$overview" "d['totalHazards']") >= total )) || fail "overview hazard count too low"
[[ "$(json_get "$trends" "len(d)")" == "30" ]] || fail "hazard trend series is not 30 days"
[[ "$(json_get "$summary" "d['site']['id']")" == "$SITE_ID" ]] || fail "site summary mismatch"
pass "overview=$(json_get "$overview" "d['totalHazards']") hazards, distribution=$(json_get "$distribution" "len(d)") bands, trends=30 days"

step "13. Compliance + Insurance assessment (M3)"
incident="$(curl -fsS -X POST "$BASE_URL/compliance/incidents" -H 'Content-Type: application/json' \
  -d "{\"siteId\":\"$SITE_ID\",\"incidentType\":\"Near miss\",\"severity\":\"High\",\"reportedBy\":\"E2E Supervisor\",\"description\":\"Material fell near a walkway.\"}")"
INCIDENT_ID="$(json_get "$incident" "d['_id']")"
policy="$(curl -fsS -X PUT "$BASE_URL/compliance/policy" -H 'Content-Type: application/json' \
  -d "{\"siteId\":\"$SITE_ID\",\"insurer\":\"E2E Insurance\",\"policyNumber\":\"E2E-POL-1\",\"coverageLimit\":5000000,\"currency\":\"INR\",\"validFrom\":\"2026-01-01\",\"validTo\":\"2027-01-01\"}")"
[[ "$(json_get "$policy" "d['policyNumber']")" == "E2E-POL-1" ]] || fail "policy record was not saved"

step "13a. Insurance PDF upload, extraction review and confirmation"
SAMPLE_POLICY_PDF="${SAMPLE_POLICY_PDF:-samples/insurance_policies.pdf}"
insurance_doc="$(curl -fsS -X POST "$BASE_URL/compliance/documents" \
  -F "siteId=$SITE_ID" -F "uploadedBy=E2E Supervisor" \
  -F "document=@$SAMPLE_POLICY_PDF;type=application/pdf")" || fail "insurance PDF upload failed"
DOC_ID="$(json_get "$insurance_doc" "d['_id']")"
[[ "$(json_get "$insurance_doc" "d['status']")" == "Requires Review" ]] \
  || fail "uploaded PDF is not waiting for review: $insurance_doc"
[[ "$(json_get "$insurance_doc" "d['policyCount']")" == "2" ]] \
  || fail "expected 2 extracted policies, got $(json_get "$insurance_doc" "d['policyCount']")"
[[ "$(json_get "$insurance_doc" "str('storedPath' in d).lower()")" == "false" ]] \
  || fail "document response exposed its storage path"
confirm_payload="$(python3 -c \
  'import json,sys; d=json.loads(sys.argv[1]); print(json.dumps({"siteId":sys.argv[2],"reviewedBy":"E2E Supervisor","policies":d["policies"]}))' \
  "$insurance_doc" "$SITE_ID")"
confirmed="$(curl -fsS -X POST "$BASE_URL/compliance/documents/$DOC_ID/confirm" \
  -H 'Content-Type: application/json' -d "$confirm_payload")" || fail "extraction confirmation failed"
[[ "$(json_get "$confirmed" "len(d['policies'])")" == "2" ]] || fail "confirmed policies were not created"
[[ "$(json_get "$confirmed" "d['document']['status']")" == "Confirmed" ]] \
  || fail "document did not move to Confirmed"
source_code="$(curl -sS -o "$TMP/source-policy.pdf" -w '%{http_code}' \
  "$BASE_URL/compliance/documents/$DOC_ID/file?siteId=$SITE_ID")"
[[ "$source_code" == "200" ]] || fail "source PDF download returned HTTP $source_code"
[[ "$(head -c 5 "$TMP/source-policy.pdf")" == "%PDF-" ]] || fail "source download is not a PDF"
policies="$(curl -fsS "$BASE_URL/compliance/policies?siteId=$SITE_ID")"
[[ "$(json_get "$policies" "len(d)")" == "3" ]] || fail "expected 3 policy records after PDF confirmation"
pass "PDF reviewed and confirmed: 2 extracted policies plus the manual policy"

assess="$(curl -fsS -X POST "$BASE_URL/compliance/assess" -H 'Content-Type: application/json' \
  -d "{\"siteId\":\"$SITE_ID\",\"assessedBy\":\"E2E Supervisor\"}")"
[[ "$(json_get "$assess" "len(d['checks'])")" == "19" ]] || fail "assessment did not evaluate all 19 requirements"
[[ "$(json_get "$assess" "len(d['insurance']['factors'])")" == "5" ]] || fail "insurance case is missing factors"
[[ "$(json_get "$assess" "str(d['insurance']['riskScore'] >= 0 and d['insurance']['riskScore'] <= 100).lower()")" == "true" ]] \
  || fail "insurance risk score is outside 0–100"
[[ "$(json_get "$assess" "all('evidence' in c for c in d['checks'])")" == "True" ]] \
  || fail "compliance checks are missing their evidence arrays"
[[ "$(json_get "$assess" "d['insurance']['coverage']['counts']['total']")" == "3" ]] \
  || fail "assessment did not evaluate all three confirmed policies"
[[ "$(json_get "$assess" "len(d['insurance']['coverage']['policies'])")" == "3" ]] \
  || fail "assessment coverage snapshot is missing policies"
pass "19 requirements evaluated; insurance risk $(json_get "$assess" "d['insurance']['riskScore']") ($(json_get "$assess" "d['insurance']['riskLevel']")) across 3 policies"

step "14. Compliance overview, resolution and report download"
comp_overview="$(curl -fsS "$BASE_URL/compliance/overview?siteId=$SITE_ID")"
[[ "$(json_get "$comp_overview" "len(d['categories'])")" == "4" ]] || fail "category breakdown is incomplete"
[[ "$(json_get "$comp_overview" "str(d['kpis']['hasAssessment']).lower()")" == "true" ]] || fail "overview has no assessment"
VIOLATION_ID="$(json_get "$assess" "next((c['_id'] for c in d['checks'] if c['status'] == 'Non-compliant'), '')")"
if [[ -n "$VIOLATION_ID" ]]; then
  resolved="$(curl -fsS -X PATCH "$BASE_URL/compliance/checks/$VIOLATION_ID/resolve" \
    -H 'Content-Type: application/json' -d '{"resolvedBy":"E2E Supervisor","note":"Corrective action recorded"}')"
  [[ "$(json_get "$resolved" "d['check']['violationStatus']")" == "Resolved" ]] || fail "violation resolution failed"
  pass "violation resolved by E2E Supervisor"
else
  pass "no open violation to resolve in this sample"
fi
report_headers="$TMP/report.headers"
report_file="$TMP/compliance-report.pdf"
curl -fsS -D "$report_headers" -o "$report_file" "$BASE_URL/compliance/report?siteId=$SITE_ID" \
  || fail "PDF report download failed"
grep -qi '^content-type: application/pdf' "$report_headers" || fail "report is not served as application/pdf"
grep -qi 'filename="compliance-report-.*\.pdf"' "$report_headers" || fail "report filename is not a .pdf"
[[ "$(head -c 5 "$report_file")" == "%PDF-" ]] || fail "report body is not a PDF"
[[ "$(wc -c < "$report_file" | tr -d ' ')" -gt 4000 ]] || fail "PDF report is unexpectedly small"
pass "PDF report generated ($(wc -c < "$report_file" | tr -d ' ') bytes)"

step "15. M4 orchestration, project intelligence and reports"
m4_run="$(curl -fsS -X POST "$BASE_URL/executive/orchestrate" -H 'Content-Type: application/json' \
  -d "{\"siteId\":\"$SITE_ID\",\"requestedBy\":\"E2E Supervisor\",\"idempotencyKey\":\"e2e-m4-$SITE_ID\"}")" \
  || fail "M4 workflow failed"
[[ "$(json_get "$m4_run" "d['workflow']['status']")" == "Completed" ]] \
  || fail "workflow status is $(json_get "$m4_run" "d['workflow']['status']")"
[[ "$(json_get "$m4_run" "len(d['workflow']['steps'])")" == "7" ]] || fail "workflow did not record seven steps"
[[ "$(json_get "$m4_run" "all(s['status'] == 'Completed' for s in d['workflow']['steps'])")" == "True" ]] \
  || fail "workflow contains a failed step"
[[ "$(json_get "$m4_run" "any(s['key'] == 'mitigation' for s in d['workflow']['steps'])")" == "True" ]] \
  || fail "workflow is missing the mitigation step"
[[ "$(json_get "$m4_run" "len(d['intelligence']['components'])")" == "4" ]] \
  || fail "intelligence did not score all four components"
[[ "$(json_get "$m4_run" "str(0 <= d['intelligence']['projectRiskScore'] <= 100).lower()")" == "true" ]] \
  || fail "project risk score is outside 0–100"
[[ "$(json_get "$m4_run" "len(d['reports'])")" == "4" ]] || fail "expected four project reports"
[[ "$(json_get "$m4_run" "sorted(r['reportType'] for r in d['reports'])")" == "['audit', 'daily', 'executive', 'health']" ]] \
  || fail "report types are incomplete"
[[ "$(json_get "$m4_run" "d['intelligence']['forecast']['horizonDays']")" == "7" ]] \
  || fail "forecast horizon is not seven days"
pass "workflow completed: project risk $(json_get "$m4_run" "d['intelligence']['projectRiskScore']")/100 ($(json_get "$m4_run" "d['intelligence']['projectRiskLevel']")), 4 reports, $(json_get "$m4_run" "d['alerts']['total']") alert condition(s) across 7 steps"

step "15a. Executive dashboard, intelligence history and report PDF"
exec_overview="$(curl -fsS "$BASE_URL/executive/overview?siteId=$SITE_ID")"
[[ "$(json_get "$exec_overview" "str(d['hasIntelligence']).lower()")" == "true" ]] || fail "executive overview has no intelligence"
[[ "$(json_get "$exec_overview" "len(d['agents'])")" == "6" ]] || fail "executive overview is missing agent statuses"
[[ "$(json_get "$exec_overview" "len([r for r in d['reports'] if r])")" == "4" ]] || fail "executive overview is missing reports"
[[ "$(json_get "$exec_overview" "len(d['modules']) >= 5")" == "True" ]] || fail "module access list is incomplete"
intel_overview="$(curl -fsS "$BASE_URL/intelligence/overview?siteId=$SITE_ID")"
[[ "$(json_get "$intel_overview" "len(d['history']) >= 1")" == "True" ]] || fail "intelligence history is empty"
report_list="$(curl -fsS "$BASE_URL/reports?siteId=$SITE_ID")"
[[ "$(json_get "$report_list" "d['total'] >= 4")" == "True" ]] || fail "report history is incomplete"
M4_REPORT_ID="$(json_get "$report_list" "d['items'][0]['_id']")"
m4_pdf_headers="$TMP/m4-report.headers"
m4_pdf="$TMP/m4-report.pdf"
curl -fsS -D "$m4_pdf_headers" -o "$m4_pdf" "$BASE_URL/reports/$M4_REPORT_ID/pdf" \
  || fail "project report PDF download failed"
grep -qi '^content-type: application/pdf' "$m4_pdf_headers" || fail "project report is not a PDF"
[[ "$(head -c 5 "$m4_pdf")" == "%PDF-" ]] || fail "project report body is not a PDF"
[[ "$(wc -c < "$m4_pdf" | tr -d ' ')" -gt 3000 ]] || fail "project report PDF is unexpectedly small"
m4_alert_id="$(json_get "$exec_overview" "d['alerts'][0]['_id'] if d['alerts'] else ''")"
if [[ -n "$m4_alert_id" ]]; then
  curl -fsS -X PATCH "$BASE_URL/executive/alerts/$m4_alert_id/status" -H 'Content-Type: application/json' \
    -d '{"status":"Acknowledged","reviewedBy":"E2E Supervisor"}' >/dev/null \
    || fail "executive alert acknowledgement failed"
  pass "executive alert acknowledged"
fi
pass "executive overview, intelligence history and PDF report verified ($(wc -c < "$m4_pdf" | tr -d ' ') bytes)"

step "15b. Module 8 — heatmap, zones, mitigation, notifications and inspections"
heatmap="$(curl -fsS "$BASE_URL/dashboard/risk-heatmap?siteId=$SITE_ID")"
[[ "$(json_get "$heatmap" "len(d['inherent']['cells'])")" -ge 1 ]] || fail "risk heatmap has no cells"
[[ "$(json_get "$heatmap" "len(d['residual']['cells'])")" -ge 1 ]] || fail "residual heatmap has no cells"
zone_map="$(curl -fsS "$BASE_URL/dashboard/zones?siteId=$SITE_ID")"
[[ "$(json_get "$zone_map" "len(d['zones'])")" -ge 1 ]] || fail "zone risk map has no zones"
recs="$(curl -fsS "$BASE_URL/dashboard/recommendations?siteId=$SITE_ID")"
[[ "$(json_get "$recs" "'recommendations' in d and 'summary' in d")" == "True" ]] || fail "recommendations response is malformed"
tasks="$(curl -fsS "$BASE_URL/mitigation/tasks?siteId=$SITE_ID")"
[[ "$(json_get "$tasks" "'items' in d")" == "True" ]] || fail "mitigation task list is malformed"
mit_summary="$(curl -fsS "$BASE_URL/mitigation/summary?siteId=$SITE_ID")"
[[ "$(json_get "$mit_summary" "'closureRate' in d and 'byPriority' in d")" == "True" ]] || fail "mitigation summary is malformed"
notif_config="$(curl -fsS "$BASE_URL/notifications/config")"
[[ "$(json_get "$notif_config" "len(d['channels'])")" == "4" ]] || fail "notification config is missing channels"
notif_summary="$(curl -fsS "$BASE_URL/notifications/summary?siteId=$SITE_ID")"
[[ "$(json_get "$notif_summary" "'sent' in d and 'skipped' in d and 'failed' in d")" == "True" ]] || fail "notification summary is malformed"
behavior="$(curl -fsS "$BASE_URL/safety/behavior?siteId=$SITE_ID")"
[[ "$(json_get "$behavior" "'flags' in d and 'byZone' in d")" == "True" ]] || fail "behaviour analytics response is malformed"
inspection_summary="$(curl -fsS "$BASE_URL/compliance/inspections/summary?siteId=$SITE_ID")"
[[ "$(json_get "$inspection_summary" "'overdue' in d and 'completed' in d")" == "True" ]] || fail "inspection summary is malformed"
pass "heatmap, zones, recommendations, mitigation register, notification log, behaviour analytics and inspection register verified"

step "16. Site cascade delete removes safety, M3 and M4 data too"
if [[ "$KEEP" == "1" ]]; then
  pass "KEEP=1 — site $SITE_ID left in place"
else
  curl -fsS -X DELETE "$BASE_URL/sites/$SITE_ID" >/dev/null || fail "cascade delete failed"
  remaining="$(curl -fsS "$BASE_URL/hazards?siteId=$SITE_ID")"
  remaining_safety="$(curl -fsS "$BASE_URL/safety/assessments?siteId=$SITE_ID")"
  remaining_alerts="$(curl -fsS "$BASE_URL/safety/alerts?siteId=$SITE_ID")"
  remaining_workers="$(curl -fsS "$BASE_URL/safety/workers?siteId=$SITE_ID")"
  remaining_incidents="$(curl -fsS "$BASE_URL/compliance/incidents?siteId=$SITE_ID")"
  remaining_checks="$(curl -fsS "$BASE_URL/compliance/checks?siteId=$SITE_ID")"
  remaining_policies="$(curl -fsS "$BASE_URL/compliance/policies?siteId=$SITE_ID")"
  remaining_documents="$(curl -fsS "$BASE_URL/compliance/documents?siteId=$SITE_ID")"
  remaining_reports="$(curl -fsS "$BASE_URL/reports?siteId=$SITE_ID")"
  remaining_workflows="$(curl -fsS "$BASE_URL/executive/workflows?siteId=$SITE_ID")"
  remaining_notifications="$(curl -fsS "$BASE_URL/notifications?siteId=$SITE_ID")"
  remaining_tasks="$(curl -fsS "$BASE_URL/mitigation/tasks?siteId=$SITE_ID")"
  remaining_attendance="$(curl -fsS "$BASE_URL/safety/attendance?siteId=$SITE_ID")"
  remaining_inspections="$(curl -fsS "$BASE_URL/compliance/inspections?siteId=$SITE_ID")"
  exec_status="$(curl -sS -o /dev/null -w '%{http_code}' "$BASE_URL/executive/overview?siteId=$SITE_ID")"
  [[ "$(json_get "$remaining" "d['total']")" == "0" ]] || fail "hazards survived site deletion"
  [[ "$(json_get "$remaining_safety" "d['total']")" == "0" ]] || fail "assessments survived site deletion"
  [[ "$(json_get "$remaining_alerts" "d['total']")" == "0" ]] || fail "alerts survived site deletion"
  [[ "$(json_get "$remaining_workers" "len(d)")" == "0" ]] || fail "workers survived site deletion"
  [[ "$(json_get "$remaining_incidents" "d['total']")" == "0" ]] || fail "incidents survived site deletion"
  [[ "$(json_get "$remaining_checks" "d['total']")" == "0" ]] || fail "compliance checks survived site deletion"
  [[ "$(json_get "$remaining_policies" "len(d)")" == "0" ]] || fail "insurance policies survived site deletion"
  [[ "$(json_get "$remaining_documents" "len(d)")" == "0" ]] || fail "insurance documents survived site deletion"
  [[ "$(json_get "$remaining_reports" "d['total']")" == "0" ]] || fail "project reports survived site deletion"
  [[ "$(json_get "$remaining_workflows" "d['total']")" == "0" ]] || fail "workflow runs survived site deletion"
  [[ "$(json_get "$remaining_notifications" "d['total']")" == "0" ]] || fail "notifications survived site deletion"
  [[ "$(json_get "$remaining_tasks" "len(d['items'])")" == "0" ]] || fail "mitigation tasks survived site deletion"
  [[ "$(json_get "$remaining_attendance" "d['total']")" == "0" ]] || fail "attendance survived site deletion"
  [[ "$(json_get "$remaining_inspections" "d['total']")" == "0" ]] || fail "inspections survived site deletion"
  [[ "$exec_status" == "404" ]] || fail "executive overview still resolves after site deletion (HTTP $exec_status)"
  pass "site, images, hazards, safety, M3 and M4 records removed"
fi

printf '\n\033[32mE2E PASSED\033[0m — upload → AI → agents → Mongo → safety → compliance & insurance → intelligence → reports.\n'
