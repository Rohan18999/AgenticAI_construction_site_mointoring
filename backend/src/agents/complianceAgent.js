import { createHash } from 'node:crypto';
import {
  COMPLIANCE_CATEGORIES,
  COMPLIANCE_RULES,
  COMPLIANCE_RULES_VERSION,
  EVIDENCE_MIN_CONFIDENCE,
  EVIDENCE_WINDOW_DAYS,
  MONITORING_FRESHNESS_DAYS,
  OPEN_HAZARD_STATUSES,
  daysBetween,
} from '../config/complianceRules.js';

const DAY_MS = 24 * 60 * 60 * 1000;

function round1(value) {
  return Math.round(value * 10) / 10;
}

function toDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Normalise raw database records into the evidence context used by the rules.
 * Confidence filtering happens here so every rule sees the same evidence set.
 */
export function buildComplianceContext(evidence = {}, now = new Date()) {
  const hazards = (evidence.hazards || []).filter(
    (hazard) =>
      hazard.status !== 'Dismissed' &&
      Number(hazard.detectionConfidence ?? 0) >= EVIDENCE_MIN_CONFIDENCE,
  );
  const assessments = evidence.assessments || [];
  const alerts = evidence.alerts || [];
  const incidents = evidence.incidents || [];
  const policy = evidence.policy || null;

  return {
    site: evidence.site || null,
    hazards,
    openHazards: hazards.filter((hazard) => OPEN_HAZARD_STATUSES.includes(hazard.status)),
    assessments,
    alerts,
    openPpeAlerts: alerts.filter((alert) => alert.status !== 'Resolved' && alert.ppeType),
    incidents,
    policy,
    lastMediaAt: toDate(evidence.lastMediaAt),
    now: now instanceof Date ? now : new Date(now),
  };
}

export function violationFingerprint(check) {
  const refs = (check.evidence || [])
    .map((item) => `${item.type}:${item.refId}`)
    .sort()
    .join('|');
  return createHash('sha1')
    .update(`${check.requirementKey}|${refs || check.status}`)
    .digest('hex')
    .slice(0, 24);
}

export function categoryBreakdown(checks) {
  return COMPLIANCE_CATEGORIES.map((category) => {
    const list = checks.filter((check) => check.category === category.key);
    const applicable = list.filter((check) => check.status !== 'Not applicable');
    const verified = list.filter(
      (check) => check.status === 'Compliant' || check.status === 'Non-compliant',
    );
    const compliantWeight = verified
      .filter((check) => check.status === 'Compliant')
      .reduce((sum, check) => sum + check.weight, 0);
    const verifiedWeight = verified.reduce((sum, check) => sum + check.weight, 0);
    const applicableWeight = applicable.reduce((sum, check) => sum + check.weight, 0);

    return {
      key: category.key,
      label: category.label,
      total: list.length,
      applicable: applicable.length,
      compliant: list.filter((check) => check.status === 'Compliant').length,
      nonCompliant: list.filter((check) => check.status === 'Non-compliant').length,
      pending: list.filter((check) => check.status === 'Pending').length,
      notApplicable: list.filter((check) => check.status === 'Not applicable').length,
      score: verifiedWeight ? round1((compliantWeight / verifiedWeight) * 100) : null,
      auditReadiness: applicableWeight
        ? round1((verifiedWeight / applicableWeight) * 100)
        : 0,
    };
  });
}

function dataGaps(context) {
  const gaps = [];
  if (!context.hazards.length) gaps.push('No hazard records are available for this site.');
  if (!context.assessments.length) gaps.push('No PPE/worker observations are available.');
  if (!context.incidents.length) gaps.push('No incident records are available.');
  if (!context.policy) gaps.push('No insurance policy record is on file.');
  if (!context.lastMediaAt) {
    gaps.push('No analysed monitoring media is available.');
  } else {
    const age = daysBetween(context.lastMediaAt, context.now);
    if (age != null && age > MONITORING_FRESHNESS_DAYS) {
      gaps.push(`The latest analysed media is ${age} day(s) old.`);
    }
  }
  return gaps;
}

/**
 * Run every compliance requirement against the collected evidence.
 *
 * @returns {{summary: object, checks: object[], categories: object[]}}
 */
export function runComplianceAgent(evidence = {}, options = {}) {
  const now = options.now ? new Date(options.now) : new Date();
  const context = buildComplianceContext(evidence, now);

  const checks = COMPLIANCE_RULES.map((rule) => {
    const result = rule.evaluate(context);
    const check = {
      requirementKey: rule.key,
      requirementName: rule.name,
      category: rule.category,
      regulation: rule.regulation,
      requirement: rule.requirement,
      evidenceNeeded: rule.evidenceNeeded,
      weight: rule.weight,
      status: result.status,
      evidenceBasis: result.evidenceBasis || 'none',
      evidence: result.evidence || [],
      finding: result.finding || '',
      violation: result.violation || '',
      recommendation: result.recommendation || '',
      assessedAt: now,
    };
    if (check.status === 'Non-compliant') {
      check.violationFingerprint = violationFingerprint(check);
    }
    return check;
  });

  const applicable = checks.filter((check) => check.status !== 'Not applicable');
  const verified = checks.filter(
    (check) => check.status === 'Compliant' || check.status === 'Non-compliant',
  );
  const applicableWeight = applicable.reduce((sum, check) => sum + check.weight, 0);
  const verifiedWeight = verified.reduce((sum, check) => sum + check.weight, 0);
  const compliantWeight = checks
    .filter((check) => check.status === 'Compliant')
    .reduce((sum, check) => sum + check.weight, 0);

  const counts = {
    total: checks.length,
    applicable: applicable.length,
    compliant: checks.filter((check) => check.status === 'Compliant').length,
    nonCompliant: checks.filter((check) => check.status === 'Non-compliant').length,
    pending: checks.filter((check) => check.status === 'Pending').length,
    notApplicable: checks.filter((check) => check.status === 'Not applicable').length,
  };

  return {
    summary: {
      rulesVersion: COMPLIANCE_RULES_VERSION,
      // Pending requirements are excluded from the score; auditReadiness shows
      // how much of the requirement set could actually be verified.
      complianceScore: verifiedWeight
        ? round1((compliantWeight / verifiedWeight) * 100)
        : null,
      auditReadiness: applicableWeight
        ? round1((verifiedWeight / applicableWeight) * 100)
        : 0,
      openViolations: counts.nonCompliant,
      counts,
      weights: {
        applicable: applicableWeight,
        verified: verifiedWeight,
        compliant: compliantWeight,
        nonCompliant: verifiedWeight - compliantWeight,
        pending: applicableWeight - verifiedWeight,
      },
      categories: categoryBreakdown(checks),
      evidenceWindowDays: EVIDENCE_WINDOW_DAYS,
      monitoringFreshnessDays: MONITORING_FRESHNESS_DAYS,
      dataGaps: dataGaps(context),
      assessedAt: now,
    },
    checks,
  };
}

export default { runComplianceAgent, buildComplianceContext, violationFingerprint };
