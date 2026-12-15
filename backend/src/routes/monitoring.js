import express from 'express';
import multer from 'multer';
import config from '../config/index.js';
import ApiError from '../utils/ApiError.js';
import { uploadRateLimit } from '../middleware/rateLimit.js';
import * as monitoring from '../services/monitoring.js';
import { resolveFile } from '../services/storage.js';
import { scheduleProjectWorkflow } from '../services/orchestrator.js';

export const monitoringRouter = express.Router();

const imageUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.upload.maxBytes, files: 1 },
});

const videoUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.upload.maxVideoBytes, files: 1 },
});

function wrapUpload(upload, field, label, maxBytes) {
  return function handle(req, res, next) {
    upload.single(field)(req, res, (error) => {
      if (!error) return next();
      if (error.code === 'LIMIT_FILE_SIZE') {
        return next(
          ApiError.badRequest(
            `${label} is too large. Maximum is ${maxBytes / 1024 / 1024} MB.`,
          ),
        );
      }
      if (error.code === 'LIMIT_UNEXPECTED_FILE') {
        return next(
          ApiError.badRequest(`Unexpected file field. Use the multipart field name "${field}".`),
        );
      }
      return next(ApiError.badRequest(error.message));
    });
  };
}

const singleImage = wrapUpload(imageUpload, 'image', 'Image', config.upload.maxBytes);
const singleVideo = wrapUpload(videoUpload, 'video', 'Video', config.upload.maxVideoBytes);

function respond(res, result) {
  // M4 orchestration: a successful new analysis flows through the existing
  // agents, the Intelligence Engine and the Reporting Agent without blocking
  // the upload response. Duplicate uploads reuse their existing workflow.
  if (
    config.m4.autoOrchestrate &&
    !result.duplicated &&
    result.image?.status === 'Analyzed'
  ) {
    scheduleProjectWorkflow(result.image.siteId || result.siteId, {
      trigger: 'monitoring',
      requestedBy: 'Automatic monitoring pipeline',
      idempotencyKey: `monitoring:${result.image._id}`,
    });
  }

  res.status(result.duplicated ? 200 : 201).json({
    duplicated: result.duplicated,
    mediaType: result.mediaType || result.image?.mediaType || 'image',
    image: result.image,
    detections: result.detections,
    frames: result.frames || [],
    hazards: result.hazards,
    agent: result.agent,
    safety: result.safety,
  });
}

monitoringRouter.post('/upload', uploadRateLimit, singleImage, async (req, res) => {
  const siteId = req.body?.siteId;
  if (!siteId) throw ApiError.badRequest('siteId is required');

  const result = await monitoring.uploadAndAnalyze({
    siteId,
    file: req.file,
    annotated: req.body?.annotate !== 'false',
    zone: req.body?.zone || undefined,
  });

  respond(res, result);
});

monitoringRouter.post('/upload-video', uploadRateLimit, singleVideo, async (req, res) => {
  const siteId = req.body?.siteId;
  if (!siteId) throw ApiError.badRequest('siteId is required');

  const result = await monitoring.uploadAndAnalyze({
    siteId,
    file: req.file,
    annotated: req.body?.annotate !== 'false',
    zone: req.body?.zone || undefined,
  });

  respond(res, result);
});

/**
 * CCTV / NVR snapshot ingest.
 *
 * A camera gateway pushes one still frame; the analysis pipeline is identical
 * to a manual upload. The platform does not hold camera credentials or pull an
 * RTSP stream, which keeps the integration inside the existing validation,
 * deduplication and audit boundary.
 */
monitoringRouter.post('/snapshot', uploadRateLimit, singleImage, async (req, res) => {
  const siteId = req.body?.siteId;
  if (!siteId) throw ApiError.badRequest('siteId is required');
  const camera = String(req.body?.camera || '').trim();
  if (!camera) throw ApiError.badRequest('camera is required for a CCTV snapshot');

  const result = await monitoring.uploadAndAnalyze({
    siteId,
    file: req.file,
    annotated: req.body?.annotate !== 'false',
    zone: req.body?.zone || undefined,
    camera,
    sourceType: 'CCTV',
  });

  respond(res, result);
});

monitoringRouter.get('/images', async (req, res) => {
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));
  const result = await monitoring.listImages({
    siteId: req.query.siteId,
    mediaType: req.query.mediaType,
    page,
    limit,
  });
  res.json(result);
});

monitoringRouter.get('/images/:id', async (req, res) => {
  const result = await monitoring.getImage(req.params.id);
  res.json(result);
});

monitoringRouter.get('/files/:category/:filename', async (req, res, next) => {
  const { category, filename } = req.params;
  if (filename.includes('..')) throw ApiError.badRequest('Invalid filename');
  const absolute = resolveFile(category, filename);
  res.sendFile(absolute, (error) => {
    if (!error) return;
    if (res.headersSent) return;
    next(error.code === 'ENOENT' ? ApiError.notFound('File not found') : error);
  });
});

export default monitoringRouter;
