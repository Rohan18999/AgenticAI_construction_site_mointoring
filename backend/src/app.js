import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import config from './config/index.js';
import logger from './utils/logger.js';
import healthRouter from './routes/health.js';
import sitesRouter from './routes/sites.js';
import monitoringRouter from './routes/monitoring.js';
import hazardsRouter from './routes/hazards.js';
import dashboardRouter from './routes/dashboard.js';
import safetyRouter from './routes/safety.js';
import complianceRouter from './routes/compliance.js';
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
      milestone: 'M3',
      docs: '/api/health',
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

  app.use(notFound);
  app.use(errorHandler);

  return app;
}

export default createApp;
