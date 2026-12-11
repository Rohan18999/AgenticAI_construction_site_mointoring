import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const backendRoot = path.resolve(here, '..', '..');
const projectRoot = path.resolve(backendRoot, '..');

function int(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function list(value, fallback) {
  if (!value) return fallback;
  return value.split(',').map((item) => item.trim()).filter(Boolean);
}

const mongodbUri = process.env.MONGODB_URI;
if (!mongodbUri) {
  throw new Error(
    'MONGODB_URI is not set. Add your MongoDB Atlas connection string to backend/.env ' +
      '(see backend/.env.example).',
  );
}

export const config = {
  env: process.env.NODE_ENV || 'development',
  port: int(process.env.PORT, 4100),
  mongodbUri,
  aiServiceUrl: (process.env.AI_SERVICE_URL || 'http://127.0.0.1:8000').replace(/\/+$/, ''),
  aiTimeoutMs: int(process.env.AI_TIMEOUT_MS, 60_000),
  aiVideoTimeoutMs: int(process.env.AI_VIDEO_TIMEOUT_MS, 240_000),
  aiInsuranceTimeoutMs: int(process.env.AI_INSURANCE_TIMEOUT_MS, 120_000),
  upload: {
    dir: path.resolve(backendRoot, process.env.UPLOAD_DIR || '../uploads'),
    maxBytes: int(process.env.MAX_UPLOAD_MB, 10) * 1024 * 1024,
    maxVideoBytes: int(process.env.MAX_VIDEO_MB, 120) * 1024 * 1024,
    maxInsuranceBytes: int(process.env.MAX_INSURANCE_MB, 15) * 1024 * 1024,
    maxInsurancePages: int(process.env.MAX_INSURANCE_PAGES, 25),
    allowedTypes: list(process.env.ALLOWED_IMAGE_TYPES, [
      'image/jpeg',
      'image/png',
      'image/webp',
    ]),
    allowedVideoTypes: list(process.env.ALLOWED_VIDEO_TYPES, [
      'video/mp4',
      'video/webm',
      'video/quicktime',
      'video/x-msvideo',
      'video/x-matroska',
    ]),
  },
  corsOrigins: list(process.env.CORS_ORIGIN, [
    'http://localhost:5173',
    'http://127.0.0.1:5173',
  ]),
  rateLimit: {
    windowMs: int(process.env.UPLOAD_RATE_WINDOW_MS, 60_000),
    max: int(process.env.UPLOAD_RATE_MAX, 20),
    workflowWindowMs: int(process.env.WORKFLOW_RATE_WINDOW_MS, 60_000),
    workflowMax: int(process.env.WORKFLOW_RATE_MAX, 6),
  },
  m4: {
    // Automatic orchestration after a successful monitoring upload. Disabled
    // in the test environment so API tests stay deterministic.
    autoOrchestrate:
      process.env.M4_AUTO_ORCHESTRATE !== 'false' && process.env.NODE_ENV !== 'test',
  },
  serveFrontend:
    process.env.SERVE_FRONTEND === 'true' || process.env.NODE_ENV === 'production',
  projectRoot,
};

export default config;
