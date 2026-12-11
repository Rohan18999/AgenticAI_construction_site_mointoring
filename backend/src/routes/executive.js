import express from 'express';
import mongoose from 'mongoose';
import ApiError from '../utils/ApiError.js';
import { workflowRateLimit } from '../middleware/rateLimit.js';
import { getDeploymentStatus, getExecutiveOverview } from '../services/executive.js';
import {
  getWorkflow,
  listWorkflows,
  runProjectWorkflow,
} from '../services/orchestrator.js';
import {
  listExecutiveAlerts,
  updateExecutiveAlertStatus,
} from '../services/executiveAlerts.js';
import ProjectIntelligence from '../models/ProjectIntelligence.js';
import ComplianceAssessment from '../models/ComplianceAssessment.js';
import InsuranceCase from '../models/InsuranceCase.js';
import Hazard from '../models/Hazard.js';

export const executiveRouter = express.Router();

function validObjectId(value, label) {
  if (!mongoose.isValidObjectId(value)) throw ApiError.badRequest(`Invalid ${label}`);
  return value;
}

function requireSiteId(value) {
  if (!value) throw ApiError.badRequest('siteId is required');
  return validObjectId(value, 'siteId');
}

executiveRouter.get('/overview', async (req, res) => {
  const siteId = requireSiteId(req.query.siteId);
  const overview = await getExecutiveOverview(siteId);
  res.json(overview);
});

executiveRouter.get('/alerts', async (req, res) => {
  const siteId = requireSiteId(req.query.siteId);
  const result = await listExecutiveAlerts(siteId, {
    status: req.query.status,
    severity: req.query.severity,
    category: req.query.category,
    source: req.query.source,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.json(result);
});

executiveRouter.patch('/alerts/:id/status', async (req, res) => {
  validObjectId(req.params.id, 'alert id');
  const status = req.body?.status;
  if (!['Open', 'Acknowledged', 'Resolved'].includes(status)) {
    throw ApiError.badRequest('status must be Open, Acknowledged or Resolved');
  }
  const alert = await updateExecutiveAlertStatus(req.params.id, {
    status,
    reviewedBy: req.body?.reviewedBy,
  });
  if (!alert) throw ApiError.notFound('Executive alert not found');
  res.json(alert);
});

executiveRouter.post('/orchestrate', workflowRateLimit, async (req, res) => {
  const siteId = requireSiteId(req.body?.siteId);
  const result = await runProjectWorkflow(siteId, {
    trigger: 'manual',
    requestedBy: req.body?.requestedBy,
    idempotencyKey: req.body?.idempotencyKey || req.get('Idempotency-Key'),
    generateReports: req.body?.generateReports !== false,
  });
  res.status(result.duplicated ? 200 : 201).json(result);
});

executiveRouter.get('/workflows', async (req, res) => {
  const siteId = requireSiteId(req.query.siteId);
  const result = await listWorkflows(siteId, {
    status: req.query.status,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.json(result);
});

executiveRouter.post('/workflows/:id/retry', workflowRateLimit, async (req, res) => {
  validObjectId(req.params.id, 'workflow id');
  const previous = await getWorkflow(req.params.id);
  const result = await runProjectWorkflow(previous.siteId, {
    trigger: 'manual',
    requestedBy: req.body?.requestedBy || previous.requestedBy,
    generateReports: req.body?.generateReports !== false,
  });
  res.status(201).json(result);
});

executiveRouter.get('/workflows/:id', async (req, res) => {
  validObjectId(req.params.id, 'workflow id');
  const workflow = await getWorkflow(req.params.id);
  res.json(workflow);
});

executiveRouter.get('/deployment', async (req, res) => {
  const deployment = await getDeploymentStatus();
  res.status(deployment.status === 'ok' ? 200 : 503).json(deployment);
});

executiveRouter.get('/trends', async (req, res) => {
  const siteId = requireSiteId(req.query.siteId);
  const days = Math.min(90, Math.max(1, Number.parseInt(req.query.days, 10) || 30));
  const since = new Date();
  since.setUTCHours(0, 0, 0, 0);
  since.setUTCDate(since.getUTCDate() - (days - 1));

  const [runs, assessments, insuranceCases, hazardRows] = await Promise.all([
    ProjectIntelligence.find({ siteId, generatedAt: { $gte: since } })
      .sort({ generatedAt: 1 })
      .select('projectRiskScore projectRiskLevel dataCompleteness generatedAt')
      .lean(),
    ComplianceAssessment.find({ siteId, assessedAt: { $gte: since } })
      .sort({ assessedAt: 1 })
      .select('complianceScore openViolations assessedAt')
      .lean(),
    InsuranceCase.find({ siteId, assessedAt: { $gte: since } })
      .sort({ assessedAt: 1 })
      .select('riskScore riskLevel claimRisk assessedAt')
      .lean(),
    Hazard.aggregate([
      { $match: { siteId: new mongoose.Types.ObjectId(String(siteId)), detectedAt: { $gte: since } } },
      {
        $group: {
          _id: { $dateToString: { format: '%Y-%m-%d', date: '$detectedAt' } },
          total: { $sum: 1 },
          critical: { $sum: { $cond: [{ $eq: ['$riskLevel', 'Critical'] }, 1, 0] } },
          high: { $sum: { $cond: [{ $eq: ['$riskLevel', 'High'] }, 1, 0] } },
        },
      },
      { $sort: { _id: 1 } },
    ]),
  ]);

  const hazardMap = new Map(hazardRows.map((row) => [row._id, row]));
  const hazardSeries = [];
  for (let index = 0; index < days; index += 1) {
    const date = new Date(since);
    date.setUTCDate(since.getUTCDate() + index);
    const key = date.toISOString().slice(0, 10);
    const row = hazardMap.get(key);
    hazardSeries.push({
      date: key,
      total: row?.total || 0,
      critical: row?.critical || 0,
      high: row?.high || 0,
    });
  }

  res.json({
    riskHistory: runs,
    complianceHistory: assessments,
    insuranceHistory: insuranceCases,
    hazardSeries,
  });
});

export default executiveRouter;
