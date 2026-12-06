import {
  alertEvidence,
  hazardEvidence,
  incidentEvidence,
} from '../config/complianceRules.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const RECENT_DAYS = 90;

const SEVERITY_RANK = { Low: 1, Medium: 2, High: 3, Critical: 4 };
const HAZARD_POINTS = { Low: 1, Medium: 2, High: 4, Critical: 7 };
const INCIDENT_POINTS = { Low: 3, Medium: 6, High: 12, Critical: 20 };

const FACTOR_WEIGHTS = {
  hazards: 30,
  incidents: 30,
  ppe: 15,
  compliance: 15,
  coverage: 10,
};

export const INSURANCE_METHODOLOGY =
  'Deterministic 0–100 exposure model: hazards 30%, incidents 30%, PPE compliance 15%, compliance findings 15%, policy status 10%. It does not estimate premiums, claim amounts, coverage limits or financial losses.';

function round1(value) {
  return Math.round(value * 10) / 10;
}

function clampScore(value) {
  return Math.max(0, Math.min(100, round1(value)));
}

function riskBand(score) {
  if (score >= 70) return 'High';
  if (score >= 40) return 'Medium';
  return 'Low';
}

function daysSince(date, now) {
  if (!date) return null;
  return Math.floor((now.getTime() - new Date(date).getTime()) / DAY_MS);
}

