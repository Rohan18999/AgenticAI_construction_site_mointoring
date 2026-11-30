import express from 'express';
import mongoose from 'mongoose';
import Hazard from '../models/Hazard.js';
import MonitoringImage from '../models/MonitoringImage.js';
import ApiError from '../utils/ApiError.js';

export const hazardsRouter = express.Router();

const STATUSES = ['Open', 'Acknowledged', 'In Progress', 'Resolved', 'Dismissed'];
const RISK_LEVELS = ['Low', 'Medium', 'High', 'Critical'];

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

hazardsRouter.get('/', async (req, res) => {
  const {
    status,
    riskLevel,
    category,
    siteId,
    q,
    minRisk,
    sort = 'newest',
    page = 1,
    limit = 20,
  } = req.query;

  if (siteId && !mongoose.isValidObjectId(siteId)) {
    throw ApiError.badRequest('Invalid siteId');
  }

  const filter = {};
  if (status) filter.status = status;
  if (riskLevel) filter.riskLevel = riskLevel;
  if (category) filter.category = category;
  if (siteId) filter.siteId = siteId;
  if (minRisk) {
    const score = Number(minRisk);
    if (!Number.isFinite(score)) throw ApiError.badRequest('minRisk must be a number');
    filter.riskScore = { $gte: score };
  }
  if (q) {
    const regex = new RegExp(escapeRegex(String(q).trim()), 'i');
    filter.$or = [
      { hazardType: regex },
      { description: regex },
      { recommendation: regex },
      { className: regex },
    ];
  }

  const sortMap = {
    newest: { detectedAt: -1 },
    oldest: { detectedAt: 1 },
    risk: { riskScore: -1, detectedAt: -1 },
    severity: { severity: -1, likelihood: -1 },
  };
  const sortSpec = sortMap[sort] || sortMap.newest;
  const pageNum = Math.max(1, Number.parseInt(page, 10) || 1);
  const limitNum = Math.min(100, Math.max(1, Number.parseInt(limit, 10) || 20));

  const [items, total] = await Promise.all([
    Hazard.find(filter)
      .populate('siteId', 'name location')
      .populate(
        'imageId',
        'originalPath annotatedPath originalFilename width height mediaType durationSec evidenceTimestampSec',
      )
      .sort(sortSpec)
      .skip((pageNum - 1) * limitNum)
      .limit(limitNum),
    Hazard.countDocuments(filter),
  ]);

  res.json({
    items,
    total,
    page: pageNum,
    limit: limitNum,
    pages: Math.ceil(total / limitNum) || 1,
  });
});

hazardsRouter.get('/site/:siteId', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.siteId)) {
    throw ApiError.badRequest('Invalid siteId');
  }
  const hazards = await Hazard.find({ siteId: req.params.siteId })
    .populate(
      'imageId',
      'originalPath annotatedPath width height mediaType durationSec evidenceTimestampSec',
    )
    .sort({ riskScore: -1, detectedAt: -1 });
  res.json({ items: hazards, total: hazards.length });
});

hazardsRouter.get('/:id', async (req, res) => {
  const hazard = await Hazard.findById(req.params.id)
    .populate('siteId', 'name location description status')
    .populate(
      'imageId',
      'originalPath annotatedPath originalFilename width height mediaType durationSec evidenceTimestampSec videoFrames detections modelVersion createdAt',
    );
  if (!hazard) throw ApiError.notFound('Hazard not found');
  res.json(hazard);
});

hazardsRouter.patch('/:id/status', async (req, res) => {
  const { status, reviewedBy = 'Supervisor' } = req.body || {};
  if (!status || !STATUSES.includes(status)) {
    throw ApiError.badRequest(`status must be one of: ${STATUSES.join(', ')}`);
  }

  const hazard = await Hazard.findByIdAndUpdate(
    req.params.id,
    {
      status,
      reviewedAt: new Date(),
      reviewedBy: String(reviewedBy).slice(0, 120),
    },
    { new: true, runValidators: true },
  )
    .populate('siteId', 'name location')
    .populate('imageId', 'originalPath annotatedPath width height');

  if (!hazard) throw ApiError.notFound('Hazard not found');
  res.json(hazard);
});

export { STATUSES, RISK_LEVELS };
export default hazardsRouter;
