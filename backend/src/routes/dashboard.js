import express from 'express';
import mongoose from 'mongoose';
import Site from '../models/Site.js';
import MonitoringImage from '../models/MonitoringImage.js';
import Hazard from '../models/Hazard.js';
import SafetyAssessment from '../models/SafetyAssessment.js';
import SafetyAlert from '../models/SafetyAlert.js';
import ProjectIntelligence from '../models/ProjectIntelligence.js';
import MitigationTask from '../models/MitigationTask.js';
import ApiError from '../utils/ApiError.js';
import { riskHeatmap, zoneRiskMap } from '../services/zones.js';
import { recommendationKey } from '../services/mitigation.js';

export const dashboardRouter = express.Router();

dashboardRouter.get('/safety-overview', async (req, res) => {
  const match = {};
  if (req.query.siteId) {
    if (!mongoose.isValidObjectId(req.query.siteId)) throw ApiError.badRequest('Invalid siteId');
    match.siteId = new mongoose.Types.ObjectId(req.query.siteId);
  }

  const [assessments, violations, alerts, trackedWorkers] = await Promise.all([
    SafetyAssessment.aggregate([
      { $match: match },
      {
        $group: {
          _id: null,
          totalWorkers: { $sum: 1 },
          compliantWorkers: { $sum: { $cond: ['$compliant', 1, 0] } },
          verifiedWorkers: { $sum: { $cond: ['$verified', 1, 0] } },
          fullyVerifiedCompliant: {
            $sum: {
              $cond: [{ $and: ['$compliant', '$verified'] }, 1, 0],
            },
          },
          violationWorkers: {
            $sum: {
              $cond: [{ $gt: [{ $size: { $ifNull: ['$violations', []] } }, 0] }, 1, 0],
            },
          },
          unverifiedWorkers: {
            $sum: {
              $cond: [
                {
                  $and: [
                    { $eq: [{ $size: { $ifNull: ['$violations', []] } }, 0] },
                    { $gt: [{ $size: { $ifNull: ['$unknownItems', []] } }, 0] },
                  ],
                },
                1,
                0,
              ],
            },
          },
          violations: { $sum: { $size: { $ifNull: ['$violations', []] } } },
          unknownItemCount: { $sum: { $size: { $ifNull: ['$unknownItems', []] } } },
          repeatViolations: {
            $sum: {
              $size: {
                $filter: {
                  input: { $ifNull: ['$violations', []] },
                  as: 'violation',
                  cond: { $gte: [{ $ifNull: ['$$violation.repeatCount', 1] }, 2] },
                },
              },
            },
          },
        },
      },
    ]),
    SafetyAssessment.aggregate([
      { $match: match },
      { $unwind: '$violations' },
      { $group: { _id: '$violations.ppeType', count: { $sum: 1 } } },
      { $sort: { count: -1 } },
    ]),
    SafetyAlert.aggregate([
      { $match: { ...match, status: 'Open' } },
      {
        $group: {
          _id: '$severity',
          count: { $sum: 1 },
          occurrences: { $sum: { $ifNull: ['$occurrences', 1] } },
        },
      },
    ]),
    SafetyAssessment.distinct('workerId', { ...match, workerId: { $ne: null } }),
  ]);

  const row =
    assessments[0] || {
      totalWorkers: 0,
      compliantWorkers: 0,
      verifiedWorkers: 0,
      fullyVerifiedCompliant: 0,
      violationWorkers: 0,
      unverifiedWorkers: 0,
      violations: 0,
      unknownItemCount: 0,
      repeatViolations: 0,
    };
  const complianceRate = row.totalWorkers
    ? Math.round((row.compliantWorkers / row.totalWorkers) * 10000) / 100
    : 0;
  const verifiedComplianceRate = row.verifiedWorkers
    ? Math.round((row.fullyVerifiedCompliant / row.verifiedWorkers) * 10000) / 100
    : 0;
  const verifiedCoverage = row.totalWorkers
    ? Math.round((row.verifiedWorkers / row.totalWorkers) * 10000) / 100
    : 0;
  const alertsBySeverity = { Low: 0, Medium: 0, High: 0, Critical: 0 };
  alerts.forEach((item) => {
    alertsBySeverity[item._id] = item.count;
  });
  const openAlerts = alerts.reduce((sum, item) => sum + item.count, 0);
  const criticalOpenAlerts = alertsBySeverity.Critical;

  res.json({
    totalWorkers: row.totalWorkers,
    observations: row.totalWorkers,
    compliantWorkers: row.compliantWorkers,
    nonCompliantWorkers: row.totalWorkers - row.compliantWorkers,
    violationWorkers: row.violationWorkers,
    unverifiedWorkers: row.unverifiedWorkers,
    verifiedWorkers: row.verifiedWorkers,
    fullyVerifiedCompliant: row.fullyVerifiedCompliant,
    trackedWorkers: trackedWorkers.length,
    complianceRate,
    verifiedComplianceRate,
    verifiedCoverage,
    violations: row.violations,
    unknownItemCount: row.unknownItemCount,
    repeatViolations: row.repeatViolations,
    openAlerts,
    criticalOpenAlerts,
    alertsBySeverity,
    violationBreakdown: violations.map((item) => ({
      ppeType: item._id,
      count: item.count,
    })),
  });
});

