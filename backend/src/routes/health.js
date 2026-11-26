import express from 'express';
import mongoose from 'mongoose';
import config from '../config/index.js';
import { getHealth as getAiHealth } from '../services/aiService.js';

export const healthRouter = express.Router();

const STATES = {
  0: 'disconnected',
  1: 'connected',
  2: 'connecting',
  3: 'disconnecting',
};

healthRouter.get('/', async (req, res) => {
  const dbState = STATES[mongoose.connection.readyState] || 'unknown';
  const ai = await getAiHealth();
  const healthy = dbState === 'connected' && ai.status !== 'unreachable';

  res.status(healthy ? 200 : 503).json({
    status: healthy ? 'ok' : 'degraded',
    service: 'construction-risk-backend',
    environment: config.env,
    uptimeSeconds: Math.round(process.uptime()),
    database: { state: dbState, name: mongoose.connection.name || null },
    aiService: ai,
  });
});

export default healthRouter;
