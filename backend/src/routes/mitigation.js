import express from 'express';
import mongoose from 'mongoose';
import ApiError from '../utils/ApiError.js';
import ProjectIntelligence from '../models/ProjectIntelligence.js';
import MitigationTask from '../models/MitigationTask.js';
import {
  syncMitigationTasks,
  listMitigationTasks,
  createMitigationTask,
  updateMitigationTask,
  mitigationSummary,
} from '../services/mitigation.js';

export const mitigationRouter = express.Router();

function requireSiteId(value) {
  if (!value) throw ApiError.badRequest('siteId is required');
  if (!mongoose.isValidObjectId(value)) throw ApiError.badRequest('Invalid siteId');
  return value;
}

mitigationRouter.get('/tasks', async (req, res) => {
  const siteId = requireSiteId(req.query.siteId);
  res.json(await listMitigationTasks(siteId, req.query));
});

mitigationRouter.get('/summary', async (req, res) => {
  const siteId = requireSiteId(req.query.siteId);
  res.json(await mitigationSummary(siteId));
});

mitigationRouter.post('/tasks', async (req, res) => {
  const { siteId, ...payload } = req.body || {};
  requireSiteId(siteId);
  const task = await createMitigationTask(siteId, payload);
  res.status(201).json(task);
});

mitigationRouter.patch('/tasks/:id', async (req, res) => {
  const task = await updateMitigationTask(req.params.id, req.body || {});
  res.json(task);
});

/**
 * Refresh the mitigation register from the latest intelligence run.
 *
 * This is also called by the orchestration workflow, so a manual refresh is
 * only needed if the workflow reported a failure.
 */
mitigationRouter.post('/sync', async (req, res) => {
  const siteId = requireSiteId(req.body?.siteId || req.query.siteId);
  const intelligence = await ProjectIntelligence.findOne({ siteId }).sort({ generatedAt: -1 });
  if (!intelligence) {
    throw ApiError.badRequest(
      'No intelligence run exists for this site. Run the intelligence engine or the project workflow first.',
    );
  }
  const result = await syncMitigationTasks(siteId, intelligence);
  res.json({
    created: result.created,
    updated: result.updated,
    open: await MitigationTask.countDocuments({
      siteId,
      status: { $in: ['Open', 'In Progress', 'Blocked'] },
    }),
    summary: await mitigationSummary(siteId),
  });
});

export default mitigationRouter;