function uniqueEvidence(items) {
  const seen = new Set();
  return items.filter((item) => {
    const key = `${item.type}:${item.refId}:${item.label}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function policyDateKey(value) {
  if (!value) return '';
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? '' : date.toISOString().slice(0, 10);
}

function policyDisplayStatus(policy, now) {
  // Policy dates are date-only values; compare UTC calendar days so a policy
  // remains active through its stated expiry date.
  const today = policyDateKey(now);
  const validTo = policyDateKey(policy.validTo);
  const validFrom = policyDateKey(policy.validFrom);
  if (validTo && validTo < today) return 'Expired';
  if (validFrom && validFrom > today) return 'Upcoming';
  return 'Active';
}

function policyEvidence(policy) {
  return {
    type: 'policy',
    refId: String(policy._id),
    label: policy.insurer || policy.policyName || 'Insurance policy',
    detail: [
      policy.policyNumber ? `Policy ${policy.policyNumber}` : 'Policy number not recorded',
      policy.validTo
        ? `valid to ${new Date(policy.validTo).toISOString().slice(0, 10)}`
        : 'no expiry recorded',
    ].join(' · '),
    occurredAt: policy.updatedAt || policy.createdAt || null,
    path: '/compliance',
  };
}

/**
 * Evaluate every confirmed policy on file, not just one record.
 *
 * Legacy `coverage.status` labels are preserved for existing clients. The new
 * `coverage.policies` array and counts expose the full multi-policy picture.
 */
function coverageAssessment(policies, now) {
  const confirmed = policies.filter(
    (policy) => policy && policy.verificationStatus !== 'Requires Review',
  );
  const unreviewed = policies.filter(
    (policy) => policy && policy.verificationStatus === 'Requires Review',
  );

  if (!confirmed.length) {
    return {
      status: 'Not on file',
      score: 35,
      detail:
        'No confirmed policy record has been entered. Exposure is assessed without coverage context; no cover is assumed.',
      evidence: null,
      evidenceList: [],
      policies: [],
      counts: {
        total: 0,
        active: 0,
        upcoming: 0,
        expired: 0,
        incomplete: 0,
        unreviewed: unreviewed.length,
      },
    };
  }

  const records = confirmed.map((policy) => {
    const status = policyDisplayStatus(policy, now);
    const incomplete = !policy.validTo || !policy.insurer || !policy.policyNumber;
    return { policy, status, incomplete };
  });
  const active = records.filter((record) => record.status === 'Active');
  const upcoming = records.filter((record) => record.status === 'Upcoming');
  const expired = records.filter((record) => record.status === 'Expired');
  const incomplete = records.filter((record) => record.incomplete);

  const activeWithExpiry = active.find((record) => record.policy.validTo);
  const activeWithoutExpiry = active.find((record) => !record.policy.validTo);

  let status;
  let score;
  let detail;
  if (activeWithExpiry) {
    status = 'Current';
    score = 0;
    detail = `${active.length} current policy record(s) on file.`;
  } else if (activeWithoutExpiry) {
    status = 'Recorded — validity not stated';
    score = 15;
    detail = 'A policy record exists but no expiry date is recorded.';
  } else if (upcoming.length) {
    status = 'Not yet active';
    score = 25;
    detail = `${upcoming.length} recorded policy record(s) start in the future.`;
  } else {
    status = 'Expired';
    score = 60;
    detail = `${expired.length} recorded policy record(s) have expired.`;
  }

  const primary =
    (activeWithExpiry || activeWithoutExpiry || upcoming[0] || expired[0])?.policy || null;

  const displayPolicies = records.map((record) => ({
    policyId: String(record.policy._id),
    insurer: record.policy.insurer || '',
    policyName: record.policy.policyName || '',
    policyNumber: record.policy.policyNumber || '',
    policyType: record.policy.policyType || '',
    coverageLimit: record.policy.coverageLimit ?? null,
    currency: record.policy.currency || '',
    validFrom: record.policy.validFrom || null,
    validTo: record.policy.validTo || null,
    status: record.status,
    incomplete: record.incomplete,
    hasSourceDocument: Boolean(record.policy.sourceDocumentId),
  }));

  return {
    status,
    score,
    detail,
    evidence: primary ? policyEvidence(primary) : null,
    evidenceList: confirmed.slice(0, 10).map(policyEvidence),
    policies: displayPolicies,
    counts: {
      total: records.length,
      active: active.length,
      upcoming: upcoming.length,
      expired: expired.length,
      incomplete: incomplete.length,
      unreviewed: unreviewed.length,
    },
  };
}

/**
 * The Insurance Agent.
 *
 * Consumes M1 hazards, M2 PPE records and M3 compliance findings. The output is
 * an explainable exposure assessment, never an underwriting decision and never
 * a monetary estimate.
 */
export function runInsuranceAgent(evidence = {}, compliance = {}, options = {}) {
  const now = options.now ? new Date(options.now) : new Date();
  const hazards = evidence.hazards || [];
  const assessments = evidence.assessments || [];
  const alerts = evidence.alerts || [];
  const incidents = evidence.incidents || [];
  const policies =
    Array.isArray(evidence.policies) && evidence.policies.length
      ? evidence.policies
      : evidence.policy
        ? [evidence.policy]
        : [];
  const policy = evidence.policy || policies[0] || null;

  const openHazards = hazards.filter((hazard) =>
    ['Open', 'Acknowledged', 'In Progress'].includes(hazard.status),
  );
  const openAlerts = alerts.filter((alert) => alert.status !== 'Resolved');

  /* ------------------------------------------------------------ hazard load */
  const hazardPoints = openHazards.reduce(
    (sum, hazard) => sum + (HAZARD_POINTS[hazard.riskLevel] || 0),
    0,
  );
  const openHazardByLevel = { Low: 0, Medium: 0, High: 0, Critical: 0 };
  openHazards.forEach((hazard) => {
    openHazardByLevel[hazard.riskLevel] = (openHazardByLevel[hazard.riskLevel] || 0) + 1;
  });
  const hazardScore = clampScore(hazardPoints * 9);

  /* -------------------------------------------------- incidents (frequency) */
  let incidentPoints = 0;
  let recentIncidents = 0;
  const incidentBySeverity = { Low: 0, Medium: 0, High: 0, Critical: 0 };
  incidents.forEach((incident) => {
    incidentBySeverity[incident.severity] =
      (incidentBySeverity[incident.severity] || 0) + 1;
    let points = INCIDENT_POINTS[incident.severity] || 0;
    const age = daysSince(incident.occurredAt || incident.createdAt, now);
    if (age != null && age <= RECENT_DAYS) {
      points *= 1.5;
      recentIncidents += 1;
    }
    incidentPoints += points;
  });
  const incidentScore = clampScore(incidentPoints * 3);
  const openIncidents = incidents.filter((incident) =>
    ['Open', 'Under Review'].includes(incident.status),
  );

  /* --------------------------------------------------------------- PPE load */
  const nonCompliantAssessments = assessments.filter(
    (assessment) => assessment.compliant === false,
  ).length;
  const repeatViolations = assessments.reduce(
    (sum, assessment) =>
      sum +
      (assessment.violations || []).filter(
        (violation) => Number(violation.repeatCount || 1) >= 2,
      ).length,
    0,
  );
  const ppeRate = assessments.length
    ? (nonCompliantAssessments / assessments.length) * 100
    : 0;
  const ppeScore = assessments.length
    ? clampScore(ppeRate + Math.min(20, repeatViolations * 4))
    : 0;

  /* -------------------------------------------------- compliance findings */
  const complianceWeights = compliance.summary?.weights || {
    applicable: 0,
    verified: 0,
    compliant: 0,
    nonCompliant: 0,
    pending: 0,
  };
  const openViolationCount =
    compliance.summary?.openViolations ?? compliance.summary?.counts?.nonCompliant ?? 0;
  const complianceScore = complianceWeights.applicable
    ? clampScore(
        ((complianceWeights.nonCompliant + complianceWeights.pending * 0.5) /
          complianceWeights.applicable) *
          100,
      )
    : 0;

  /* ---------------------------------------------------------- policy status */
  const coverage = coverageAssessment(policies, now);

  const factors = [
    {
      key: 'hazards',
      label: 'Site hazard exposure',
      weight: FACTOR_WEIGHTS.hazards,
      score: hazardScore,
      weighted: round1((hazardScore * FACTOR_WEIGHTS.hazards) / 100),
      detail: openHazards.length
        ? `${openHazards.length} open hazard(s): ${openHazardByLevel.Critical} Critical, ${openHazardByLevel.High} High, ${openHazardByLevel.Medium} Medium, ${openHazardByLevel.Low} Low.`
        : 'No open hazard is recorded.',
    },
    {
      key: 'incidents',
      label: 'Incident severity and frequency',
      weight: FACTOR_WEIGHTS.incidents,
      score: incidentScore,
      weighted: round1((incidentScore * FACTOR_WEIGHTS.incidents) / 100),
      detail: incidents.length
        ? `${incidents.length} incident(s) in the window, ${recentIncidents} in the last ${RECENT_DAYS} days; ${openIncidents.length} still open.`
        : 'No incident is recorded in the window.',
    },
    {
      key: 'ppe',
      label: 'PPE compliance',
      weight: FACTOR_WEIGHTS.ppe,
      score: ppeScore,
      weighted: round1((ppeScore * FACTOR_WEIGHTS.ppe) / 100),
      detail: assessments.length
        ? `${nonCompliantAssessments} of ${assessments.length} worker observation(s) were non-compliant; ${repeatViolations} repeat violation(s).`
        : 'No worker observation is available, so PPE exposure cannot be measured.',
    },
    {
      key: 'compliance',
      label: 'Compliance findings',
      weight: FACTOR_WEIGHTS.compliance,
      score: complianceScore,
      weighted: round1((complianceScore * FACTOR_WEIGHTS.compliance) / 100),
      detail: complianceWeights.applicable
        ? `${compliance.summary.counts.nonCompliant} non-compliant and ${compliance.summary.counts.pending} pending requirement(s); compliance score ${compliance.summary.complianceScore ?? 'not available'}.`
        : 'No compliance assessment has been run.',
    },
    {
      key: 'coverage',
      label: 'Policy status',
      weight: FACTOR_WEIGHTS.coverage,
      score: coverage.score,
      weighted: round1((coverage.score * FACTOR_WEIGHTS.coverage) / 100),
      detail: coverage.detail,
    },
  ];

  const riskScore = clampScore(
    factors.reduce((sum, factor) => sum + factor.weighted, 0),
  );
  const riskLevel = riskBand(riskScore);

  const claimPoints = incidentScore * 0.6 + complianceScore * 0.4;
  const claimRisk = riskBand(claimPoints);
  const claimRiskBasis = `Incident factor ${incidentScore}/100 × 60% + compliance factor ${complianceScore}/100 × 40% = ${round1(claimPoints)}/100.`;

  const severities = [
    ...openHazards.map((hazard) => hazard.riskLevel),
    ...incidents.map((incident) => incident.severity),
  ].filter(Boolean);
  const severity = severities.reduce(
    (highest, value) =>
      (SEVERITY_RANK[value] || 0) > (SEVERITY_RANK[highest] || 0) ? value : highest,
    'Low',
  );

  const dataGaps = [];
  if (!hazards.length) dataGaps.push('No hazard records are available.');
  if (!assessments.length) dataGaps.push('No PPE/worker observations are available.');
  if (!incidents.length) dataGaps.push('No incident records are available.');
  if (!coverage.counts.total) dataGaps.push('No confirmed insurance policy record is on file.');
  if (coverage.counts.unreviewed) {
    dataGaps.push(
      `${coverage.counts.unreviewed} uploaded policy extraction(s) are awaiting review and were not counted as cover.`,
    );
  }
  if (coverage.counts.incomplete) {
    dataGaps.push(
      `${coverage.counts.incomplete} confirmed policy record(s) are missing a policy number, insurer or expiry date.`,
    );
  }
  if (coverage.counts.expired) {
    dataGaps.push(`${coverage.counts.expired} recorded policy record(s) have expired.`);
  }
  if (coverage.counts.upcoming) {
    dataGaps.push(`${coverage.counts.upcoming} recorded policy record(s) have not started yet.`);
  }
  if (!complianceWeights.applicable) dataGaps.push('No compliance assessment has been run.');

  const recommendations = [];
  const criticalHigh = openHazardByLevel.Critical + openHazardByLevel.High;
  if (criticalHigh > 0) {
    recommendations.push(
      `Assign an owner and due date to the ${criticalHigh} open High/Critical hazard(s) and record closure evidence.`,
    );
  }
  if (openIncidents.length > 0) {
    recommendations.push(
      `Complete the investigation and corrective-action record for ${openIncidents.length} open incident(s).`,
    );
  }
  if (nonCompliantAssessments > 0) {
    recommendations.push(
      `Reduce PPE non-compliance: ${nonCompliantAssessments} of ${assessments.length} worker observation(s) recorded a violation.`,
    );
  }
  if (openViolationCount > 0) {
    recommendations.push(
      `Resolve ${openViolationCount} open compliance violation(s) before the next insurance review.`,
    );
  }
  if (coverage.status === 'Not on file') {
    recommendations.push(
      'Record the current policy details and expiry date; the platform will not estimate cover.',
    );
  } else if (coverage.status === 'Expired') {
    recommendations.push(
      'Obtain the renewed policy and update the expired policy record before the next review.',
    );
  } else if (coverage.status === 'Not yet active') {
    recommendations.push('Confirm the policy start date and upload the active policy.');
  }
  if (coverage.counts.expired && coverage.counts.active) {
    recommendations.push(
      `Replace or archive the ${coverage.counts.expired} expired policy record(s); current cover is still on file.`,
    );
  }
  if (coverage.counts.incomplete) {
    recommendations.push(
      `Complete the missing policy number, insurer or expiry details for ${coverage.counts.incomplete} confirmed policy record(s).`,
    );
  }
  if (coverage.counts.unreviewed) {
    recommendations.push(
      `Review and confirm or discard ${coverage.counts.unreviewed} uploaded policy extraction(s); they are not counted as verified cover.`,
    );
  }
  if (recommendations.length === 0) {
    recommendations.push(
      'Maintain the current controls and re-assess after the next monitoring cycle.',
    );
  }

  const documentation = uniqueEvidence([
    ...openHazards.slice(0, 6).map(hazardEvidence),
    ...incidents.slice(0, 6).map(incidentEvidence),
    ...(compliance.checks || [])
      .filter((check) => check.status === 'Non-compliant')
      .slice(0, 6)
      .map((check) => ({
        type: 'compliance_check',
        refId: String(check._id || check.requirementKey),
        label: check.requirementName,
        detail: `${check.category} · ${check.violation || check.finding}`,
        occurredAt: check.assessedAt || null,
        path: '/compliance',
      })),
    ...openAlerts.slice(0, 5).map(alertEvidence),
    ...(coverage.evidenceList?.length
      ? coverage.evidenceList
      : coverage.evidence
        ? [coverage.evidence]
        : []),
  ]).slice(0, 15);

  const exposureSummary = [
    `${openHazards.length} open hazard(s)`,
    `${incidents.length} recorded incident(s)`,
    `${openAlerts.length} unresolved PPE alert(s)`,
    compliance.summary?.counts?.nonCompliant != null
      ? `${openViolationCount} open compliance violation(s)`
      : 'no compliance assessment',
  ].join(' · ');

  return {
    status: 'Completed',
    riskScore: Math.round(riskScore),
    riskLevel,
    claimRisk,
    claimRiskBasis,
    severity,
    factors,
    exposureSummary,
    incidentSummary: {
      count: incidents.length,
      openCount: openIncidents.length,
      recentCount: recentIncidents,
      highestSeverity: incidents.reduce(
        (highest, incident) =>
          (SEVERITY_RANK[incident.severity] || 0) > (SEVERITY_RANK[highest] || 0)
            ? incident.severity
            : highest,
        'Low',
      ),
      bySeverity: incidentBySeverity,
    },
    complianceSummary: {
      score: compliance.summary?.complianceScore ?? null,
      auditReadiness: compliance.summary?.auditReadiness ?? 0,
      openViolations: openViolationCount,
      nonCompliant: compliance.summary?.counts?.nonCompliant ?? 0,
      pending: compliance.summary?.counts?.pending ?? 0,
    },
    coverage: {
      status: coverage.status,
      policyId: policy?._id ? String(policy._id) : '',
      insurer: policy?.insurer || '',
      policyNumber: policy?.policyNumber || '',
      coverageLimit: policy?.coverageLimit ?? null,
      currency: policy?.currency || '',
      validTo: policy?.validTo ?? null,
      policies: coverage.policies,
      counts: coverage.counts,
    },
    recommendations,
    documentation,
    dataGaps,
    methodology: INSURANCE_METHODOLOGY,
    assessedAt: now,
  };
}

export default { runInsuranceAgent, INSURANCE_METHODOLOGY };
