import mongoose from 'mongoose';
import ExecutiveAlert from '../models/ExecutiveAlert.js';
import Site from '../models/Site.js';
import { RISK_SEVERITY_RANK } from '../config/m4Rules.js';
import logger from '../utils/logger.js';
import { notifyExecutiveAlerts } from './notifications.js';

function highestSeverity(values, fallback = 'Medium') {
  return values.reduce(
    (highest, value) =>
      (RISK_SEVERITY_RANK[value] || 0) > (RISK_SEVERITY_RANK[highest] || 0)
        ? value
        : highest,
    fallback,
  );
}

function priorityFor(severity) {
  if (severity === 'Critical' || severity === 'High') return 'P1';
  if (severity === 'Medium') return 'P2';
  return 'P3';
}

function draft(key, values) {
  return {
    key,
    source: 'intelligence',
    category: 'project',
    priority: priorityFor(values.severity),
    ...values,
  };
}

/**
 * Derive the project-level alert set from one intelligence run.
 *
 * Every draft has a stable key so a re-run updates the same alert instead of
 * creating a duplicate. Alerts whose condition disappears are auto-resolved.
 */
export function deriveExecutiveAlerts(intelligence) {
  const drafts = [];
  const recommendations = intelligence.recommendations || [];
  const firstAction = recommendations[0]?.action || '';

  if (
    intelligence.projectRiskLevel === 'High' ||
    intelligence.projectRiskLevel === 'Critical'
  ) {
    drafts.push(
      draft('project-risk', {
        category: 'project',
        severity: intelligence.projectRiskLevel,
        title: `Project risk is ${intelligence.projectRiskLevel}`,
        message: `${intelligence.projectRiskScore}/100 consolidated project risk across hazards, worker safety, compliance and insurance.`,
        recommendation: firstAction,
        evidence: [],
      }),
    );
  }

  if (intelligence.dataCompleteness < 50) {
    drafts.push(
      draft('data-quality', {
        category: 'data',
        severity: 'Medium',
        title: 'Project score has low evidence coverage',
        message: `Only ${intelligence.dataCompleteness}% of the risk weighting has evidence. The score is provisional.`,
        recommendation:
          'Add the missing monitoring, worker, compliance or policy records before relying on the score.',
        evidence: [],
      }),
    );
  }

  (intelligence.topRisks || [])
    .filter((risk) => risk.severity === 'High' || risk.severity === 'Critical')
    .slice(0, 5)
    .forEach((risk) => {
      drafts.push(
        draft(`top-risk:${risk.key}`, {
          category: risk.category || 'project',
          severity: risk.severity,
          title: risk.title,
          message: `${risk.count} record(s). ${risk.detail}`,
          recommendation:
            recommendations.find((item) =>
              (item.relatedRisks || []).includes(risk.key),
            )?.action || firstAction,
          evidence: risk.evidence || [],
        }),
      );
    });

  (intelligence.patterns || [])
    .filter(
      (pattern) => pattern.trend === 'increasing' && pattern.occurrences >= 3,
    )
    .slice(0, 4)
    .forEach((pattern) => {
      drafts.push(
        draft(`pattern:${pattern.key}`, {
          category: pattern.category || 'pattern',
          severity: highestSeverity([pattern.severity, 'Medium']),
          title: `Increasing pattern: ${pattern.title}`,
          message: `${pattern.occurrences} occurrence(s); ${pattern.recentCount} in the last 7 days versus ${pattern.previousCount} in the preceding 7 days.`,
          recommendation:
            recommendations.find((item) =>
              (item.relatedRisks || []).includes(pattern.key),
            )?.action || 'Inspect the affected activity and verify controls.',
          evidence: pattern.evidence || [],
        }),
      );
    });

  if (intelligence.forecast?.incidentLikelihood === 'High') {
    drafts.push(
      draft('forecast:7-day', {
        category: 'forecast',
        severity: 'High',
        title: 'High 7-day incident early warning',
        message: intelligence.forecast.rationale,
        recommendation:
          'Hold a safety stand-down, verify controls and increase monitoring frequency.',
        evidence: [],
      }),
    );
  }

  const complianceRisks = (intelligence.topRisks || []).filter(
    (risk) => risk.source === 'Compliance Agent',
  );
  if (intelligence.counts?.compliance?.openViolations > 0) {
    const severity = highestSeverity(
      complianceRisks.map((risk) => risk.severity),
      'Medium',
    );
    drafts.push(
      draft('compliance:open-violations', {
        source: 'compliance',
        category: 'compliance',
        severity,
        title: `${intelligence.counts.compliance.openViolations} open compliance violation(s)`,
        message: `The latest compliance assessment recorded ${intelligence.counts.compliance.openViolations} open violation(s); score ${
          intelligence.counts.compliance.score == null
            ? 'not verifiable'
            : `${intelligence.counts.compliance.score}%`
        }.`,
        recommendation:
          recommendations.find((item) => item.source === 'Compliance Agent')?.action ||
          'Resolve the open violations and attach closure evidence.',
        evidence: complianceRisks[0]?.evidence || [],
      }),
    );
  }

  if (
    intelligence.counts?.insurance?.score != null &&
    intelligence.counts.insurance.score >= 70
  ) {
    drafts.push(
      draft('insurance:exposure', {
        source: 'insurance',
        category: 'insurance',
        severity: intelligence.counts.insurance.score >= 85 ? 'Critical' : 'High',
        title: `Insurance exposure is ${intelligence.counts.insurance.score}/100`,
        message: `Claim risk ${intelligence.counts.insurance.claimRisk || 'unknown'}; policy status ${
          intelligence.counts.insurance.policyStatus || 'not recorded'
        }.`,
        recommendation:
          recommendations.find((item) => item.source === 'Insurance Agent')?.action ||
          'Review the exposure drivers with the risk owner.',
        evidence: [],
      }),
    );
  }

  const policyRisk = (intelligence.topRisks || []).find(
    (risk) =>
      risk.key === 'insurance:missing_policy' || risk.key === 'insurance:expired_policy',
  );
  if (policyRisk) {
    drafts.push(
      draft('insurance:policy', {
        source: 'insurance',
        category: 'insurance',
        severity: policyRisk.severity,
        title: policyRisk.title,
        message: policyRisk.detail,
        recommendation:
          recommendations.find((item) => item.source === 'Insurance Agent')?.action ||
          'Update the policy record.',
        evidence: policyRisk.evidence || [],
      }),
    );
  }

  return drafts.slice(0, 15);
}

