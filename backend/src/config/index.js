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
    // Automated compliance/orchestration cycle, in minutes. 0 disables it.
    // The scheduler is also disabled in the test environment.
    autoOrchestrateIntervalMin:
      process.env.NODE_ENV === 'test'
        ? 0
        : int(process.env.M4_AUTO_ORCHESTRATE_INTERVAL_MIN, 0),
  },
  /**
   * Module 8 — Notification & Workflow.
   *
   * Every transport is optional. A channel with no configuration is reported
   * as `Not configured` and dispatch is recorded as `Skipped` instead of
   * silently pretending a message was delivered.
   */
  notifications: {
    enabled: process.env.NOTIFICATIONS_ENABLED !== 'false',
    email: {
      host: process.env.SMTP_HOST || '',
      port: int(process.env.SMTP_PORT, 587),
      secure: process.env.SMTP_SECURE === 'true',
      user: process.env.SMTP_USER || '',
      pass: process.env.SMTP_PASS || '',
      from: process.env.NOTIFY_EMAIL_FROM || '',
      replyTo: process.env.NOTIFY_EMAIL_REPLY_TO || '',
      /** Workspace-level recipients used when a site lists no contact. */
      to: list(process.env.NOTIFY_EMAIL_TO, []),
    },
    sms: {
      // Twilio-compatible REST endpoint. `SMS_PROVIDER_URL` is not set by
      // default, so the channel is reported as not configured.
      url:
        process.env.SMS_PROVIDER_URL ||
        (process.env.TWILIO_ACCOUNT_SID
          ? `https://api.twilio.com/2010-04-01/Accounts/${process.env.TWILIO_ACCOUNT_SID}/Messages.json`
          : ''),
      accountSid: process.env.TWILIO_ACCOUNT_SID || '',
      authToken: process.env.TWILIO_AUTH_TOKEN || '',
      apiKey: process.env.SMS_PROVIDER_TOKEN || '',
      from: process.env.SMS_FROM || '',
      to: list(process.env.NOTIFY_SMS_TO, []),
    },
    slack: { webhookUrl: process.env.SLACK_WEBHOOK_URL || '' },
    teams: { webhookUrl: process.env.TEAMS_WEBHOOK_URL || '' },
    /** Unacknowledged alerts escalate after this many minutes. 0 disables it. */
    escalationMinutes: int(process.env.ALERT_ESCALATION_MINUTES, 30),
    /** Timeout for a single HTTP transport call. */
    timeoutMs: int(process.env.NOTIFY_TIMEOUT_MS, 10_000),
  },
  serveFrontend:
    process.env.SERVE_FRONTEND === 'true' || process.env.NODE_ENV === 'production',
  /** Base URL used to build links inside notifications. */
  appBaseUrl: (process.env.APP_BASE_URL || 'http://localhost:5173').replace(/\/+$/, ''),
  projectRoot,
};

export default config;