function startOfUtcWeek(date) {
  const day = date.getUTCDay() || 7;
  return new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - (day - 1)),
  );
}

function isoWeekKey(date) {
  const target = new Date(
    Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()),
  );
  const day = target.getUTCDay() || 7;
  target.setUTCDate(target.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(target.getUTCFullYear(), 0, 1));
  const week = Math.ceil(((target - yearStart) / 86400000 + 1) / 7);
  return `${target.getUTCFullYear()}-W${String(week).padStart(2, '0')}`;
}

dashboardRouter.get('/safety-trends', async (req, res) => {
  const granularity = req.query.granularity === 'week' ? 'week' : 'day';
  const match = {};
  if (req.query.siteId) {
    if (!mongoose.isValidObjectId(req.query.siteId)) throw ApiError.badRequest('Invalid siteId');
    match.siteId = new mongoose.Types.ObjectId(req.query.siteId);
  }

  const now = new Date();
  const todayUtc = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
  );

  let since;
  let periods;
  if (granularity === 'week') {
    const weeks = Math.min(52, Math.max(1, Number.parseInt(req.query.weeks, 10) || 12));
    const currentWeek = startOfUtcWeek(todayUtc);
    since = new Date(currentWeek);
    since.setUTCDate(since.getUTCDate() - (weeks - 1) * 7);
    periods = Array.from({ length: weeks }, (_, index) => {
      const monday = new Date(since);
      monday.setUTCDate(since.getUTCDate() + index * 7);
      return { key: isoWeekKey(monday), date: monday.toISOString().slice(0, 10), label: isoWeekKey(monday) };
    });
  } else {
    const days = Math.min(365, Math.max(1, Number.parseInt(req.query.days, 10) || 30));
    since = new Date(todayUtc);
    since.setUTCDate(since.getUTCDate() - (days - 1));
    periods = Array.from({ length: days }, (_, index) => {
      const date = new Date(since);
      date.setUTCDate(since.getUTCDate() + index);
      const key = date.toISOString().slice(0, 10);
      return { key, date: key, label: key.slice(5) };
    });
  }

  const dateFormat = granularity === 'week' ? '%G-W%V' : '%Y-%m-%d';
  const rows = await SafetyAssessment.aggregate([
    { $match: { ...match, createdAt: { $gte: since } } },
    {
      $group: {
        _id: { $dateToString: { format: dateFormat, date: '$createdAt', timezone: 'UTC' } },
        total: { $sum: 1 },
        compliant: { $sum: { $cond: ['$compliant', 1, 0] } },
        violations: { $sum: { $size: { $ifNull: ['$violations', []] } } },
      },
    },
  ]);
  const byKey = new Map(rows.map((row) => [row._id, row]));

  res.json(
    periods.map((period) => {
      const row = byKey.get(period.key);
      const total = row?.total || 0;
      return {
        date: period.date,
        label: period.label,
        granularity,
        // No observations means no evidence: null keeps the chart honest
        // instead of drawing a misleading 0% compliance dip.
        complianceRate: total ? Math.round((row.compliant / total) * 10000) / 100 : null,
        violations: row?.violations || 0,
        observations: total,
      };
    }),
  );
});

