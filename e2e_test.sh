#!/usr/bin/env bash
# End-to-end M3 check:
# site -> upload -> YOLO -> Site Risk + Safety Agents -> Mongo -> analytics -> review
#      -> Compliance Agent + Insurance Agent -> report.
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
  -d "{\"name\":\"E2E M3 Site $(date +%s)\",\"location\":\"Hyderabad\",\"description\":\"Automated M3 E2E run\"}")"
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

step "15. Site cascade delete removes safety and M3 data too"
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
  [[ "$(json_get "$remaining" "d['total']")" == "0" ]] || fail "hazards survived site deletion"
  [[ "$(json_get "$remaining_safety" "d['total']")" == "0" ]] || fail "assessments survived site deletion"
  [[ "$(json_get "$remaining_alerts" "d['total']")" == "0" ]] || fail "alerts survived site deletion"
  [[ "$(json_get "$remaining_workers" "len(d)")" == "0" ]] || fail "workers survived site deletion"
  [[ "$(json_get "$remaining_incidents" "d['total']")" == "0" ]] || fail "incidents survived site deletion"
  [[ "$(json_get "$remaining_checks" "d['total']")" == "0" ]] || fail "compliance checks survived site deletion"
  [[ "$(json_get "$remaining_policies" "len(d)")" == "0" ]] || fail "insurance policies survived site deletion"
  [[ "$(json_get "$remaining_documents" "len(d)")" == "0" ]] || fail "insurance documents survived site deletion"
  pass "site, images, hazards, safety records, incidents, insurance documents and compliance findings removed"
fi

printf '\n\033[32mE2E PASSED\033[0m — upload → AI → agents → Mongo → safety analytics → compliance & insurance.\n'
