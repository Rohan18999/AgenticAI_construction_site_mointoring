import {
  HAZARD_POINTS,
  M4_ENGINE_VERSION,
  M4_METHODOLOGY,
  OPEN_ALERT_STATUSES,
  OPEN_HAZARD_STATUSES,
  OPEN_INCIDENT_STATUSES,
  PROJECT_RISK_WEIGHTS,
  RISK_SEVERITY_RANK,
  projectRiskBand,
} from '../config/m4Rules.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const TREND_WINDOW_DAYS = 7;
const STALE_AFTER_DAYS = 7;

function clamp(value, min = 0, max = 100) {
  return Math.max(min, Math.min(max, value));
}

function round1(value) {
  return Math.round(value * 10) / 10;
}

function toDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function daysSince(value, now) {
  const date = toDate(value);
  if (!date) return null;
  return Math.floor((now.getTime() - date.getTime()) / DAY_MS);
}

function maxDate(values) {
  return values.reduce((latest, value) => {
    const date = toDate(value);
    if (!date) return latest;
    return !latest || date > latest ? date : latest;
  }, null);
}

function severityFromRank(rank) {
  if (rank >= 4) return 'Critical';
  if (rank === 3) return 'High';
  if (rank === 2) return 'Medium';
  return 'Low';
}

function highestSeverity(values, fallback = 'Low') {
  return values.reduce(
    (highest, value) =>
      (RISK_SEVERITY_RANK[value] || 0) > (RISK_SEVERITY_RANK[highest] || 0)
        ? value
        : highest,
    fallback,
  );
}