dashboardRouter.get('/risk-heatmap', async (req, res) => {
  if (req.query.siteId && !mongoose.isValidObjectId(req.query.siteId)) {
    throw ApiError.badRequest('Invalid siteId');
  }
  res.json(await riskHeatmap(req.query.siteId || null, { days: req.query.days }));
});

dashboardRouter.get('/zones', async (req, res) => {
  const { siteId } = req.query;
  if (!siteId) throw ApiError.badRequest('siteId is required');
  if (!mongoose.isValidObjectId(siteId)) throw ApiError.badRequest('Invalid siteId');
  res.json(await zoneRiskMap(siteId, { days: req.query.days }));
});

/**
 * Ranked recommendations for a site, joined with the mitigation task that
 * tracks ownership and status. Recommendations are the Intelligence Engine's
 * immutable output; the task is the mutable workflow record.
 */
dashboardRouter.get('/recommendations', async (req, res) => {
  const { siteId } = req.query;
  if (!siteId) throw ApiError.badRequest('siteId is required');
  if (!mongoose.isValidObjectId(siteId)) throw ApiError.badRequest('Invalid siteId');

  const intelligence = await ProjectIntelligence.findOne({ siteId }).sort({ generatedAt: -1 });
  if (!intelligence) {
    return res.json({
      generatedAt: null,
      recommendations: [],
      summary: { total: 0, p1: 0, p2: 0, p3: 0, tracked: 0, open: 0, overdue: 0 },
      detail:
        'No intelligence run exists for this site yet. Run the project workflow to generate recommendations.',
    });
  }

  const tasks = await MitigationTask.find({ siteId }).lean();
  const byKey = new Map(tasks.map((task) => [task.key, task]));
  const now = Date.now();

  const recommendations = (intelligence.recommendations || []).map((recommendation, index) => {
    const key = recommendationKey(recommendation, index);
    const task = byKey.get(key) || null;
    return {
      key,
      priority: recommendation.priority,
      title: recommendation.title,
      action: recommendation.action,
      rationale: recommendation.rationale,
      source: recommendation.source,
      relatedRisks: recommendation.relatedRisks || [],
      task: task
        ? {
            id: task._id,
            status: task.status,
            owner: task.owner,
            ownerEmail: task.ownerEmail,
            dueAt: task.dueAt,
            overdue: !['Closed', 'Cancelled'].includes(task.status)
              ? Boolean(task.dueAt && new Date(task.dueAt).getTime() < now)
              : false,
            closureNote: task.closureNote,
          }
        : null,
    };
  });

  const summary = {
    total: recommendations.length,
    p1: recommendations.filter((item) => item.priority === 'P1').length,
    p2: recommendations.filter((item) => item.priority === 'P2').length,
    p3: recommendations.filter((item) => item.priority === 'P3').length,
    tracked: recommendations.filter((item) => item.task).length,
    open: recommendations.filter(
      (item) => item.task && ['Open', 'In Progress', 'Blocked'].includes(item.task.status),
    ).length,
    overdue: recommendations.filter((item) => item.task?.overdue).length,
  };

  return res.json({
    generatedAt: intelligence.generatedAt,
    projectRiskScore: intelligence.projectRiskScore,
    projectRiskLevel: intelligence.projectRiskLevel,
    recommendations,
    summary,
  });
});

dashboardRouter.get('/overview', async (req, res) => {
  const [sites, totalImages, analyzedImages, totalVideos, analyzedVideos, totalHazards, openHazards, byRisk] =
    await Promise.all([
      Site.countDocuments(),
      MonitoringImage.countDocuments(),
      MonitoringImage.countDocuments({ status: 'Analyzed' }),
      MonitoringImage.countDocuments({ mediaType: 'video' }),
      MonitoringImage.countDocuments({ status: 'Analyzed', mediaType: 'video' }),
      Hazard.countDocuments(),
      Hazard.countDocuments({ status: 'Open' }),
      Hazard.aggregate([{ $group: { _id: '$riskLevel', count: { $sum: 1 } } }]),
    ]);

  const risk = { Low: 0, Medium: 0, High: 0, Critical: 0 };
  byRisk.forEach((row) => {
    risk[row._id] = row.count;
  });

  res.json({
    sites,
    totalImages,
    analyzedImages,
    totalVideos,
    analyzedVideos,
    totalHazards,
    openHazards,
    critical: risk.Critical,
    high: risk.High,
    criticalHigh: risk.Critical + risk.High,
    byRiskLevel: risk,
  });
});