/**
 * Upsert the alert set for a new intelligence run and auto-resolve conditions
 * that are no longer present.
 */
export async function refreshExecutiveAlerts(siteId, intelligence, options = {}) {
  const now = options.now ? new Date(options.now) : new Date();
  const drafts = deriveExecutiveAlerts(intelligence);
  const keys = drafts.map((entry) => `${siteId}:${entry.key}`);

  let created = 0;
  let updated = 0;
  let reopened = 0;
  const createdAlerts = [];

  for (const entry of drafts) {
    const dedupeKey = `${siteId}:${entry.key}`;
    const existing = await ExecutiveAlert.findOne({ dedupeKey });
    if (!existing) {
      const alert = await ExecutiveAlert.create({
        siteId,
        intelligenceId: intelligence._id,
        dedupeKey,
        source: entry.source,
        category: entry.category,
        severity: entry.severity,
        priority: entry.priority,
        title: entry.title,
        message: entry.message,
        recommendation: entry.recommendation || '',
        status: 'Open',
        occurrences: 1,
        firstSeenAt: now,
        lastSeenAt: now,
        autoResolve: true,
        evidence: entry.evidence || [],
      });
      createdAlerts.push(alert);
      created += 1;
      continue;
    }

    const isNewRun =
      String(existing.intelligenceId || '') !== String(intelligence._id || '');
    const updates = {
      intelligenceId: intelligence._id,
      source: entry.source,
      category: entry.category,
      severity: entry.severity,
      priority: entry.priority,
      title: entry.title,
      message: entry.message,
      recommendation: entry.recommendation || '',
      lastSeenAt: now,
      occurrences: existing.occurrences + (isNewRun ? 1 : 0),
      autoResolve: true,
      evidence: entry.evidence || [],
    };
    if (existing.status === 'Resolved' && isNewRun) {
      updates.status = 'Open';
      updates.resolvedAt = null;
      updates.resolvedBy = '';
      reopened += 1;
    }
    await ExecutiveAlert.updateOne({ _id: existing._id }, { $set: updates });
    updated += 1;
  }

  const resolved = await ExecutiveAlert.updateMany(
    {
      siteId,
      autoResolve: true,
      dedupeKey: { $nin: keys },
      status: { $ne: 'Resolved' },
    },
    {
      $set: {
        status: 'Resolved',
        resolvedAt: now,
        resolvedBy: 'System',
      },
    },
  );

  // Module 8: notify the site about alerts that were just created. A transport
  // problem must never fail the intelligence refresh that produced them.
  if (createdAlerts.length) {
    try {
      const site = await Site.findById(siteId);
      if (site) await notifyExecutiveAlerts(site, createdAlerts);
    } catch (error) {
      logger.warn('Executive alert notification dispatch failed', {
        siteId: String(siteId),
        error: error.message,
      });
    }
  }

  return {
    created,
    updated,
    reopened,
    autoResolved: resolved.modifiedCount || 0,
    total: drafts.length,
  };
}

