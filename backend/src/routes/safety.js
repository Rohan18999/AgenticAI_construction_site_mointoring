import express from 'express';
import mongoose from 'mongoose';
import Worker from '../models/Worker.js';
import Site from '../models/Site.js';
import SafetyAssessment from '../models/SafetyAssessment.js';
import SafetyAlert from '../models/SafetyAlert.js';
import ApiError from '../utils/ApiError.js';
import { assignWorkerToAssessment, workerSafetyHistory } from '../services/safetyWorkers.js';

export const safetyRouter = express.Router();

function validObjectId(value, label) {
  if (!mongoose.isValidObjectId(value)) throw ApiError.badRequest(`Invalid ${label}`);
  return value;
}

safetyRouter.post('/workers', async (req, res) => {
  const { siteId, code = '', name = '', status = 'Active' } = req.body || {};
  validObjectId(siteId, 'siteId');
  const site = await Site.findById(siteId).select('_id');
  if (!site) throw ApiError.notFound('Site not found');

  const workerCode = String(code).trim();
  const workerName = String(name).trim();
  if (!workerCode && !workerName) {
    throw ApiError.badRequest('A worker code or name is required');
  }

  const worker = await Worker.create({
    siteId,
    code: workerCode,
    name: workerName,
    status,
  });
  res.status(201).json(worker);
});

safetyRouter.get('/workers', async (req, res) => {
  const filter = {};
  if (req.query.siteId) {
    validObjectId(req.query.siteId, 'siteId');
    filter.siteId = req.query.siteId;
  }
  if (req.query.status) filter.status = req.query.status;

  const workers = await Worker.find(filter)
    .populate('siteId', 'name location')
    .sort({ createdAt: -1 });
  const histories = await workerSafetyHistory(req.query.siteId || null);
  const historyMap = new Map(histories.map((row) => [String(row._id), row]));

  res.json(
    workers.map((worker) => {
      const history = historyMap.get(String(worker._id));
      const safetyHistory = history
        ? {
            observations: history.observations,
            violations: history.violations,
            nonCompliant: history.nonCompliant,
            repeatViolations: history.repeatViolations,
            maxRepeat: history.maxRepeat || 1,
            lastObservationAt: history.lastObservationAt,
            attention:
              (history.maxRepeat || 1) >= 3 ||
              (history.repeatViolations || 0) > 0 ||
              history.nonCompliant >= 3,
          }
        : {
            observations: 0,
            violations: 0,
            nonCompliant: 0,
            repeatViolations: 0,
            maxRepeat: 1,
            lastObservationAt: null,
            attention: false,
          };
      return { ...worker.toObject(), safetyHistory };
    }),
  );
});

safetyRouter.get('/assessments', async (req, res) => {
  const filter = {};
  if (req.query.siteId) {
    validObjectId(req.query.siteId, 'siteId');
    filter.siteId = req.query.siteId;
  }
  if (req.query.imageId) {
    validObjectId(req.query.imageId, 'imageId');
    filter.imageId = req.query.imageId;
  }
  if (req.query.workerId) {
    validObjectId(req.query.workerId, 'workerId');
    filter.workerId = req.query.workerId;
  }
  if (req.query.compliant !== undefined) {
    filter.compliant = String(req.query.compliant).toLowerCase() === 'true';
  }
  if (req.query.verified !== undefined) {
    filter.verified = String(req.query.verified).toLowerCase() === 'true';
  }
  if (req.query.severity) filter.severity = req.query.severity;
  if (req.query.workerCode) filter.workerCode = String(req.query.workerCode).trim();
  if (req.query.repeated === 'true') filter.repeatCount = { $gte: 2 };

  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));
  const [items, total] = await Promise.all([
    SafetyAssessment.find(filter)
      .populate('siteId', 'name location')
      .populate('workerId', 'name code status')
      .populate('imageId', 'originalPath annotatedPath originalFilename width height')
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    SafetyAssessment.countDocuments(filter),
  ]);
  res.json({ items, total, page, limit, pages: Math.ceil(total / limit) || 1 });
});

safetyRouter.patch('/assessments/:id/worker', async (req, res) => {
  const { workerId, workerCode, workerName } = req.body || {};
  if (!workerId && !String(workerCode ?? '').trim()) {
    throw ApiError.badRequest('Provide a workerId or workerCode');
  }
  const result = await assignWorkerToAssessment(req.params.id, {
    workerId,
    workerCode,
    workerName,
  });
  res.json(result);
});

safetyRouter.get('/alerts', async (req, res) => {
  const filter = {};
  if (req.query.siteId) {
    validObjectId(req.query.siteId, 'siteId');
    filter.siteId = req.query.siteId;
  }
  if (req.query.workerId) {
    validObjectId(req.query.workerId, 'workerId');
    filter.workerId = req.query.workerId;
  }
  if (req.query.status) filter.status = req.query.status;
  if (req.query.severity) filter.severity = req.query.severity;
  if (req.query.violationType) filter.violationType = req.query.violationType;
  if (req.query.repeated === 'true') filter.violationType = /^repeat_/;

  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));
  const [items, total] = await Promise.all([
    SafetyAlert.find(filter)
      .populate('siteId', 'name location')
      .populate('workerId', 'name code')
      .populate('imageId', 'originalPath annotatedPath')
      .sort({ lastSeenAt: -1, createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    SafetyAlert.countDocuments(filter),
  ]);
  res.json({ items, total, page, limit, pages: Math.ceil(total / limit) || 1 });
});

safetyRouter.patch('/alerts/:id/status', async (req, res) => {
  const { status, reviewedBy = 'Supervisor' } = req.body || {};
  if (!['Open', 'Acknowledged', 'Resolved'].includes(status)) {
    throw ApiError.badRequest('status must be Open, Acknowledged, or Resolved');
  }
  const reviewer = String(reviewedBy).slice(0, 120);
  const updates = { status };
  if (status === 'Open') {
    updates.acknowledgedAt = null;
    updates.acknowledgedBy = '';
    updates.resolvedAt = null;
    updates.resolvedBy = '';
  }
  if (status === 'Acknowledged') {
    updates.acknowledgedAt = new Date();
    updates.acknowledgedBy = reviewer;
  }
  if (status === 'Resolved') {
    updates.resolvedAt = new Date();
    updates.resolvedBy = reviewer;
  }

  const alert = await SafetyAlert.findByIdAndUpdate(req.params.id, updates, {
    new: true,
    runValidators: true,
  });
  if (!alert) throw ApiError.notFound('Safety alert not found');
  res.json(alert);
});

export default safetyRouter;
