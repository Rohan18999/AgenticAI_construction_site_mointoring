import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import path from 'node:path';
import fs from 'node:fs';
import config from './config/index.js';
import logger from './utils/logger.js';
import healthRouter from './routes/health.js';
import sitesRouter from './routes/sites.js';
import monitoringRouter from './routes/monitoring.js';
import hazardsRouter from './routes/hazards.js';
import dashboardRouter from './routes/dashboard.js';
import safetyRouter from './routes/safety.js';
import complianceRouter from './routes/compliance.js';
import intelligenceRouter from './routes/intelligence.js';
import reportsRouter from './routes/reports.js';
import executiveRouter from './routes/executive.js';
import notificationsRouter from './routes/notifications.js';
import mitigationRouter from './routes/mitigation.js';
import { notFound, errorHandler } from './middleware/error.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');

  app.use(helmet({ crossOriginResourcePolicy: false }));
  app.use(
    cors({
      origin(origin, callback) {
        if (!origin || config.corsOrigins.includes('*') || config.corsOrigins.includes(origin)) {
          return callback(null, true);
        }
        return callback(new Error(`Origin ${origin} not allowed by CORS`));
      },
      credentials: false,
      exposedHeaders: ['Content-Disposition'],
    }),
  );
  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: true }));
  app.use(
    morgan(config.env === 'test' ? 'tiny' : 'dev', {
      stream: { write: (message) => logger.debug(message.trim()) },
      skip: () => config.env === 'test',
    }),
  );

  app.get('/', (req, res) => {
    res.json({
      name: 'Construction Risk Intelligence API',
      milestone: 'M4',
      docs: '/api/health',
      executive: '/api/executive/overview?siteId=',
    });
  });

  app.use('/api/health', healthRouter);
  app.use('/health', healthRouter);
  app.use('/api/sites', sitesRouter);
  app.use('/api/monitoring', monitoringRouter);
  app.use('/api/hazards', hazardsRouter);
  app.use('/api/dashboard', dashboardRouter);
  app.use('/api/safety', safetyRouter);
  app.use('/api/compliance', complianceRouter);
  app.use('/api/intelligence', intelligenceRouter);
  app.use('/api/reports', reportsRouter);
  app.use('/api/executive', executiveRouter);
  // Module 8 — notification and workflow services.
  app.use('/api/notifications', notificationsRouter);
  app.use('/api/mitigation', mitigationRouter);

  // In production the API can serve the built React application, making the
  // platform one deployable unit. Development continues to use Vite on :5173.
  if (config.serveFrontend) {
    const frontendDist = path.resolve(config.projectRoot, 'frontend', 'dist');
    if (fs.existsSync(frontendDist)) {
      app.use(express.static(frontendDist));
      app.use((req, res, next) => {
        if (req.method !== 'GET' || req.path.startsWith('/api') || req.path.startsWith('/health')) {
          return next();
        }
        return res.sendFile(path.join(frontendDist, 'index.html'), (error) => {
          if (error) next();
        });
      });
    } else {
      logger.warn('SERVE_FRONTEND is enabled but frontend/dist does not exist', {
        frontendDist,
      });
    }
  }

  app.use(notFound);
  app.use(errorHandler);

  return app;
}

export default createApp;
