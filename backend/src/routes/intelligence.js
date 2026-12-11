import express from 'express';
import mongoose from 'mongoose';
import ApiError from '../utils/ApiError.js';
import {
  getIntelligenceOverview,
  getIntelligenceRun,
  listIntelligenceHistory,
  runIntelligenceForSite,
} from '../services/intelligence.js';
import { listExecutiveAlerts, updateExecutiveAlertStatus } from '../services/executiveAlerts.js';

export const intelligenceRouter = express.Router();

function validObjectId(value, label) {
  if (!mongoose.isValidObjectId(value)) throw ApiError.badRequest(`Invalid ${label}`);
  return value;
}

function requireSiteId(value) {
  if (!value) throw ApiError.badRequest('siteId is required');
  return validObjectId(value, 'siteId');
}

intelligenceRouter.get('/overview', async (req, res) => {
  const siteId = requireSiteId(req.query.siteId);
  const overview = await getIntelligenceOverview(siteId, {
    historyLimit: req.query.historyLimit,
    alertLimit: req.query.alertLimit,
  });
  res.json(overview);
});

intelligenceRouter.post('/assess', async (req, res) => {
  const siteId = requireSiteId(req.body?.siteId);
  const result = await runIntelligenceForSite(siteId, {
    generatedBy: req.body?.generatedBy,
  });
  res.status(201).json({
    intelligence: result.intelligence,
    alerts: result.alerts,
  });
});

intelligenceRouter.get('/history', async (req, res) => {
  const siteId = requireSiteId(req.query.siteId);
  const history = await listIntelligenceHistory(siteId, req.query.limit);
  res.json(history);
});

intelligenceRouter.get('/alerts', async (req, res) => {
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

intelligenceRouter.patch('/alerts/:id/status', async (req, res) => {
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

intelligenceRouter.get('/:id', async (req, res) => {
  validObjectId(req.params.id, 'intelligence id');
  const intelligence = await getIntelligenceRun(req.params.id);
  res.json(intelligence);
});

export default intelligenceRouter;
