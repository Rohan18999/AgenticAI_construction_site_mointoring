import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  confirmInsuranceExtraction,
  createIncident,
  createInspection,
  createInsurancePolicy,
  deleteInsuranceDocument,
  deleteInsurancePolicy,
  discardInsuranceDocument,
  downloadComplianceReport,
  errorMessage,
  getComplianceAssessment,
  getComplianceHistory,
  getComplianceOverview,
  getInspectionSummary,
  getInspections,
  getInsuranceDocument,
  getInsuranceDocuments,
  getSites,
  insuranceDocumentUrl,
  resolveComplianceCheck,
  runComplianceAssessment,
  updateIncident,
  updateInspection,
  updateInsurancePolicy,
  uploadInsuranceDocument,
} from '../services/api.js';
import StatCard from '../components/StatCard.jsx';
import { RiskBadge, StatusBadge } from '../components/Badges.jsx';
import { EmptyBlock, ErrorBlock, LoadingBlock, PageHeader } from '../components/Feedback.jsx';
import Icon from '../components/Icon.jsx';

const TOOLTIP_STYLE = {
  borderRadius: 10,
  border: '1px solid #e2e8f0',
  boxShadow: '0 8px 24px rgba(15, 23, 42, 0.12)',
  fontSize: 12,
};

const CATEGORY_COLORS = {
  safety: '#2563eb',
  building: '#7c3aed',
  environmental: '#0891b2',
  insurance: '#ca8a04',
};

const SEVERITIES = ['Critical', 'High', 'Medium', 'Low'];

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatPolicyDate(value) {
  if (!value) return 'Not recorded';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return 'Not recorded';
  return date.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    timeZone: 'UTC',
  });
}

function dateInput(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toISOString().slice(0, 10);
}

function policyDateKey(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toISOString().slice(0, 10);
}

function todayDateKey() {
  return new Date().toISOString().slice(0, 10);
}

function policyStatus(policy) {
  if (!policy) return 'Missing';
  const today = todayDateKey();
  const validFrom = policyDateKey(policy.validFrom);
  const validTo = policyDateKey(policy.validTo);
  if (validTo && validTo < today) return 'Expired';
  if (validFrom && validFrom > today) return 'Upcoming';
  return 'Active';
}

function policyCoverage(policy) {
  if (!policy || policy.coverageLimit == null) return 'Not recorded';
  const amount = money(policy.coverageLimit, '');
  return policy.currency ? `${amount} ${policy.currency}` : amount;
}

function money(value, currency) {
  if (value == null || value === '') return 'Not recorded';
  const number = Number(value);
  if (!Number.isFinite(number)) return 'Not recorded';
  try {
    return new Intl.NumberFormat(undefined, {
      style: currency ? 'currency' : 'decimal',
      currency: currency || undefined,
      maximumFractionDigits: 0,
    }).format(number);
  } catch {
    return `${currency ? `${currency} ` : ''}${number.toLocaleString()}`;
  }
}

function statusTone(status) {
  if (status === 'Compliant') return 'ok';
  if (status === 'Non-compliant') return 'critical';
  return 'default';
}

function emptyIncidentForm() {
  return {
    incidentType: '',
    severity: 'Medium',
    occurredAt: new Date().toISOString().slice(0, 10),
    reportedBy: '',
    description: '',
  };
}

function emptyInspectionForm() {
  return {
    type: 'Routine',
    title: '',
    scheduledFor: new Date().toISOString().slice(0, 10),
    inspector: '',
    zone: '',
  };
}

function emptyPolicyForm() {
  return {
    insurer: '',
    policyName: '',
    policyNumber: '',
    policyType: '',
    coverageLimit: '',
    currency: '',
    validFrom: '',
    validTo: '',
    insuredParty: '',
    projectDetails: '',
    coverageConditions: '',
    exclusions: '',
    otherInfo: '',
    notes: '',
  };
}

const REVIEW_FIELD_LABELS = {
  insurer: 'Insurance provider',
  policyName: 'Policy name',
  policyNumber: 'Policy number',
  policyType: 'Policy type',
  coverageLimit: 'Coverage amount',
  currency: 'Currency',
  validFrom: 'Policy start date',
  validTo: 'Policy expiry date',
  insuredParty: 'Insured party',
  projectDetails: 'Project or site details',
  coverageConditions: 'Coverage conditions',
  exclusions: 'Exclusions and limitations',
  otherInfo: 'Other policy information',
};

const REVIEW_INPUTS = [
  { key: 'insurer', label: 'Insurance provider', maxLength: 160 },
  { key: 'policyName', label: 'Policy name', maxLength: 160 },
  { key: 'policyNumber', label: 'Policy number', maxLength: 120 },
  { key: 'policyType', label: 'Policy type', maxLength: 120 },
  { key: 'coverageLimit', label: 'Coverage amount', type: 'number' },
  { key: 'currency', label: 'Currency', maxLength: 8 },
  { key: 'validFrom', label: 'Valid from', type: 'date' },
  { key: 'validTo', label: 'Valid to', type: 'date' },
  { key: 'insuredParty', label: 'Insured party', maxLength: 200 },
  { key: 'projectDetails', label: 'Project or site details', maxLength: 500 },
];

function reviewPolicyFromExtraction(policy = {}) {
  return {
    insurer: policy.insurer || '',
    policyName: policy.policyName || '',
    policyNumber: policy.policyNumber || '',
    policyType: policy.policyType || '',
    coverageLimit: policy.coverageLimit ?? '',
    currency: policy.currency || '',
    validFrom: dateInput(policy.validFrom),
    validTo: dateInput(policy.validTo),
    insuredParty: policy.insuredParty || '',
    projectDetails: policy.projectDetails || '',
    coverageConditions: policy.coverageConditions || '',
    exclusions: policy.exclusions || '',
    otherInfo: policy.otherInfo || '',
    notes: '',
    sourcePages: policy.sourcePages || [],
    sourceText: policy.sourceText || '',
    fieldEvidence: policy.fieldEvidence || [],
    missingFields: policy.missingFields || [],
    extractionNotes: policy.extractionNotes || [],
  };
}

function reviewMissingFields(policy = {}) {
  return Object.entries(REVIEW_FIELD_LABELS)
    .filter(([key]) => {
      const value = policy[key];
      return value === undefined || value === null || String(value).trim() === '';
    })
    .map(([, label]) => label);
}

