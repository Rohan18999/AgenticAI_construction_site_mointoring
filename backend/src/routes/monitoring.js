import express from 'express';
import multer from 'multer';
import config from '../config/index.js';
import ApiError from '../utils/ApiError.js';
import { uploadRateLimit } from '../middleware/rateLimit.js';
import * as monitoring from '../services/monitoring.js';
import { resolveFile } from '../services/storage.js';

export const monitoringRouter = express.Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.upload.maxBytes, files: 1 },
});

function singleImage(req, res, next) {
  upload.single('image')(req, res, (error) => {
    if (!error) return next();
    if (error.code === 'LIMIT_FILE_SIZE') {
      return next(
        ApiError.badRequest(
          `Image is too large. Maximum is ${config.upload.maxBytes / 1024 / 1024} MB.`,
        ),
      );
    }
    if (error.code === 'LIMIT_UNEXPECTED_FILE') {
      return next(ApiError.badRequest('Unexpected file field. Use the multipart field name "image".'));
    }
    return next(ApiError.badRequest(error.message));
  });
}

monitoringRouter.post(
  '/upload',
  uploadRateLimit,
  singleImage,
  async (req, res) => {
    const siteId = req.body?.siteId;
    if (!siteId) throw ApiError.badRequest('siteId is required');

    const result = await monitoring.uploadAndAnalyze({
      siteId,
      file: req.file,
      annotated: req.body?.annotate !== 'false',
    });

    res.status(result.duplicated ? 200 : 201).json({
      duplicated: result.duplicated,
      image: result.image,
      detections: result.detections,
      hazards: result.hazards,
      agent: result.agent,
      safety: result.safety,
    });
  },
);

monitoringRouter.get('/images', async (req, res) => {
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 20));
  const result = await monitoring.listImages({ siteId: req.query.siteId, page, limit });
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