dashboardRouter.get('/risk-distribution', async (req, res) => {
  const rows = await Hazard.aggregate([
    { $group: { _id: '$riskLevel', count: { $sum: 1 } } },
    { $sort: { count: -1 } },
  ]);
  const counts = { Low: 0, Medium: 0, High: 0, Critical: 0 };
  rows.forEach((row) => {
    counts[row._id] = row.count;
  });
  res.json(
    ['Low', 'Medium', 'High', 'Critical'].map((level) => ({
      level,
      count: counts[level],
    })),
  );
});

dashboardRouter.get('/category-distribution', async (req, res) => {
  const { siteId } = req.query;
  const match = {};
  if (siteId) {
    if (!mongoose.isValidObjectId(siteId)) throw ApiError.badRequest('Invalid siteId');
    match.siteId = new mongoose.Types.ObjectId(siteId);
  }
  const rows = await Hazard.aggregate([
    { $match: match },
    { $group: { _id: '$category', count: { $sum: 1 } } },
    { $sort: { count: -1 } },
  ]);
  res.json(rows.map((row) => ({ category: row._id, count: row.count })));
});

dashboardRouter.get('/hazard-trends', async (req, res) => {
  const days = Math.min(365, Math.max(1, Number.parseInt(req.query.days, 10) || 30));
  const end = new Date();
  end.setUTCHours(0, 0, 0, 0);
  const since = new Date(end);
  since.setUTCDate(since.getUTCDate() - (days - 1));

  const rows = await Hazard.aggregate([
    { $match: { detectedAt: { $gte: since } } },
    {
      $group: {
        _id: { $dateToString: { format: '%Y-%m-%d', date: '$detectedAt' } },
        total: { $sum: 1 },
        critical: {
          $sum: { $cond: [{ $eq: ['$riskLevel', 'Critical'] }, 1, 0] },
        },
        high: { $sum: { $cond: [{ $eq: ['$riskLevel', 'High'] }, 1, 0] } },
      },
    },
    { $sort: { _id: 1 } },
  ]);

  const byDate = new Map(rows.map((row) => [row._id, row]));
  const result = [];
  for (let i = 0; i < days; i += 1) {
    const date = new Date(since);
    date.setUTCDate(since.getUTCDate() + i);
    const key = date.toISOString().slice(0, 10);
    const row = byDate.get(key);
    result.push({
      date: key,
      total: row?.total || 0,
      critical: row?.critical || 0,
      high: row?.high || 0,
    });
  }
  res.json(result);
});

dashboardRouter.get('/site-summary', async (req, res) => {
  const { siteId } = req.query;
  if (!siteId) throw ApiError.badRequest('siteId is required');
  if (!mongoose.isValidObjectId(siteId)) throw ApiError.badRequest('Invalid siteId');

  const site = await Site.findById(siteId);
  if (!site) throw ApiError.notFound('Site not found');

  const [images, totalHazards, openHazards, byRisk, byCategory, recent] = await Promise.all([
    MonitoringImage.countDocuments({ siteId, status: 'Analyzed' }),
    Hazard.countDocuments({ siteId }),
    Hazard.countDocuments({ siteId, status: 'Open' }),
    Hazard.aggregate([
      { $match: { siteId: new mongoose.Types.ObjectId(siteId) } },
      { $group: { _id: '$riskLevel', count: { $sum: 1 } } },
    ]),
    Hazard.aggregate([
      { $match: { siteId: new mongoose.Types.ObjectId(siteId) } },
      { $group: { _id: '$category', count: { $sum: 1 } } },
    ]),
    Hazard.find({ siteId }).sort({ riskScore: -1, detectedAt: -1 }).limit(5),
  ]);

  const risk = { Low: 0, Medium: 0, High: 0, Critical: 0 };
  byRisk.forEach((row) => {
    risk[row._id] = row.count;
  });

  res.json({
    site: { id: site._id, name: site.name, location: site.location, status: site.status },
    images,
    totalHazards,
    openHazards,
    criticalHigh: risk.Critical + risk.High,
    byRiskLevel: risk,
    byCategory: byCategory.map((row) => ({ category: row._id, count: row.count })),
    recentHazards: recent,
  });
});

export default dashboardRouter;