export async function listExecutiveAlerts(siteId, filters = {}) {
  const query = { siteId };
  if (filters.status) query.status = filters.status;
  if (filters.severity) query.severity = filters.severity;
  if (filters.category) query.category = filters.category;
  if (filters.source) query.source = filters.source;

  const page = Math.max(1, Number.parseInt(filters.page, 10) || 1);
  const limit = Math.min(200, Math.max(1, Number.parseInt(filters.limit, 10) || 50));

  const [items, total] = await Promise.all([
    ExecutiveAlert.find(query)
      .sort({ status: 1, lastSeenAt: -1, severity: 1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    ExecutiveAlert.countDocuments(query),
  ]);

  return { items, total, page, limit, pages: Math.ceil(total / limit) || 1 };
}

export async function updateExecutiveAlertStatus(alertId, options = {}) {
  const alert = await ExecutiveAlert.findById(alertId);
  if (!alert) return null;

  const status = options.status;
  if (!['Open', 'Acknowledged', 'Resolved'].includes(status)) {
    throw new Error('Invalid alert status');
  }

  alert.status = status;
  if (status === 'Acknowledged') {
    alert.acknowledgedAt = new Date();
    alert.acknowledgedBy = String(options.reviewedBy || 'Supervisor').slice(0, 120);
  }
  if (status === 'Resolved') {
    alert.resolvedAt = new Date();
    alert.resolvedBy = String(options.reviewedBy || 'Supervisor').slice(0, 120);
  }
  if (status === 'Open') {
    alert.acknowledgedAt = null;
    alert.acknowledgedBy = '';
    alert.resolvedAt = null;
    alert.resolvedBy = '';
  }
  await alert.save();
  return alert;
}

export async function alertSummary(siteId) {
  const rows = await ExecutiveAlert.aggregate([
    { $match: { siteId: new mongoose.Types.ObjectId(String(siteId)) } },
    {
      $group: {
        _id: { status: '$status', severity: '$severity' },
        count: { $sum: 1 },
      },
    },
  ]);

  const summary = {
    total: 0,
    open: 0,
    acknowledged: 0,
    resolved: 0,
    bySeverity: { Low: 0, Medium: 0, High: 0, Critical: 0 },
    openBySeverity: { Low: 0, Medium: 0, High: 0, Critical: 0 },
  };

  rows.forEach((row) => {
    summary.total += row.count;
    if (row._id.status === 'Open') {
      summary.open += row.count;
      summary.openBySeverity[row._id.severity] =
        (summary.openBySeverity[row._id.severity] || 0) + row.count;
    }
    if (row._id.status === 'Acknowledged') summary.acknowledged += row.count;
    if (row._id.status === 'Resolved') summary.resolved += row.count;
    summary.bySeverity[row._id.severity] =
      (summary.bySeverity[row._id.severity] || 0) + row.count;
  });

  return summary;
}

export default {
  deriveExecutiveAlerts,
  refreshExecutiveAlerts,
  listExecutiveAlerts,
  updateExecutiveAlertStatus,
  alertSummary,
};