function uniqueEvidence(items) {
  const seen = new Set();
  return items.filter((item) => {
    if (!item) return false;
    const key = `${item.type}:${item.refId}:${item.label}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function groupBy(items, keyFn) {
  const map = new Map();
  items.forEach((item) => {
    const key = keyFn(item);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(item);
  });
  return map;
}

function trendFor(dates, now) {
  const recentStart = new Date(now.getTime() - TREND_WINDOW_DAYS * DAY_MS);
  const previousStart = new Date(now.getTime() - TREND_WINDOW_DAYS * 2 * DAY_MS);
  let recentCount = 0;
  let previousCount = 0;
  dates.forEach((value) => {
    const date = toDate(value);
    if (!date) return;
    if (date >= recentStart) recentCount += 1;
    else if (date >= previousStart) previousCount += 1;
  });
  let trend = 'stable';
  if (recentCount === 0 && previousCount === 0) trend = 'insufficient_data';
  else if (recentCount > previousCount && recentCount >= 2) trend = 'increasing';
  else if (recentCount < previousCount) trend = 'decreasing';
  return { trend, recentCount, previousCount };
}

function agentStatus({ hasData, lastActivityAt, now, detail, metric, label, key }) {
  let status = 'Awaiting data';
  if (hasData) {
    const age = daysSince(lastActivityAt, now);
    status = age != null && age > STALE_AFTER_DAYS ? 'Stale' : 'Operational';
  }
  return {
    key,
    label,
    status,
    lastActivityAt: toDate(lastActivityAt),
    metric: metric || '',
    detail: detail || '',
  };
}

function hazardScoreFor(openHazards, mediaAvailable) {
  if (!openHazards.length) return mediaAvailable ? 0 : null;
  const points = openHazards.reduce(
    (sum, hazard) => sum + (HAZARD_POINTS[hazard.riskLevel] || 0),
    0,
  );
  // 25 points of open-hazard load (e.g. three Critical hazards) reaches 100.
  return clamp(points * 4);
}

function safetyMetrics(assessments, alerts) {
  const observations = assessments.length;
  const compliant = assessments.filter((item) => item.compliant === true).length;
  const nonCompliant = assessments.filter((item) => item.compliant === false).length;
  const violations = assessments.reduce(
    (sum, item) => sum + (item.violations?.length || 0),
    0,
  );
  const repeatViolations = assessments.reduce(
    (sum, item) =>
      sum +
      (item.violations || []).filter((violation) => Number(violation.repeatCount || 1) >= 2)
        .length,
    0,
  );
  const unverified = assessments.filter(
    (item) => (item.unknownItems?.length || 0) > 0 && (item.violations?.length || 0) === 0,
  ).length;
  const openAlerts = alerts.filter((alert) => alert.status !== 'Resolved');
  const highCriticalAlerts = openAlerts.filter(
    (alert) => alert.severity === 'High' || alert.severity === 'Critical',
  ).length;
  const complianceRate = observations
    ? round1((compliant / observations) * 100)
    : null;

  let score = null;
  if (observations) {
    const violationRate = (nonCompliant / observations) * 100;
    const repeatPenalty = Math.min(20, repeatViolations * 4);
    const alertPenalty = Math.min(15, highCriticalAlerts * 3);
    score = clamp(violationRate + repeatPenalty + alertPenalty);
  }

  return {
    observations,
    compliant,
    nonCompliant,
    violations,
    repeatViolations,
    unverified,
    openAlerts: openAlerts.length,
    highCriticalAlerts,
    complianceRate,
    score,
  };
}

function buildTopRisks({ openHazards, assessments, alerts, checks, insurance, policies, now }) {
  const risks = [];

  const hazardGroups = groupBy(
    openHazards,
    (hazard) => `${hazard.category || 'other'}:${hazard.hazardType || hazard.className || 'Hazard'}`,
  );
  hazardGroups.forEach((items, key) => {
    const severity = highestSeverity(items.map((item) => item.riskLevel));
    const maxScore = Math.max(...items.map((item) => Number(item.riskScore) || 0));
    risks.push({
      key: `hazard:${key}`,
      title: items[0].hazardType || items[0].className || 'Open site hazard',
      category: items[0].category || 'site',
      severity,
      score: clamp(maxScore * 4),
      count: items.length,
      detail: `${items.length} open record(s); highest M1 score ${maxScore}/25. ${
        items[0].recommendation || items[0].description || ''
      }`.trim(),
      source: 'Site Risk Agent',
      evidence: uniqueEvidence(
        items.slice(0, 5).map((hazard) => ({
          type: 'hazard',
          refId: String(hazard._id),
          label: hazard.hazardType || hazard.className || 'Hazard',
          detail: `${hazard.riskLevel} · S${hazard.severity} × L${hazard.likelihood} = ${hazard.riskScore}`,
          occurredAt: hazard.detectedAt || hazard.createdAt || null,
          path: `/hazards/${hazard._id}`,
        })),
      ),
    });
  });

  const ppeGroups = groupBy(
    assessments.flatMap((assessment) =>
      (assessment.violations || []).map((violation) => ({ assessment, violation })),
    ),
    ({ violation }) => violation.ppeType || violation.type || 'ppe',
  );
  ppeGroups.forEach((items, key) => {
    const severity = highestSeverity(items.map(({ violation }) => violation.severity));
    const repeats = items.filter(
      ({ violation }) => Number(violation.repeatCount || 1) >= 2,
    ).length;
    const relatedAlerts = alerts.filter(
      (alert) =>
        (alert.ppeType || '') === key && alert.status !== 'Resolved',
    );
    const score = clamp(
      (RISK_SEVERITY_RANK[severity] || 1) * 20 +
        Math.min(20, repeats * 5) +
        Math.min(20, relatedAlerts.length * 5),
    );
    risks.push({
      key: `ppe:${key}`,
      title: `Recurring ${key.replace(/_/g, ' ')} violation`,
      category: 'ppe',
      severity,
      score,
      count: items.length,
      detail: `${items.length} worker violation(s); ${repeats} repeat occurrence(s); ${relatedAlerts.length} unresolved alert(s).`,
      source: 'Safety Agent',
      evidence: uniqueEvidence([
        ...items.slice(0, 5).map(({ assessment, violation }) => ({
          type: 'safety_assessment',
          refId: String(assessment._id),
          label: `${key} violation`,
          detail: `${violation.severity} · confidence ${Math.round(
            (Number(violation.confidence) || 0) * 100,
          )}%${Number(violation.repeatCount || 1) > 1 ? ` · repeat ${violation.repeatCount}` : ''}`,
          occurredAt: assessment.createdAt || null,
          path: '/safety',
        })),
        ...relatedAlerts.slice(0, 3).map((alert) => ({
          type: 'safety_alert',
          refId: String(alert._id),
          label: alert.title || `${key} alert`,
          detail: `${alert.severity} · ${alert.status} · ${alert.occurrences || 1} occurrence(s)`,
          occurredAt: alert.lastSeenAt || alert.createdAt || null,
          path: '/safety',
        })),
      ]),
    });
  });

  (checks || [])
    .filter((check) => check.status === 'Non-compliant')
    .forEach((check) => {
      const rank = check.weight >= 5 ? 4 : check.weight >= 4 ? 3 : check.weight >= 3 ? 2 : 1;
      risks.push({
        key: `compliance:${check.requirementKey}`,
        title: check.requirementName,
        category: check.category || 'compliance',
        severity: severityFromRank(rank),
        score: clamp((check.weight || 1) * 20),
        count: 1,
        detail: check.violation || check.finding || 'Requirement is non-compliant.',
        source: 'Compliance Agent',
        evidence: [
          {
            type: 'compliance_check',
            refId: String(check._id || check.requirementKey),
            label: check.requirementName,
            detail: `${check.category} · ${check.violationStatus || 'Open'}`,
            occurredAt: check.assessedAt || null,
            path: '/compliance',
          },
        ],
      });
    });

  if (insurance?.riskScore != null && insurance.riskScore >= 60) {
    risks.push({
      key: 'insurance:exposure',
      title: `${insurance.riskLevel || 'Elevated'} insurance exposure`,
      category: 'insurance',
      severity:
        insurance.riskScore >= 80
          ? 'Critical'
          : insurance.riskScore >= 70
            ? 'High'
            : 'Medium',
      score: clamp(insurance.riskScore),
      count: 1,
      detail: insurance.exposureSummary || 'Insurance exposure is elevated.',
      source: 'Insurance Agent',
      evidence: [
        {
          type: 'insurance_case',
          refId: String(insurance._id || ''),
          label: 'Insurance exposure assessment',
          detail: `${insurance.riskScore}/100 · claim risk ${insurance.claimRisk || 'unknown'}`,
          occurredAt: insurance.assessedAt || null,
          path: '/compliance',
        },
      ],
    });
  }

  const confirmedPolicies = (policies || []).filter(
    (policy) => policy.verificationStatus !== 'Requires Review',
  );
  const today = now.toISOString().slice(0, 10);
  const expired = confirmedPolicies.filter((policy) => {
    const validTo = toDate(policy.validTo);
    return validTo && validTo.toISOString().slice(0, 10) < today;
  });
  if (!confirmedPolicies.length) {
    risks.push({
      key: 'insurance:missing_policy',
      title: 'No confirmed insurance policy on file',
      category: 'insurance',
      severity: 'Medium',
      score: 45,
      count: 1,
      detail: 'The platform cannot evaluate coverage because no confirmed policy record exists.',
      source: 'Insurance Agent',
      evidence: [],
    });
  } else if (expired.length) {
    risks.push({
      key: 'insurance:expired_policy',
      title: `${expired.length} expired policy record(s)`,
      category: 'insurance',
      severity: expired.length === confirmedPolicies.length ? 'High' : 'Medium',
      score: 55,
      count: expired.length,
      detail: 'Expired policy records are retained for history but do not represent current cover.',
      source: 'Insurance Agent',
      evidence: expired.slice(0, 3).map((policy) => ({
        type: 'policy',
        refId: String(policy._id),
        label: policy.insurer || policy.policyName || 'Insurance policy',
        detail: `Expired ${policy.validTo ? new Date(policy.validTo).toISOString().slice(0, 10) : ''}`,
        occurredAt: policy.validTo || null,
        path: '/compliance',
      })),
    });
  }

  return risks
    .sort(
      (a, b) =>
        b.score - a.score ||
        (RISK_SEVERITY_RANK[b.severity] || 0) - (RISK_SEVERITY_RANK[a.severity] || 0) ||
        b.count - a.count,
    )
    .slice(0, 8);
}

function buildPatterns({ hazards, assessments, incidents, now }) {
  const patterns = [];

  const hazardGroups = groupBy(
    hazards,
    (hazard) => `${hazard.category || 'other'}:${hazard.hazardType || hazard.className || 'Hazard'}`,
  );
  hazardGroups.forEach((items, key) => {
    if (items.length < 2) return;
    const { trend, recentCount, previousCount } = trendFor(
      items.map((item) => item.detectedAt || item.createdAt),
      now,
    );
    const severity = highestSeverity(items.map((item) => item.riskLevel));
    const dates = items
      .map((item) => toDate(item.detectedAt || item.createdAt))
      .filter(Boolean)
      .sort((a, b) => a - b);
    patterns.push({
      key: `hazard:${key}`,
      title: `Recurring ${items[0].hazardType || items[0].className || 'site hazard'}`,
      category: items[0].category || 'site',
      occurrences: items.length,
      trend,
      severity,
      detail: `${items.length} record(s) in the evidence window; ${recentCount} in the last ${TREND_WINDOW_DAYS} days and ${previousCount} in the preceding ${TREND_WINDOW_DAYS}.`,
      firstSeenAt: dates[0] || null,
      lastSeenAt: dates[dates.length - 1] || null,
      recentCount,
      previousCount,
      evidence: items.slice(0, 4).map((hazard) => ({
        type: 'hazard',
        refId: String(hazard._id),
        label: hazard.hazardType || hazard.className || 'Hazard',
        detail: `${hazard.riskLevel} · ${hazard.riskScore}/25`,
        occurredAt: hazard.detectedAt || hazard.createdAt || null,
        path: `/hazards/${hazard._id}`,
      })),
    });
  });

  const ppeGroups = groupBy(
    assessments.flatMap((assessment) =>
      (assessment.violations || []).map((violation) => ({ assessment, violation })),
    ),
    ({ violation }) => violation.ppeType || violation.type || 'ppe',
  );
  ppeGroups.forEach((items, key) => {
    if (items.length < 2) return;
    const { trend, recentCount, previousCount } = trendFor(
      items.map(({ assessment }) => assessment.createdAt),
      now,
    );
    const severity = highestSeverity(items.map(({ violation }) => violation.severity));
    const dates = items
      .map(({ assessment }) => toDate(assessment.createdAt))
      .filter(Boolean)
      .sort((a, b) => a - b);
    patterns.push({
      key: `ppe:${key}`,
      title: `Recurring ${key.replace(/_/g, ' ')} violation`,
      category: 'ppe',
      occurrences: items.length,
      trend,
      severity,
      detail: `${items.length} worker violation(s); ${recentCount} in the last ${TREND_WINDOW_DAYS} days and ${previousCount} in the preceding ${TREND_WINDOW_DAYS}.`,
      firstSeenAt: dates[0] || null,
      lastSeenAt: dates[dates.length - 1] || null,
      recentCount,
      previousCount,
      evidence: items.slice(0, 4).map(({ assessment, violation }) => ({
        type: 'safety_assessment',
        refId: String(assessment._id),
        label: `${key} violation`,
        detail: `${violation.severity} · ${Math.round((Number(violation.confidence) || 0) * 100)}% confidence`,
        occurredAt: assessment.createdAt || null,
        path: '/safety',
      })),
    });
  });

  const incidentGroups = groupBy(
    incidents,
    (incident) => incident.incidentType || 'incident',
  );
  incidentGroups.forEach((items, key) => {
    if (items.length < 2) return;
    const { trend, recentCount, previousCount } = trendFor(
      items.map((item) => item.occurredAt || item.createdAt),
      now,
    );
    const dates = items
      .map((item) => toDate(item.occurredAt || item.createdAt))
      .filter(Boolean)
      .sort((a, b) => a - b);
    patterns.push({
      key: `incident:${key}`,
      title: `Repeated incident type: ${key}`,
      category: 'incident',
      occurrences: items.length,
      trend,
      severity: highestSeverity(items.map((item) => item.severity)),
      detail: `${items.length} recorded incident(s); ${recentCount} in the last ${TREND_WINDOW_DAYS} days.`,
      firstSeenAt: dates[0] || null,
      lastSeenAt: dates[dates.length - 1] || null,
      recentCount,
      previousCount,
      evidence: items.slice(0, 4).map((incident) => ({
        type: 'incident',
        refId: String(incident._id),
        label: incident.incidentType,
        detail: `${incident.severity} · ${incident.status}`,
        occurredAt: incident.occurredAt || incident.createdAt || null,
        path: '/compliance',
      })),
    });
  });

  return patterns
    .sort(
      (a, b) =>
        (b.trend === 'increasing' ? 1 : 0) - (a.trend === 'increasing' ? 1 : 0) ||
        b.recentCount - a.recentCount ||
        b.occurrences - a.occurrences ||
        (RISK_SEVERITY_RANK[b.severity] || 0) - (RISK_SEVERITY_RANK[a.severity] || 0),
    )
    .slice(0, 10);
}

function buildForecast({ projectRiskScore, patterns, openHazards, safety, openViolations, insurance, dataCompleteness }) {
  const drivers = [];
  let score = (projectRiskScore ?? 0) * 0.4;

  const criticalHigh = openHazards.filter(
    (hazard) => hazard.riskLevel === 'Critical' || hazard.riskLevel === 'High',
  ).length;
  if (criticalHigh) {
    score += Math.min(20, criticalHigh * 4);
    drivers.push(`${criticalHigh} open High/Critical hazard(s).`);
  }

  const increasingPatterns = patterns.filter((pattern) => pattern.trend === 'increasing');
  if (increasingPatterns.length) {
    score += Math.min(20, increasingPatterns.length * 8);
    drivers.push(
      `${increasingPatterns.length} pattern(s) are increasing over the last ${TREND_WINDOW_DAYS} days.`,
    );
  }

  if (safety.repeatViolations) {
    score += Math.min(15, safety.repeatViolations * 3);
    drivers.push(`${safety.repeatViolations} repeat PPE violation(s).`);
  }

  if (openViolations) {
    score += Math.min(10, openViolations * 2);
    drivers.push(`${openViolations} open compliance violation(s).`);
  }

  if (insurance?.riskScore != null && insurance.riskScore >= 70) {
    score += 10;
    drivers.push(`Insurance exposure is ${insurance.riskScore}/100.`);
  }

  if (!drivers.length) drivers.push('No single driver dominates the current evidence.');

  const forecastScore = clamp(round1(score));
  const incidentLikelihood =
    forecastScore >= 60 ? 'High' : forecastScore >= 35 ? 'Medium' : 'Low';
  const confidence =
    dataCompleteness >= 75 ? 'High' : dataCompleteness >= 50 ? 'Medium' : 'Low';

  return {
    horizonDays: 7,
    incidentLikelihood,
    confidence,
    score: forecastScore,
    rationale: `The ${TREND_WINDOW_DAYS}-day early-warning score is ${forecastScore}/100 (${incidentLikelihood.toLowerCase()} likelihood band) with ${confidence.toLowerCase()} confidence. ${drivers.join(' ')}`,
    drivers,
    disclaimer:
      'This is a rule-based early warning, not a guarantee or a statistical probability that an incident will occur.',
  };
}

function buildRecommendations({ topRisks, patterns, openHazards, checks, insurance, policies, dataGaps, forecast, now }) {
  const recommendations = [];
  const add = (recommendation) => {
    if (!recommendations.some((item) => item.title === recommendation.title)) {
      recommendations.push(recommendation);
    }
  };

  const criticalHigh = openHazards.filter(
    (hazard) => hazard.riskLevel === 'Critical' || hazard.riskLevel === 'High',
  );
  if (criticalHigh.length) {
    add({
      priority: 'P1',
      title: `Close ${criticalHigh.length} High/Critical site hazard(s)`,
      action:
        'Assign an owner and due date to every High/Critical hazard, record the corrective action and re-inspect before closing it.',
      rationale: `${criticalHigh.length} open hazard(s) are High or Critical in the M1 register.`,
      source: 'Site Risk Agent',
      dueInDays: 1,
      relatedRisks: topRisks
        .filter((risk) => risk.source === 'Site Risk Agent')
        .slice(0, 3)
        .map((risk) => risk.key),
    });
  }

  const repeatPatterns = patterns.filter(
    (pattern) =>
      pattern.occurrences >= 3 &&
      (pattern.trend === 'increasing' || pattern.category === 'ppe'),
  );
  if (repeatPatterns.length) {
    const first = repeatPatterns[0];
    add({
      priority: 'P1',
      title: `Run a targeted inspection for ${first.title.toLowerCase()}`,
      action:
        'Inspect the affected activity, confirm PPE/control availability, assign a supervisor and re-check after the corrective action.',
      rationale: `${repeatPatterns.length} recurring pattern(s) were detected; "${first.title}" has ${first.occurrences} occurrence(s) and a ${first.trend.replace('_', ' ')} trend.`,
      source: 'Construction Risk Intelligence Engine',
      dueInDays: 1,
      relatedRisks: repeatPatterns.slice(0, 3).map((pattern) => pattern.key),
    });
  }

  const increasing = patterns.filter((pattern) => pattern.trend === 'increasing');
  if (increasing.length) {
    add({
      priority: 'P2',
      title: 'Increase monitoring frequency in the affected work areas',
      action:
        'Add a monitoring cycle for the activities behind the increasing patterns and compare the next report with this baseline.',
      rationale: `${increasing.length} pattern(s) increased in the last ${TREND_WINDOW_DAYS} days.`,
      source: 'Construction Risk Intelligence Engine',
      dueInDays: 3,
      relatedRisks: increasing.slice(0, 3).map((pattern) => pattern.key),
    });
  }

  const openViolations = (checks || []).filter((check) => check.status === 'Non-compliant');
  if (openViolations.length) {
    const highWeight = openViolations.filter((check) => check.weight >= 4).length;
    add({
      priority: highWeight ? 'P1' : 'P2',
      title: `Resolve ${openViolations.length} open compliance violation(s)`,
      action:
        'Work through the violation register, attach closure evidence and re-run the compliance assessment.',
      rationale: `${openViolations.length} requirement(s) are non-compliant; ${highWeight} carry a high requirement weight.`,
      source: 'Compliance Agent',
      dueInDays: highWeight ? 2 : 7,
      relatedRisks: topRisks
        .filter((risk) => risk.source === 'Compliance Agent')
        .slice(0, 3)
        .map((risk) => risk.key),
    });
  }

  if (forecast.incidentLikelihood === 'High') {
    add({
      priority: 'P1',
      title: 'Hold a project safety stand-down',
      action:
        'Brief the workforce on the current High early-warning position, verify controls and record attendance and actions.',
      rationale: `The 7-day early-warning score is ${forecast.score}/100 with ${forecast.confidence.toLowerCase()} confidence.`,
      source: 'Construction Risk Intelligence Engine',
      dueInDays: 1,
      relatedRisks: topRisks.slice(0, 3).map((risk) => risk.key),
    });
  }

  if (insurance?.riskScore != null && insurance.riskScore >= 70) {
    add({
      priority: 'P2',
      title: 'Review insurance exposure with the risk owner',
      action:
        'Confirm the open hazards, incidents and compliance findings behind the exposure score and update the insurer-facing record.',
      rationale: `The Insurance Agent scored exposure at ${insurance.riskScore}/100 (${insurance.riskLevel}).`,
      source: 'Insurance Agent',
      dueInDays: 7,
      relatedRisks: ['insurance:exposure'],
    });
  }

  const confirmedPolicies = (policies || []).filter(
    (policy) => policy.verificationStatus !== 'Requires Review',
  );
  const today = now.toISOString().slice(0, 10);
  const expired = confirmedPolicies.filter((policy) => {
    const validTo = toDate(policy.validTo);
    return validTo && validTo.toISOString().slice(0, 10) < today;
  });
  if (!confirmedPolicies.length) {
    add({
      priority: 'P2',
      title: 'Record the current insurance policy',
      action:
        'Enter the insurer, policy number and expiry date, or upload the policy PDF for review.',
      rationale: 'No confirmed policy is on file, so cover cannot be evaluated.',
      source: 'Insurance Agent',
      dueInDays: 7,
      relatedRisks: ['insurance:missing_policy'],
    });
  } else if (expired.length) {
    add({
      priority: 'P2',
      title: 'Replace or archive expired policy records',
      action: 'Upload the renewal and archive the expired record after it has been verified.',
      rationale: `${expired.length} confirmed policy record(s) have expired.`,
      source: 'Insurance Agent',
      dueInDays: 7,
      relatedRisks: ['insurance:expired_policy'],
    });
  }

  if (dataGaps.length) {
    add({
      priority: 'P3',
      title: 'Close the evidence gaps before the next executive review',
      action:
        'Add the missing media, worker observations, incidents or policy records so the next project score is not provisional.',
      rationale: `${dataGaps.length} evidence gap(s) reduce confidence in the project assessment.`,
      source: 'Construction Risk Intelligence Engine',
      dueInDays: 14,
      relatedRisks: [],
    });
  }

  if (!recommendations.length) {
    add({
      priority: 'P3',
      title: 'Maintain the current controls',
      action:
        'Continue the current monitoring cycle and re-assess after the next inspection or media upload.',
      rationale: 'No open High/Critical risk, recurring pattern or compliance violation was detected.',
      source: 'Construction Risk Intelligence Engine',
      dueInDays: 14,
      relatedRisks: [],
    });
  }

  const priorityRank = { P1: 1, P2: 2, P3: 3 };
  return recommendations
    .sort(
      (a, b) =>
        priorityRank[a.priority] - priorityRank[b.priority] ||
        (a.dueInDays || 99) - (b.dueInDays || 99),
    )
    .slice(0, 10);
}

/**
 * The Construction Risk Intelligence Engine.
 *
 * Consumes the persisted M1–M3 findings and returns one consolidated,
 * explainable project assessment. It does not re-detect anything and it does
 * not invent evidence.
 */
export function runRiskIntelligenceAgent(evidence = {}, options = {}) {
  const now = options.now ? new Date(options.now) : new Date();
  const site = evidence.site;
  if (!site) throw new Error('A site is required to run the risk intelligence engine.');

  const hazards = evidence.hazards || [];
  const assessments = evidence.assessments || [];
  const alerts = evidence.alerts || [];
  const incidents = evidence.incidents || [];
  const policies = evidence.policies || (evidence.policy ? [evidence.policy] : []);
  const checks = evidence.compliance?.checks || [];
  const assessment = evidence.compliance?.assessment || null;
  const insurance = evidence.insurance || null;
  const mediaCount = Number(evidence.mediaCount) || 0;
  const mediaAvailable = mediaCount > 0 || Boolean(evidence.lastMediaAt);

  const openHazards = hazards.filter((hazard) =>
    OPEN_HAZARD_STATUSES.includes(hazard.status),
  );
  const openIncidents = incidents.filter((incident) =>
    OPEN_INCIDENT_STATUSES.includes(incident.status),
  );
  const openSafetyAlerts = alerts.filter((alert) => OPEN_ALERT_STATUSES.includes(alert.status));

  const hazardCounts = { Low: 0, Medium: 0, High: 0, Critical: 0 };
  openHazards.forEach((hazard) => {
    if (hazardCounts[hazard.riskLevel] != null) hazardCounts[hazard.riskLevel] += 1;
  });
  const hazardScore = hazardScoreFor(openHazards, mediaAvailable);
  const safety = safetyMetrics(assessments, alerts);

  let complianceScore = null;
  if (assessment) {
    complianceScore =
      assessment.complianceScore == null ? 60 : clamp(100 - assessment.complianceScore);
  }
  const insuranceScore = insurance?.riskScore != null ? clamp(insurance.riskScore) : null;

  const totalWeight = Object.values(PROJECT_RISK_WEIGHTS).reduce((sum, value) => sum + value, 0);
  const components = [
    {
      key: 'hazards',
      label: 'Site hazard exposure',
      weight: PROJECT_RISK_WEIGHTS.hazards,
      score: hazardScore,
      available: hazardScore != null,
      detail: openHazards.length
        ? `${openHazards.length} open hazard(s): ${hazardCounts.Critical} Critical, ${hazardCounts.High} High, ${hazardCounts.Medium} Medium, ${hazardCounts.Low} Low.`
        : mediaAvailable
          ? 'Media has been analysed and no open hazard is recorded.'
          : 'No analysed media or hazard record is available.',
    },
    {
      key: 'safety',
      label: 'Worker safety',
      weight: PROJECT_RISK_WEIGHTS.safety,
      score: safety.score,
      available: safety.score != null,
      detail: safety.observations
        ? `${safety.nonCompliant} of ${safety.observations} worker observation(s) were non-compliant; ${safety.repeatViolations} repeat violation(s); ${safety.openAlerts} open alert(s).`
        : 'No worker observation is available.',
    },
    {
      key: 'compliance',
      label: 'Compliance position',
      weight: PROJECT_RISK_WEIGHTS.compliance,
      score: complianceScore,
      available: assessment != null,
      detail: assessment
        ? `Compliance score ${assessment.complianceScore == null ? 'not verifiable' : `${assessment.complianceScore}%`}; ${assessment.openViolations || 0} open violation(s); audit readiness ${assessment.auditReadiness || 0}%.`
        : 'No compliance assessment has been run.',
    },
    {
      key: 'insurance',
      label: 'Insurance exposure',
      weight: PROJECT_RISK_WEIGHTS.insurance,
      score: insuranceScore,
      available: insuranceScore != null,
      detail: insurance
        ? `Insurance risk ${insurance.riskScore}/100 (${insurance.riskLevel}); claim risk ${insurance.claimRisk}; policy status ${insurance.coverage?.status || 'not recorded'}.`
        : 'No insurance assessment has been run.',
    },
  ];

  const availableWeight = components
    .filter((component) => component.available && component.score != null)
    .reduce((sum, component) => sum + component.weight, 0);
  const projectRiskScore = availableWeight
    ? Math.round(
        components.reduce(
          (sum, component) =>
            sum +
            (component.available && component.score != null
              ? (component.score * component.weight) / availableWeight
              : 0),
          0,
        ),
      )
    : null;
  const projectRiskLevel = projectRiskBand(projectRiskScore);
  const dataCompleteness = Math.round((availableWeight / totalWeight) * 100);

  components.forEach((component) => {
    component.weighted =
      component.available && component.score != null
        ? round1((component.score * component.weight) / (availableWeight || 1))
        : 0;
  });

  const topRisks = buildTopRisks({
    openHazards,
    assessments,
    alerts,
    checks,
    insurance,
    policies,
    now,
  });
  const patterns = buildPatterns({ hazards, assessments, incidents, now });
  const openViolations = (checks || []).filter((check) => check.status === 'Non-compliant').length;
  const forecast = buildForecast({
    projectRiskScore,
    patterns,
    openHazards,
    safety,
    openViolations,
    insurance,
    dataCompleteness,
  });

  const dataGaps = [];
  if (!mediaAvailable) dataGaps.push('No analysed monitoring media is available.');
  if (!hazards.length) dataGaps.push('No hazard record is available.');
  if (!assessments.length) dataGaps.push('No worker/PPE observation is available.');
  if (!assessment) dataGaps.push('No compliance assessment has been run.');
  if (assessment && assessment.complianceScore == null) {
    dataGaps.push('The compliance score could not be verified from the available evidence.');
  }
  if (!insurance) dataGaps.push('No insurance assessment has been run.');
  if (!policies.filter((policy) => policy.verificationStatus !== 'Requires Review').length) {
    dataGaps.push('No confirmed insurance policy is on file.');
  }
  if (!incidents.length) dataGaps.push('No incident is recorded in the register.');
  if (dataCompleteness < 100) {
    dataGaps.push(
      `${100 - dataCompleteness}% of the project-risk weight has no evidence and is excluded from the score.`,
    );
  }

  const agents = [
    agentStatus({
      key: 'siteRisk',
      label: 'Site Risk Agent',
      hasData: hazards.length > 0 || mediaAvailable,
      lastActivityAt:
        maxDate(hazards.map((hazard) => hazard.detectedAt || hazard.createdAt)) ||
        evidence.lastMediaAt,
      now,
      metric: `${openHazards.length} open hazard(s)`,
      detail: mediaAvailable
        ? 'M1 hazards and site-condition findings are available.'
        : 'No analysed media yet.',
    }),
    agentStatus({
      key: 'safety',
      label: 'Safety Agent',
      hasData: assessments.length > 0,
      lastActivityAt:
        maxDate(assessments.map((item) => item.createdAt)) ||
        maxDate(alerts.map((alert) => alert.lastSeenAt || alert.createdAt)),
      now,
      metric: safety.observations
        ? `${safety.observations} observation(s) · ${safety.violations} violation(s)`
        : 'No observations',
      detail: safety.complianceRate == null
        ? 'No PPE assessment yet.'
        : `${safety.complianceRate}% of worker observations were compliant.`,
    }),
    agentStatus({
      key: 'compliance',
      label: 'Compliance Agent',
      hasData: Boolean(assessment),
      lastActivityAt: assessment?.assessedAt,
      now,
      metric: assessment
        ? `${assessment.complianceScore == null ? 'Not verifiable' : `${assessment.complianceScore}%`} · ${assessment.openViolations || 0} open violation(s)`
        : 'Not assessed',
      detail: assessment
        ? `${assessment.counts?.applicable || 0} applicable requirement(s); audit readiness ${assessment.auditReadiness || 0}%.`
        : 'No compliance assessment has been run.',
    }),
    agentStatus({
      key: 'insurance',
      label: 'Insurance Agent',
      hasData: Boolean(insurance),
      lastActivityAt: insurance?.assessedAt,
      now,
      metric: insurance
        ? `${insurance.riskScore}/100 · ${insurance.riskLevel}`
        : 'Not assessed',
      detail: insurance
        ? `Claim risk ${insurance.claimRisk}; policy status ${insurance.coverage?.status || 'not recorded'}.`
        : 'No insurance assessment has been run.',
    }),
  ];

  const recommendations = buildRecommendations({
    topRisks,
    patterns,
    openHazards,
    checks,
    insurance,
    policies,
    dataGaps,
    forecast,
    now,
  });

  return {
    status: 'Completed',
    engineVersion: M4_ENGINE_VERSION,
    projectRiskScore,
    projectRiskLevel,
    provisional: dataCompleteness < 75 || projectRiskScore == null,
    dataCompleteness,
    weights: { ...PROJECT_RISK_WEIGHTS },
    components,
    agents,
    counts: {
      hazards: {
        total: hazards.length,
        open: openHazards.length,
        criticalHigh: hazardCounts.Critical + hazardCounts.High,
        byLevel: hazardCounts,
      },
      safety: {
        observations: safety.observations,
        compliant: safety.compliant,
        nonCompliant: safety.nonCompliant,
        violations: safety.violations,
        repeatViolations: safety.repeatViolations,
        unverified: safety.unverified,
        openAlerts: openSafetyAlerts.length,
        complianceRate: safety.complianceRate,
      },
      compliance: {
        score: assessment?.complianceScore ?? null,
        auditReadiness: assessment?.auditReadiness ?? 0,
        openViolations,
        nonCompliant: assessment?.counts?.nonCompliant ?? 0,
        pending: assessment?.counts?.pending ?? 0,
      },
      insurance: {
        score: insurance?.riskScore ?? null,
        level: insurance?.riskLevel ?? null,
        claimRisk: insurance?.claimRisk ?? null,
        policyStatus: insurance?.coverage?.status || '',
      },
      incidents: {
        total: incidents.length,
        open: openIncidents.length,
        recent: incidents.filter((incident) => {
          const age = daysSince(incident.occurredAt || incident.createdAt, now);
          return age != null && age <= 90;
        }).length,
        highestSeverity: highestSeverity(incidents.map((incident) => incident.severity)),
      },
      media: {
        analyzed: mediaCount,
        lastAnalyzedAt: toDate(evidence.lastMediaAt),
      },
    },
    topRisks,
    patterns,
    forecast,
    recommendations,
    dataGaps,
    methodology: M4_METHODOLOGY,
    evidenceWindowDays: evidence.windowDays || 30,
    sourceAssessmentId: assessment?._id || null,
    sourceInsuranceCaseId: insurance?._id || null,
    generatedAt: now,
  };
}

export default { runRiskIntelligenceAgent };
