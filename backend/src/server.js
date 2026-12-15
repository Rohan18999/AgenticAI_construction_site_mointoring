import mongoose from 'mongoose';
import config from './config/index.js';
import { createApp } from './app.js';
import logger from './utils/logger.js';
import { ensureDirs } from './services/storage.js';
import InsurancePolicy from './models/InsurancePolicy.js';
import InsuranceDocument from './models/InsuranceDocument.js';
import ExecutiveAlert from './models/ExecutiveAlert.js';
import WorkflowRun from './models/WorkflowRun.js';
import ProjectIntelligence from './models/ProjectIntelligence.js';
import ProjectReport from './models/ProjectReport.js';
import Notification from './models/Notification.js';
import MitigationTask from './models/MitigationTask.js';
import Attendance from './models/Attendance.js';
import Inspection from './models/Inspection.js';
import { startScheduler } from './services/scheduler.js';

async function main() {
  await ensureDirs();
  await mongoose.connect(config.mongodbUri, { serverSelectionTimeoutMS: 8000 });
  logger.info('MongoDB connected', {
    database: mongoose.connection.name,
    host: mongoose.connection.host,
  });

  // The single-policy design enforced a unique siteId index. Sync indexes on
  // startup so an existing development database can store multiple policies.
  // M4 adds unique dedupe/idempotency keys for alerts and workflow runs.
  await Promise.all([
    InsurancePolicy.syncIndexes(),
    InsuranceDocument.syncIndexes(),
    ExecutiveAlert.syncIndexes(),
    WorkflowRun.syncIndexes(),
    ProjectIntelligence.syncIndexes(),
    ProjectReport.syncIndexes(),
    Notification.syncIndexes(),
    MitigationTask.syncIndexes(),
    Attendance.syncIndexes(),
    Inspection.syncIndexes(),
  ]);

  const app = createApp();
  const server = app.listen(config.port, () => {
    logger.info('Backend listening', {
      url: `http://127.0.0.1:${config.port}`,
      aiService: config.aiServiceUrl,
      uploads: config.upload.dir,
    });
    const scheduler = startScheduler();
    logger.info('Scheduler state', scheduler);
  });

  const shutdown = async (signal) => {
    logger.info('Shutting down', { signal });
    server.close(async () => {
      await mongoose.disconnect();
      process.exit(0);
    });
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((error) => {
  logger.error('Fatal startup error', { message: error.message, stack: error.stack });
  process.exit(1);
});