export default function Compliance() {
  const [sites, setSites] = useState([]);
  const [siteId, setSiteId] = useState('');
  const [overview, setOverview] = useState(null);
  const [history, setHistory] = useState([]);
  const [incidentForm, setIncidentForm] = useState(emptyIncidentForm);
  const [inspections, setInspections] = useState([]);
  const [inspectionSummary, setInspectionSummary] = useState(null);
  const [inspectionForm, setInspectionForm] = useState(emptyInspectionForm);
  const [policyForm, setPolicyForm] = useState(emptyPolicyForm);
  const [policyFormOpen, setPolicyFormOpen] = useState(false);
  const [editingPolicyId, setEditingPolicyId] = useState('');
  const [documents, setDocuments] = useState([]);
  const [reviewDocument, setReviewDocument] = useState(null);
  const [reviewPolicies, setReviewPolicies] = useState([]);
  const [assessmentDetail, setAssessmentDetail] = useState(null);
  const [detailBusy, setDetailBusy] = useState('');
  const [detailError, setDetailError] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const policyFormSite = useRef(null);
  const policyFileInput = useRef(null);

  const load = useCallback(async (selectedSite) => {
    if (!selectedSite) {
      setOverview(null);
      setHistory([]);
      setDocuments([]);
      setInspections([]);
      setInspectionSummary(null);
      setPolicyForm(emptyPolicyForm());
      setPolicyFormOpen(false);
      setEditingPolicyId('');
      setReviewDocument(null);
      setReviewPolicies([]);
      setAssessmentDetail(null);
      setDetailError('');
      policyFormSite.current = null;
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    setAssessmentDetail(null);
    setDetailError('');
    try {
      const [overviewData, historyData, documentData, inspectionData, inspectionSummaryData] =
        await Promise.all([
          getComplianceOverview(selectedSite),
          getComplianceHistory(selectedSite, 8),
          getInsuranceDocuments(selectedSite).catch(() => []),
          getInspections(selectedSite, { limit: 50 }).catch(() => ({ items: [] })),
          getInspectionSummary(selectedSite).catch(() => null),
        ]);
      setOverview(overviewData);
      setHistory(historyData || []);
      setDocuments(documentData || []);
      setInspections(inspectionData?.items || []);
      setInspectionSummary(inspectionSummaryData);
      // The policy form is a data-entry form, not a read-only view of the
      // stored record. Clear it when the site changes so a draft cannot be
      // submitted against another site. Reloading the same site after an
      // assessment must not restore the policy that was just saved.
      if (policyFormSite.current !== selectedSite) {
        policyFormSite.current = selectedSite;
        setPolicyForm(emptyPolicyForm());
        setPolicyFormOpen(false);
        setEditingPolicyId('');
        setReviewDocument(null);
        setReviewPolicies([]);
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const list = await getSites();
        if (!active) return;
        setSites(list);
        if (list.length) {
          setSiteId(list[0]._id);
          await load(list[0]._id);
        } else {
          setLoading(false);
        }
      } catch (err) {
        if (!active) return;
        setError(errorMessage(err));
        setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [load]);

  async function changeSite(event) {
    const value = event.target.value;
    setSiteId(value);
    setNotice('');
    await load(value);
  }

  async function runAssessment() {
    if (!siteId) {
      setError('Select a site before running an assessment.');
      return;
    }
    setBusy('assess');
    setError('');
    setNotice('');
    try {
      const result = await runComplianceAssessment(siteId, 'Supervisor');
      setNotice(
        `Assessment completed: ${result.checks.length} requirements checked, ${result.assessment.openViolations} open violation(s).`,
      );
      await load(siteId);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  }

  async function resolveViolation(check) {
    setBusy(check._id);
    setError('');
    setNotice('');
    try {
      await resolveComplianceCheck(check._id, { resolvedBy: 'Supervisor' });
      setNotice(`Marked resolved: ${check.requirementName}`);
      await load(siteId);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  }

  async function downloadReport() {
    if (!siteId) return;
    setBusy('report');
    setError('');
    setNotice('');
    try {
      const { blob, filename } = await downloadComplianceReport(siteId);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setNotice(`Report generated: ${filename}`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  }

  async function logIncident(event) {
    event.preventDefault();
    if (!siteId) {
      setError('Select a site before logging an incident.');
      return;
    }
    if (!incidentForm.incidentType.trim()) {
      setError('Enter an incident type.');
      return;
    }
    setBusy('incident');
    setError('');
    setNotice('');
    try {
      await createIncident({
        siteId,
        incidentType: incidentForm.incidentType.trim(),
        severity: incidentForm.severity,
        occurredAt: incidentForm.occurredAt
          ? new Date(incidentForm.occurredAt).toISOString()
          : undefined,
        reportedBy: incidentForm.reportedBy.trim(),
        description: incidentForm.description.trim(),
      });
      setIncidentForm(emptyIncidentForm());
      setNotice('Incident recorded. Run the assessment to refresh compliance and insurance results.');
      await load(siteId);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  }

  async function closeIncident(incident) {
    setBusy(incident._id);
    setError('');
    setNotice('');
    try {
      await updateIncident(incident._id, { status: 'Closed', closedBy: 'Supervisor' });
      setNotice(`Incident closed: ${incident.incidentType}`);
      await load(siteId);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  }

  async function scheduleInspection(event) {
    event.preventDefault();
    if (!siteId) {
      setError('Select a site before scheduling an inspection.');
      return;
    }
    if (!inspectionForm.title.trim()) {
      setError('Enter an inspection title.');
      return;
    }
    setBusy('inspection');
    setError('');
    setNotice('');
    try {
      await createInspection({
        siteId,
        type: inspectionForm.type,
        title: inspectionForm.title.trim(),
        scheduledFor: new Date(inspectionForm.scheduledFor).toISOString(),
        inspector: inspectionForm.inspector.trim(),
        zone: inspectionForm.zone || 'Site-wide',
        createdBy: 'Supervisor',
      });
      setInspectionForm(emptyInspectionForm());
      setNotice('Inspection scheduled. It becomes evidence once completed.');
      await load(siteId);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  }

  async function completeInspection(inspection) {
    setBusy(`inspection-${inspection._id}`);
    setError('');
    setNotice('');
    try {
      await updateInspection(inspection._id, {
        status: 'Completed',
        findings: inspection.findings || 'Inspection completed from the compliance register.',
      });
      setNotice(`Inspection completed: ${inspection.title}`);
      await load(siteId);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  }

  async function savePolicy(event) {
    event.preventDefault();
    if (!siteId) {
      setError('Select a site before saving a policy.');
      return;
    }
    setBusy('policy');
    setError('');
    setNotice('');
    try {
      const payload = {
        siteId,
        insurer: policyForm.insurer.trim(),
        policyName: policyForm.policyName.trim(),
        policyNumber: policyForm.policyNumber.trim(),
        policyType: policyForm.policyType.trim(),
        coverageLimit:
          policyForm.coverageLimit === '' ? null : Number(policyForm.coverageLimit),
        currency: policyForm.currency.trim(),
        validFrom: policyForm.validFrom || null,
        validTo: policyForm.validTo || null,
        insuredParty: policyForm.insuredParty.trim(),
        projectDetails: policyForm.projectDetails.trim(),
        coverageConditions: policyForm.coverageConditions.trim(),
        exclusions: policyForm.exclusions.trim(),
        otherInfo: policyForm.otherInfo.trim(),
        notes: policyForm.notes.trim(),
      };
      if (editingPolicyId) {
        await updateInsurancePolicy(editingPolicyId, payload);
        setNotice('Policy record updated. Re-run the assessment to apply it.');
      } else {
        await createInsurancePolicy(payload);
        setNotice('Policy record added. Re-run the assessment to apply it.');
      }
      await load(siteId);
      setPolicyForm(emptyPolicyForm());
      setPolicyFormOpen(false);
      setEditingPolicyId('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  }

  function startAddPolicy() {
    setError('');
    setNotice('');
    setPolicyForm(emptyPolicyForm());
    setEditingPolicyId('');
    setPolicyFormOpen(true);
  }

  function startEditPolicy(policy = overview?.policy) {
    if (!policy) {
      startAddPolicy();
      return;
    }
    setError('');
    setNotice('');
    setPolicyForm({
      insurer: policy.insurer || '',
      policyName: policy.policyName || '',
      policyNumber: policy.policyNumber || '',
      policyType: policy.policyType || '',
      coverageLimit: policy.coverageLimit ?? '',
      currency: policy.currency || '',
      validFrom: dateInput(policy.validFrom),
      validTo: dateInput(policy.validTo),
      insuredParty: policy.insuredParty || '',
      projectDetails: policy.projectDetails || '',
      coverageConditions: policy.coverageConditions || '',
      exclusions: policy.exclusions || '',
      otherInfo: policy.otherInfo || '',
      notes: policy.notes || '',
    });
    setEditingPolicyId(String(policy._id || ''));
    setPolicyFormOpen(true);
  }

  function cancelPolicyEdit() {
    setPolicyFormOpen(false);
    setPolicyForm(emptyPolicyForm());
    setEditingPolicyId('');
  }

  async function removePolicy(policy) {
    if (!siteId || !policy?._id) return;
    setBusy(`policy-${policy._id}`);
    setError('');
    setNotice('');
    try {
      await deleteInsurancePolicy(policy._id, siteId);
      setNotice('Policy record removed. Re-run the assessment to refresh the result.');
      if (editingPolicyId === String(policy._id)) cancelPolicyEdit();
      await load(siteId);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  }

  async function uploadPolicyPdf(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !siteId) return;
    setBusy('upload');
    setError('');
    setNotice('');
    try {
      const document = await uploadInsuranceDocument(siteId, file);
      setNotice(
        document.policyCount
          ? `PDF processed: ${document.policyCount} policy candidate(s) ready for review.`
          : 'PDF processed. Review the extracted fields before confirming.',
      );
      await load(siteId);
      if (document.status === 'Requires Review') {
        const detail = await getInsuranceDocument(document._id, siteId);
        setReviewDocument(detail);
        setReviewPolicies((detail.policies || []).map(reviewPolicyFromExtraction));
      }
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  }

  async function startDocumentReview(document) {
    if (!document?._id) return;
    setBusy(`document-${document._id}`);
    setError('');
    setNotice('');
    try {
      const detail = await getInsuranceDocument(document._id, siteId);
      setReviewDocument(detail);
      setReviewPolicies((detail.policies || []).map(reviewPolicyFromExtraction));
      setPolicyFormOpen(false);
      setEditingPolicyId('');
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  }

  function updateReviewPolicy(index, field, value) {
    setReviewPolicies((prev) =>
      prev.map((policy, policyIndex) =>
        policyIndex === index ? { ...policy, [field]: value } : policy,
      ),
    );
  }

  function cancelReview() {
    setReviewDocument(null);
    setReviewPolicies([]);
  }

  async function confirmReview(event) {
    event.preventDefault();
    if (!reviewDocument?._id || !siteId) return;
    setBusy('confirm-document');
    setError('');
    setNotice('');
    try {
      const result = await confirmInsuranceExtraction(reviewDocument._id, siteId, {
        reviewedBy: 'Supervisor',
        policies: reviewPolicies.map((policy) => ({
          ...policy,
          coverageLimit:
            policy.coverageLimit === '' ? null : Number(policy.coverageLimit),
        })),
      });
      setNotice(
        `Confirmed ${result.policies.length} ${
          result.policies.length === 1 ? 'policy' : 'policies'
        }. Re-run the assessment to apply them.`,
      );
      cancelReview();
      await load(siteId);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  }

  async function discardDocument(document) {
    if (!document?._id || !siteId) return;
    setBusy(`document-${document._id}`);
    setError('');
    setNotice('');
    try {
      await discardInsuranceDocument(document._id, siteId);
      if (reviewDocument?._id === document._id) cancelReview();
      setNotice('Extracted policies discarded. No policy record was created.');
      await load(siteId);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  }

  async function removeDocument(document) {
    if (!document?._id || !siteId) return;
    setBusy(`document-${document._id}`);
    setError('');
    setNotice('');
    try {
      await deleteInsuranceDocument(document._id, siteId);
      if (reviewDocument?._id === document._id) cancelReview();
      setNotice('Insurance PDF removed. Confirmed policy records were kept.');
      await load(siteId);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  }

  async function viewAssessmentDetail(item) {
    if (!item?._id) return;
    setDetailBusy(item._id);
    setDetailError('');
    try {
      const detail = await getComplianceAssessment(item._id);
      setAssessmentDetail(detail);
    } catch (err) {
      setDetailError(errorMessage(err));
    } finally {
      setDetailBusy('');
    }
  }

  function closeAssessmentDetail() {
    setAssessmentDetail(null);
    setDetailError('');
  }

  if (loading) return <LoadingBlock label="Loading compliance intelligence…" />;

  const assessment = overview?.assessment || null;
  const checks = overview?.checks || [];
  const insurance = overview?.insurance || null;
  const policy = overview?.policy || null;
  const policies = overview?.policies || (policy ? [policy] : []);
  const primaryPolicyId = overview?.primaryPolicyId || policy?._id || '';
  const pendingDocuments = documents.filter(
    (document) => document.status === 'Requires Review',
  );
  const categories = overview?.categories || [];
  const incidents = overview?.incidents || [];
  const kpis = overview?.kpis || {};
  const violations = checks.filter((check) => check.status === 'Non-compliant');

  return (
    <div>
      <PageHeader
        eyebrow="Milestone 3"
        title="Compliance & insurance"
        description="Evidence-based regulatory validation, insurance exposure scoring and audit-ready reporting built from the hazards, PPE records and incidents already on file."
        actions={
          <>
            <select
              className="select"
              value={siteId}
              onChange={changeSite}
              aria-label="Choose compliance site"
            >
              {sites.length === 0 ? <option value="">No sites</option> : null}
              {sites.map((site) => (
                <option key={site._id} value={site._id}>
                  {site.name}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn btn-primary"
              onClick={runAssessment}
              disabled={!siteId || busy === 'assess'}
            >
              <Icon name="play" size={15} />
              {busy === 'assess' ? 'Assessing…' : 'Run assessment'}
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              onClick={downloadReport}
              disabled={!assessment || busy === 'report'}
            >
              <Icon name="fileText" size={15} />
              Download report
            </button>
          </>
        }
      />

      {error ? <ErrorBlock message={error} onRetry={() => load(siteId)} /> : null}
      {notice ? (
        <p className="notice" role="status">
          {notice}
        </p>
      ) : null}

      {!assessment ? (
        <EmptyBlock
          title="No compliance assessment yet"
          action={
            <button
              type="button"
              className="btn btn-primary"
              onClick={runAssessment}
              disabled={!siteId || busy === 'assess'}
            >
              <Icon name="play" size={15} />
              Run the first assessment
            </button>
          }
        >
          The Compliance Agent will evaluate every requirement against the hazards, PPE observations,
          incidents and policy records on file. The Insurance Agent will then score exposure from the
          same evidence.
        </EmptyBlock>
      ) : (
        <>
          <div className="stat-grid">
            <StatCard
              testId="stat-compliance-score"
              label="Compliance score"
              value={kpis.complianceScore == null ? '—' : `${kpis.complianceScore}%`}
              hint={
                kpis.complianceScore == null
                  ? 'No requirement could be verified yet'
                  : 'Verified requirements only'
              }
              tone={statusTone(
                kpis.complianceScore == null
                  ? 'Pending'
                  : kpis.complianceScore >= 80
                    ? 'Compliant'
                    : 'Non-compliant',
              )}
              icon="shield"
            />
            <StatCard
              testId="stat-open-violations"
              label="Open violations"
              value={kpis.openViolations ?? 0}
              hint={`${violations.length} non-compliant finding(s) in this run`}
              tone={kpis.openViolations > 0 ? 'critical' : 'ok'}
              icon="alert"
            />
            <StatCard
              testId="stat-insurance-risk"
              label="Insurance risk score"
              value={kpis.insuranceRiskScore == null ? '—' : `${kpis.insuranceRiskScore}/100`}
              hint={insurance ? `${insurance.riskLevel} exposure · claim risk ${insurance.claimRisk}` : 'Not assessed'}
              tone={
                insurance?.riskLevel === 'High'
                  ? 'critical'
                  : insurance?.riskLevel === 'Medium'
                    ? 'warning'
                    : 'ok'
              }
              icon="activity"
            />
            <StatCard
              testId="stat-audit-readiness"
              label="Audit readiness"
              value={`${kpis.auditReadiness ?? 0}%`}
              hint="Applicable requirements backed by evidence"
              tone={(kpis.auditReadiness ?? 0) >= 80 ? 'ok' : 'warning'}
              icon="check"
            />
          </div>

          <div className="panel-grid two">
            <div className="panel">
              <div className="panel-heading">
                <div>
                  <div className="panel-title">Compliance status by category</div>
                  <p className="panel-note">
                    Weighted results across {checks.length} requirements. Pending requirements are
                    shown but excluded from the score.
                  </p>
                </div>
              </div>
              <div className="chart-wrap">
                <ResponsiveContainer width="100%" height={280}>
                  <BarChart data={categories} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#e8edf5" vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 11 }} interval={0} />
                    <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                    <Tooltip contentStyle={TOOLTIP_STYLE} />
                    <Legend />
                    <Bar dataKey="compliant" name="Compliant" stackId="a" fill="#16a34a" radius={[0, 0, 0, 0]} isAnimationActive={false} />
                    <Bar dataKey="nonCompliant" name="Non-compliant" stackId="a" fill="#dc2626" isAnimationActive={false} />
                    <Bar dataKey="pending" name="Pending" stackId="a" fill="#d97706" isAnimationActive={false} />
                    <Bar dataKey="notApplicable" name="Not applicable" stackId="a" fill="#cbd5e1" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="panel" data-testid="insurance-assessment">
              <div className="panel-heading">
                <div>
                  <div className="panel-title">Insurance exposure</div>
                  <p className="panel-note">
                    Explainable 0–100 exposure model. It never estimates premiums, claim amounts or
                    financial losses.
                  </p>
                </div>
                {insurance ? <RiskBadge level={insurance.riskLevel} /> : null}
              </div>
              {!insurance ? (
                <div className="chart-empty">No insurance assessment has been generated.</div>
              ) : (
                <div className="insurance-body">
                  <div className="insurance-score-row">
                    <div>
                      <span className="insurance-score">{insurance.riskScore}</span>
                      <span className="insurance-score-unit">/100 exposure</span>
                    </div>
                    <div className="insurance-meta">
                      <span>
                        Claim risk <RiskBadge level={insurance.claimRisk} />
                      </span>
                      <span>
                        Highest severity <strong>{insurance.severity}</strong>
                      </span>
                      <span>
                        Incidents <strong>{insurance.incidentSummary?.count ?? 0}</strong>
                        {insurance.incidentSummary?.openCount
                          ? ` (${insurance.incidentSummary.openCount} open)`
                          : ''}
                      </span>
                      <span>
                        Policy <strong>{insurance.coverage?.status || 'Not on file'}</strong>
                      </span>
                    </div>
                  </div>
                  <p className="panel-note">{insurance.exposureSummary}</p>

                  <div className="factor-list">
                    {insurance.factors?.map((factor) => (
                      <div className="factor-row" key={factor.key}>
                        <div className="factor-head">
                          <span>
                            {factor.label} <em>{factor.weight}%</em>
                          </span>
                          <strong>{factor.score}</strong>
                        </div>
                        <div className="factor-bar">
                          <span
                            style={{
                              width: `${Math.min(100, Math.max(0, factor.score))}%`,
                              background:
                                factor.score >= 70
                                  ? '#dc2626'
                                  : factor.score >= 40
                                    ? '#d97706'
                                    : '#16a34a',
                            }}
                          />
                        </div>
                        <p className="factor-detail">{factor.detail}</p>
                      </div>
                    ))}
                  </div>

                  <h4 className="mini-heading">Recommended actions</h4>
                  <ul className="recommendation-list">
                    {insurance.recommendations?.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>

                  <h4 className="mini-heading">Claim documentation</h4>
                  {insurance.documentation?.length ? (
                    <ul className="evidence-list">
                      {insurance.documentation.map((item) => (
                        <li key={`${item.type}-${item.refId}-${item.label}`}>
                          {item.path ? <a href={item.path}>{item.label}</a> : item.label}
                          <span>{item.detail}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="panel-note">No source records were available.</p>
                  )}

                  {insurance.dataGaps?.length ? (
                    <div className="data-gaps">
                      <strong>Evidence gaps</strong>
                      <ul>
                        {insurance.dataGaps.map((gap) => (
                          <li key={gap}>{gap}</li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                  <p className="methodology">{insurance.methodology}</p>
                </div>
              )}
            </div>
          </div>

          <div className="panel table-panel">
            <div className="panel-heading">
              <div>
                <div className="panel-title">Compliance assessment details</div>
                <p className="panel-note">
                  {assessment.assessedAt ? `Assessed ${formatDate(assessment.assessedAt)} · ` : ''}
                  {assessment.rulesVersion} · evidence window {assessment.evidenceWindowDays} days
                </p>
              </div>
              <span className="panel-count">{checks.length} checks</span>
            </div>
            <div className="table-scroll">
              <table className="data-table compliance-table" data-testid="compliance-checks-table">
                <thead>
                  <tr>
                    <th>Requirement</th>
                    <th>Category</th>
                    <th>Status</th>
                    <th>Evidence</th>
                    <th>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {checks.map((check) => (
                    <tr key={check._id || check.requirementKey}>
                      <td>
                        <strong>{check.requirementName}</strong>
                        <span className="cell-sub">{check.regulation}</span>
                      </td>
                      <td>
                        <span
                          className="badge category"
                          style={{
                            borderColor: CATEGORY_COLORS[check.category],
                            color: CATEGORY_COLORS[check.category],
                          }}
                        >
                          {check.category}
                        </span>
                      </td>
                      <td>
                        <StatusBadge status={check.status} />
                        {check.status === 'Non-compliant' ? (
                          <span className="cell-sub">Violation: {check.violationStatus}</span>
                        ) : null}
                      </td>
                      <td>
                        {check.evidence?.length ? (
                          <details className="evidence-details">
                            <summary>{check.evidence.length} source record(s)</summary>
                            <ul className="evidence-list">
                              {check.evidence.map((item) => (
                                <li key={`${item.type}-${item.refId}-${item.label}`}>
                                  {item.path ? <a href={item.path}>{item.label}</a> : item.label}
                                  <span>{item.detail}</span>
                                </li>
                              ))}
                            </ul>
                          </details>
                        ) : (
                          <span className="cell-sub">No evidence</span>
                        )}
                        <span className="cell-sub">{check.finding}</span>
                      </td>
                      <td>
                        {check.status === 'Non-compliant' && check.violationStatus === 'Open' ? (
                          <button
                            type="button"
                            className="btn btn-ghost btn-small"
                            onClick={() => resolveViolation(check)}
                            disabled={busy === check._id}
                          >
                            {busy === check._id ? 'Resolving…' : 'Resolve'}
                          </button>
                        ) : (
                          <span className="cell-sub">
                            {check.status === 'Non-compliant'
                              ? check.resolutionNote || 'Resolved'
                              : check.recommendation || '—'}
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      <div className="panel" data-testid="inspection-register">
        <div className="panel-heading">
          <div>
            <div className="panel-title">Inspection register</div>
            <p className="panel-note">
              A completed inspection is direct evidence for the current-inspection requirement. An
              overdue inspection is flagged and notified; it is never auto-completed.
            </p>
          </div>
          <span className="panel-count">
            {inspectionSummary
              ? `${inspectionSummary.completed} completed · ${inspectionSummary.overdue} overdue`
              : 'No register'}
          </span>
        </div>

        <form className="m3-form" onSubmit={scheduleInspection}>
          <div className="m3-form-grid">
            <label>
              Inspection type
              <select
                value={inspectionForm.type}
                onChange={(event) =>
                  setInspectionForm((prev) => ({ ...prev, type: event.target.value }))
                }
              >
                <option>Routine</option>
                <option>Statutory</option>
                <option>Insurance</option>
                <option>Special</option>
              </select>
            </label>
            <label>
              Title
              <input
                value={inspectionForm.title}
                onChange={(event) =>
                  setInspectionForm((prev) => ({ ...prev, title: event.target.value }))
                }
                placeholder="e.g. Monthly scaffold inspection"
                maxLength={200}
              />
            </label>
            <label>
              Scheduled for
              <input
                type="date"
                value={inspectionForm.scheduledFor}
                onChange={(event) =>
                  setInspectionForm((prev) => ({ ...prev, scheduledFor: event.target.value }))
                }
              />
            </label>
            <label>
              Inspector
              <input
                value={inspectionForm.inspector}
                onChange={(event) =>
                  setInspectionForm((prev) => ({ ...prev, inspector: event.target.value }))
                }
                placeholder="Competent person"
                maxLength={120}
              />
            </label>
          </div>
          <div className="form-actions">
            <button
              type="submit"
              className="btn btn-primary"
              disabled={!siteId || busy === 'inspection'}
            >
              {busy === 'inspection' ? 'Saving…' : 'Schedule inspection'}
            </button>
          </div>
        </form>

        {inspections.length ? (
          <div className="table-scroll">
            <table className="data-table compact">
              <thead>
                <tr>
                  <th>Scheduled</th>
                  <th>Title</th>
                  <th>Type</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {inspections.map((inspection) => (
                  <tr key={inspection._id}>
                    <td>{formatDate(inspection.scheduledFor)}</td>
                    <td>
                      <strong>{inspection.title}</strong>
                      <span className="cell-sub">
                        {inspection.inspector || 'Inspector not recorded'}
                        {inspection.completedAt
                          ? ` · completed ${formatDate(inspection.completedAt)}`
                          : ''}
                      </span>
                    </td>
                    <td>{inspection.type}</td>
                    <td>
                      <StatusBadge status={inspection.derivedStatus || inspection.status} />
                    </td>
                    <td>
                      {inspection.derivedStatus !== 'Completed' &&
                      inspection.derivedStatus !== 'Cancelled' ? (
                        <button
                          type="button"
                          className="btn btn-ghost btn-small"
                          onClick={() => completeInspection(inspection)}
                          disabled={busy === `inspection-${inspection._id}`}
                        >
                          Mark complete
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="panel-note">No inspection is recorded for this site.</p>
        )}
      </div>

      <div className="panel-grid two">
        <div className="panel">
          <div className="panel-heading">
            <div>
              <div className="panel-title">Incident register</div>
              <p className="panel-note">
                Incidents are entered by a person. The Insurance Agent uses their severity and
                frequency; it never infers an incident from a detection.
              </p>
            </div>
            <span className="panel-count">{incidents.length} recorded</span>
          </div>

          <form className="m3-form" onSubmit={logIncident}>
            <div className="m3-form-grid">
              <label>
                Incident type
                <input
                  value={incidentForm.incidentType}
                  onChange={(event) =>
                    setIncidentForm((prev) => ({ ...prev, incidentType: event.target.value }))
                  }
                  placeholder="e.g. Fall from height"
                  maxLength={120}
                />
              </label>
              <label>
                Severity
                <select
                  value={incidentForm.severity}
                  onChange={(event) =>
                    setIncidentForm((prev) => ({ ...prev, severity: event.target.value }))
                  }
                >
                  {SEVERITIES.map((severity) => (
                    <option key={severity} value={severity}>
                      {severity}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Occurred on
                <input
                  type="date"
                  value={incidentForm.occurredAt}
                  onChange={(event) =>
                    setIncidentForm((prev) => ({ ...prev, occurredAt: event.target.value }))
                  }
                />
              </label>
              <label>
                Reported by
                <input
                  value={incidentForm.reportedBy}
                  onChange={(event) =>
                    setIncidentForm((prev) => ({ ...prev, reportedBy: event.target.value }))
                  }
                  placeholder="Supervisor name"
                  maxLength={120}
                />
              </label>
            </div>
            <label>
              Description
              <textarea
                value={incidentForm.description}
                onChange={(event) =>
                  setIncidentForm((prev) => ({ ...prev, description: event.target.value }))
                }
                placeholder="What happened, who was involved and what action was taken?"
                maxLength={2000}
              />
            </label>
            <div className="form-actions">
              <button
                type="submit"
                className="btn btn-primary"
                disabled={!siteId || busy === 'incident'}
              >
                {busy === 'incident' ? 'Saving…' : 'Log incident'}
              </button>
            </div>
          </form>

          {incidents.length ? (
            <div className="table-scroll">
              <table className="data-table compact" data-testid="incident-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Type</th>
                    <th>Severity</th>
                    <th>Status</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {incidents.map((incident) => (
                    <tr key={incident._id}>
                      <td>{formatDate(incident.occurredAt)}</td>
                      <td>{incident.incidentType}</td>
                      <td>
                        <RiskBadge level={incident.severity} />
                      </td>
                      <td>
                        <StatusBadge status={incident.status} />
                      </td>
                      <td>
                        {incident.status !== 'Closed' ? (
                          <button
                            type="button"
                            className="btn btn-ghost btn-small"
                            onClick={() => closeIncident(incident)}
                            disabled={busy === incident._id}
                          >
                            Close
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="panel-note">No incidents recorded for this site.</p>
          )}
        </div>

        <div className="panel" data-testid="current-insurance-policy">
          <div className="panel-heading">
            <div>
              <div className="panel-title">Current insurance policies</div>
              <p className="panel-note">
                Add each recorded policy for this site. Coverage limits are shown only when
                entered from the policy document; the platform does not estimate cover.
              </p>
            </div>
            <div className="form-actions">
              <span className="panel-count">
                {policies.length
                  ? `${policies.length} ${policies.length === 1 ? 'policy' : 'policies'}`
                  : 'No policy'}
              </span>
              <input
                ref={policyFileInput}
                type="file"
                accept="application/pdf,.pdf"
                className="visually-hidden"
                onChange={uploadPolicyPdf}
                aria-label="Upload insurance PDF"
              />
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={() => policyFileInput.current?.click()}
                disabled={!siteId || busy === 'upload'}
              >
                <Icon name="upload" size={14} />
                {busy === 'upload' ? 'Reading PDF…' : 'Upload PDF'}
              </button>
              <button
                type="button"
                className="btn btn-primary btn-small"
                onClick={startAddPolicy}
                disabled={!siteId || busy === 'policy'}
              >
                Add policy
              </button>
            </div>
          </div>

          {policies.length ? (
            policies.map((item, index) => {
              const isPrimary =
                (primaryPolicyId && String(item._id) === String(primaryPolicyId)) ||
                (!primaryPolicyId && index === 0);
              return (
                <div
                  className="policy-summary"
                  data-testid={isPrimary ? 'policy-summary' : `policy-summary-${item._id || index}`}
                  key={item._id || index}
                >
                  <div className="policy-summary-head">
                    <div>
                      <div className="policy-summary-title">
                        {item.policyName || item.insurer || 'Insurer not recorded'}
                      </div>
                      <span className="cell-sub">
                        {item.insurer || 'Insurer not recorded'} · Policy{' '}
                        {item.policyNumber || 'number not recorded'}
                        {isPrimary ? ' · Selected for assessment' : ''}
                      </span>
                    </div>
                    <StatusBadge status={item.status || policyStatus(item)} />
                  </div>
                  <dl className="policy-facts">
                    <div>
                      <dt>Policy type</dt>
                      <dd>{item.policyType || 'Not recorded'}</dd>
                    </div>
                    <div>
                      <dt>Policy number</dt>
                      <dd>{item.policyNumber || 'Not recorded'}</dd>
                    </div>
                    <div>
                      <dt>Coverage limit</dt>
                      <dd>{policyCoverage(item)}</dd>
                    </div>
                    <div>
                      <dt>Currency</dt>
                      <dd>{item.currency || 'Not recorded'}</dd>
                    </div>
                    <div>
                      <dt>Valid from</dt>
                      <dd>{formatPolicyDate(item.validFrom)}</dd>
                    </div>
                    <div>
                      <dt>Expires</dt>
                      <dd>{formatPolicyDate(item.validTo)}</dd>
                    </div>
                    {item.insuredParty ? (
                      <div>
                        <dt>Insured party</dt>
                        <dd>{item.insuredParty}</dd>
                      </div>
                    ) : null}
                    {item.projectDetails ? (
                      <div>
                        <dt>Project or site</dt>
                        <dd>{item.projectDetails}</dd>
                      </div>
                    ) : null}
                  </dl>
                  {item.notes ? (
                    <p className="panel-note policy-notes">Notes: {item.notes}</p>
                  ) : null}
                  <div className="form-actions">
                    <button
                      type="button"
                      className="btn btn-ghost btn-small"
                      onClick={() => startEditPolicy(item)}
                      disabled={busy === 'policy'}
                    >
                      Edit policy
                    </button>
                    {item.sourceDocumentId ? (
                      <a
                        className="btn btn-ghost btn-small"
                        href={insuranceDocumentUrl(item.sourceDocumentId, siteId)}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Source PDF
                      </a>
                    ) : null}
                    <button
                      type="button"
                      className="btn btn-ghost btn-small btn-danger"
                      onClick={() => removePolicy(item)}
                      disabled={busy === `policy-${item._id}`}
                    >
                      {busy === `policy-${item._id}` ? 'Removing…' : 'Remove'}
                    </button>
                  </div>
                </div>
              );
            })
          ) : (
            <div className="policy-empty" data-testid="policy-summary">
              <StatusBadge status="Missing" />
              <p className="panel-note">
                No insurance policy is recorded for this site. Add the real policy details so the
                next assessment can evaluate coverage.
              </p>
            </div>
          )}

          {documents.length ? (
            <div className="insurance-documents" data-testid="insurance-documents">
              <h4 className="mini-heading">Uploaded policy documents</h4>
              <p className="panel-note">
                Extracted fields stay unverified until a reviewer confirms them. Confirmed
                policies are the only records the Insurance Agent uses.
              </p>
              {documents.map((document) => (
                <div className="insurance-document-row" key={document._id}>
                  <div className="insurance-document-info">
                    <div className="policy-summary-title">
                      {document.originalName || 'Insurance PDF'}
                    </div>
                    <span className="cell-sub">
                      {document.pageCount
                        ? `${document.pageCount} page(s)`
                        : 'Page count unavailable'}{' '}
                      · {document.policyCount} extracted candidate(s)
                      {document.usedOcr ? ' · OCR used' : ''}
                    </span>
                    {document.status === 'Failed' && document.error ? (
                      <p className="panel-note review-missing">{document.error}</p>
                    ) : null}
                  </div>
                  <StatusBadge status={document.status} />
                  <div className="form-actions">
                    {document.status === 'Requires Review' ? (
                      <button
                        type="button"
                        className="btn btn-primary btn-small"
                        onClick={() => startDocumentReview(document)}
                        disabled={busy === `document-${document._id}`}
                      >
                        {busy === `document-${document._id}` ? 'Loading…' : 'Review'}
                      </button>
                    ) : null}
                    {document.sourceAvailable ? (
                      <a
                        className="btn btn-ghost btn-small"
                        href={insuranceDocumentUrl(document._id, siteId)}
                        target="_blank"
                        rel="noreferrer"
                      >
                        Source PDF
                      </a>
                    ) : null}
                    {document.status === 'Requires Review' ? (
                      <button
                        type="button"
                        className="btn btn-ghost btn-small"
                        onClick={() => discardDocument(document)}
                        disabled={busy === `document-${document._id}`}
                      >
                        Discard
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="btn btn-ghost btn-small btn-danger"
                      onClick={() => removeDocument(document)}
                      disabled={busy === `document-${document._id}`}
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ))}
            </div>
          ) : null}

          {reviewDocument ? (
            <form
              className="m3-form policy-review"
              onSubmit={confirmReview}
              data-testid="policy-review"
            >
              <div className="panel-heading">
                <div>
                  <h4 className="mini-heading">Review extracted policies</h4>
                  <p className="panel-note">
                    {reviewDocument.originalName || 'Uploaded PDF'} · Nothing is verified until
                    you confirm. Missing fields are listed so they can be entered from the PDF.
                  </p>
                </div>
                <StatusBadge status="Requires Review" />
              </div>

              {reviewPolicies.map((policy, index) => {
                const missing = reviewMissingFields(policy);
                return (
                  <div className="review-policy" key={`review-${index}`}>
                    <div className="policy-summary-head">
                      <div className="policy-summary-title">Extracted policy {index + 1}</div>
                      <StatusBadge status="Requires Review" />
                    </div>
                    {missing.length ? (
                      <p className="panel-note review-missing">
                        Missing or unclear: {missing.join(', ')}
                      </p>
                    ) : (
                      <p className="panel-note review-complete">
                        All key fields have a value. Check them against the source PDF.
                      </p>
                    )}

                    <div className="m3-form-grid">
                      {REVIEW_INPUTS.map((field) => (
                        <label key={field.key}>
                          {field.label}
                          <input
                            type={field.type || 'text'}
                            min={field.type === 'number' ? '0' : undefined}
                            step={field.type === 'number' ? '0.01' : undefined}
                            value={policy[field.key] ?? ''}
                            onChange={(event) =>
                              updateReviewPolicy(index, field.key, event.target.value)
                            }
                            maxLength={field.maxLength}
                          />
                        </label>
                      ))}
                    </div>

                    <label>
                      Coverage conditions
                      <textarea
                        value={policy.coverageConditions}
                        onChange={(event) =>
                          updateReviewPolicy(index, 'coverageConditions', event.target.value)
                        }
                        maxLength={4000}
                      />
                    </label>
                    <label>
                      Exclusions and limitations
                      <textarea
                        value={policy.exclusions}
                        onChange={(event) =>
                          updateReviewPolicy(index, 'exclusions', event.target.value)
                        }
                        maxLength={4000}
                      />
                    </label>
                    <label>
                      Other policy information
                      <textarea
                        value={policy.otherInfo}
                        onChange={(event) =>
                          updateReviewPolicy(index, 'otherInfo', event.target.value)
                        }
                        maxLength={4000}
                      />
                    </label>

                    {policy.extractionNotes?.length ? (
                      <ul className="review-notes">
                        {policy.extractionNotes.map((note) => (
                          <li key={note}>{note}</li>
                        ))}
                      </ul>
                    ) : null}
                    {policy.sourcePages?.length ? (
                      <p className="panel-note">
                        Source page(s): {policy.sourcePages.join(', ')}
                      </p>
                    ) : null}
                    {policy.sourceText ? (
                      <details className="review-source">
                        <summary>Source text from the PDF</summary>
                        <pre>{policy.sourceText}</pre>
                      </details>
                    ) : null}
                  </div>
                );
              })}

              <div className="form-actions">
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={!reviewPolicies.length || busy === 'confirm-document'}
                >
                  {busy === 'confirm-document' ? 'Confirming…' : 'Confirm policies'}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={cancelReview}
                  disabled={busy === 'confirm-document'}
                >
                  Cancel review
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-danger"
                  onClick={() => discardDocument(reviewDocument)}
                  disabled={busy === 'confirm-document'}
                >
                  Discard extraction
                </button>
              </div>
            </form>
          ) : null}

          {policyFormOpen ? (
            <form className="m3-form policy-form" onSubmit={savePolicy}>
              <h4 className="mini-heading">{editingPolicyId ? 'Edit policy' : 'Add policy'}</h4>
              <div className="m3-form-grid">
                <label>
                  Insurer
                  <input
                    value={policyForm.insurer}
                    onChange={(event) =>
                      setPolicyForm((prev) => ({ ...prev, insurer: event.target.value }))
                    }
                    maxLength={160}
                  />
                </label>
                <label>
                  Policy name
                  <input
                    value={policyForm.policyName}
                    onChange={(event) =>
                      setPolicyForm((prev) => ({ ...prev, policyName: event.target.value }))
                    }
                    maxLength={160}
                  />
                </label>
                <label>
                  Policy number
                  <input
                    value={policyForm.policyNumber}
                    onChange={(event) =>
                      setPolicyForm((prev) => ({ ...prev, policyNumber: event.target.value }))
                    }
                    maxLength={120}
                  />
                </label>
                <label>
                  Policy type
                  <input
                    value={policyForm.policyType}
                    onChange={(event) =>
                      setPolicyForm((prev) => ({ ...prev, policyType: event.target.value }))
                    }
                    maxLength={120}
                    placeholder="e.g. Contractor's All Risk"
                  />
                </label>
                <label>
                  Coverage limit
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={policyForm.coverageLimit}
                    onChange={(event) =>
                      setPolicyForm((prev) => ({ ...prev, coverageLimit: event.target.value }))
                    }
                    placeholder="From the policy document"
                  />
                </label>
                <label>
                  Currency
                  <input
                    value={policyForm.currency}
                    onChange={(event) =>
                      setPolicyForm((prev) => ({ ...prev, currency: event.target.value }))
                    }
                    maxLength={8}
                    placeholder="e.g. INR"
                  />
                </label>
                <label>
                  Valid from
                  <input
                    type="date"
                    value={policyForm.validFrom}
                    onChange={(event) =>
                      setPolicyForm((prev) => ({ ...prev, validFrom: event.target.value }))
                    }
                  />
                </label>
                <label>
                  Valid to
                  <input
                    type="date"
                    value={policyForm.validTo}
                    onChange={(event) =>
                      setPolicyForm((prev) => ({ ...prev, validTo: event.target.value }))
                    }
                  />
                </label>
                <label>
                  Insured party
                  <input
                    value={policyForm.insuredParty}
                    onChange={(event) =>
                      setPolicyForm((prev) => ({ ...prev, insuredParty: event.target.value }))
                    }
                    maxLength={200}
                  />
                </label>
                <label>
                  Project or site details
                  <input
                    value={policyForm.projectDetails}
                    onChange={(event) =>
                      setPolicyForm((prev) => ({ ...prev, projectDetails: event.target.value }))
                    }
                    maxLength={500}
                  />
                </label>
              </div>
              <label>
                Coverage conditions
                <textarea
                  value={policyForm.coverageConditions}
                  onChange={(event) =>
                    setPolicyForm((prev) => ({ ...prev, coverageConditions: event.target.value }))
                  }
                  maxLength={4000}
                  placeholder="Scope of cover or insuring clauses from the policy."
                />
              </label>
              <label>
                Exclusions and limitations
                <textarea
                  value={policyForm.exclusions}
                  onChange={(event) =>
                    setPolicyForm((prev) => ({ ...prev, exclusions: event.target.value }))
                  }
                  maxLength={4000}
                  placeholder="Excluded risks recorded in the policy document."
                />
              </label>
              <label>
                Other policy information
                <textarea
                  value={policyForm.otherInfo}
                  onChange={(event) =>
                    setPolicyForm((prev) => ({ ...prev, otherInfo: event.target.value }))
                  }
                  maxLength={4000}
                />
              </label>
              <label>
                Policy notes
                <textarea
                  value={policyForm.notes}
                  onChange={(event) =>
                    setPolicyForm((prev) => ({ ...prev, notes: event.target.value }))
                  }
                  maxLength={2000}
                  placeholder="Endorsements or claim contact details."
                />
              </label>
              <div className="form-actions">
                <button
                  type="submit"
                  className="btn btn-primary"
                  disabled={!siteId || busy === 'policy'}
                >
                  {busy === 'policy' ? 'Saving…' : 'Save policy'}
                </button>
                <button
                  type="button"
                  className="btn btn-ghost"
                  onClick={cancelPolicyEdit}
                  disabled={busy === 'policy'}
                >
                  Cancel
                </button>
              </div>
            </form>
          ) : null}
        </div>
      </div>

      <div className="panel table-panel" data-testid="assessment-history">
        <div className="panel-heading">
          <div>
            <div className="panel-title">Assessment history</div>
            <p className="panel-note">
              Historical Compliance and Insurance Agent results, not insurance policies. Each run
              records the exposure score and claim-risk classification at that point in time.
            </p>
          </div>
          <span className="panel-count">{history.length} run(s)</span>
        </div>

        {history.length ? (
          <div className="table-scroll">
            <table className="data-table compact" data-testid="assessment-history-table">
              <thead>
                <tr>
                  <th>Assessed</th>
                  <th>Insurance risk score</th>
                  <th>Risk classification</th>
                  <th>Claim risk</th>
                  <th>Compliance result</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {history.map((item) => (
                  <tr key={item._id}>
                    <td>{formatDate(item.assessedAt)}</td>
                    <td>
                      {item.insurance?.riskScore == null
                        ? '—'
                        : `${item.insurance.riskScore}/100`}
                    </td>
                    <td>
                      {item.insurance?.riskLevel ? (
                        <RiskBadge level={item.insurance.riskLevel} />
                      ) : (
                        '—'
                      )}
                    </td>
                    <td>
                      {item.insurance?.claimRisk ? (
                        <RiskBadge level={item.insurance.claimRisk} />
                      ) : (
                        '—'
                      )}
                    </td>
                    <td>
                      <strong>
                        {item.complianceScore == null
                          ? 'Score not verifiable'
                          : `${item.complianceScore}% compliant`}
                      </strong>
                      <span className="cell-sub">{item.openViolations} open violation(s)</span>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn btn-ghost btn-small"
                        onClick={() => viewAssessmentDetail(item)}
                        disabled={detailBusy === item._id}
                      >
                        {detailBusy === item._id ? 'Loading…' : 'View details'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="panel-note">No previous assessments.</p>
        )}

        {detailError ? <ErrorBlock message={detailError} /> : null}

        {assessmentDetail ? (
          <div className="history-detail" data-testid="assessment-detail">
            <div className="panel-heading">
              <div>
                <div className="panel-title">Assessment details</div>
                <p className="panel-note">
                  Historical run from {formatDate(assessmentDetail.assessment?.assessedAt)}. This
                  is an assessment result, not an insurance policy.
                </p>
              </div>
              <button
                type="button"
                className="btn btn-ghost btn-small"
                onClick={closeAssessmentDetail}
              >
                Close
              </button>
            </div>
            <dl className="policy-facts assessment-facts">
              <div>
                <dt>Compliance score</dt>
                <dd>
                  {assessmentDetail.assessment?.complianceScore == null
                    ? 'Not verifiable'
                    : `${assessmentDetail.assessment.complianceScore}%`}
                </dd>
              </div>
              <div>
                <dt>Audit readiness</dt>
                <dd>{assessmentDetail.assessment?.auditReadiness ?? 0}%</dd>
              </div>
              <div>
                <dt>Open violations</dt>
                <dd>{assessmentDetail.assessment?.openViolations ?? 0}</dd>
              </div>
              <div>
                <dt>Insurance risk score</dt>
                <dd>
                  {assessmentDetail.insurance?.riskScore == null
                    ? '—'
                    : `${assessmentDetail.insurance.riskScore}/100`}
                </dd>
              </div>
              <div>
                <dt>Risk classification</dt>
                <dd>
                  {assessmentDetail.insurance?.riskLevel ? (
                    <RiskBadge level={assessmentDetail.insurance.riskLevel} />
                  ) : (
                    '—'
                  )}
                </dd>
              </div>
              <div>
                <dt>Claim risk</dt>
                <dd>
                  {assessmentDetail.insurance?.claimRisk ? (
                    <RiskBadge level={assessmentDetail.insurance.claimRisk} />
                  ) : (
                    '—'
                  )}
                </dd>
              </div>
            </dl>
            {assessmentDetail.checks?.length ? (
              <div className="table-scroll">
                <table
                  className="data-table compact"
                  data-testid="assessment-detail-checks"
                >
                  <thead>
                    <tr>
                      <th>Requirement</th>
                      <th>Category</th>
                      <th>Status</th>
                      <th>Violation</th>
                    </tr>
                  </thead>
                  <tbody>
                    {assessmentDetail.checks.map((check) => (
                      <tr key={check._id || check.requirementKey}>
                        <td>
                          <strong>{check.requirementName}</strong>
                          <span className="cell-sub">{check.regulation}</span>
                        </td>
                        <td>
                          <span className="badge category">{check.category}</span>
                        </td>
                        <td>
                          <StatusBadge status={check.status} />
                        </td>
                        <td>{check.violationStatus || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="panel-note">No checks were stored for this run.</p>
            )}
          </div>
        ) : null}
      </div>


      {assessment?.dataGaps?.length ? (
        <div className="panel data-gaps-panel">
          <div className="panel-heading">
            <div className="panel-title">Evidence gaps in this assessment</div>
          </div>
          <ul className="recommendation-list">
            {assessment.dataGaps.map((gap) => (
              <li key={gap}>{gap}</li>
            ))}
          </ul>
          <p className="panel-note">
            A compliance score is only calculated from requirements that could be verified.
            Missing records reduce audit readiness rather than being treated as compliant.
          </p>
        </div>
      ) : null}
    </div>
  );
}
