import rateLimit from 'express-rate-limit';
import config from '../config/index.js';

/** Dedicated limiter for the expensive upload endpoint. */
export const uploadRateLimit = rateLimit({
  windowMs: config.rateLimit.windowMs,
  max: config.rateLimit.max,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: `Too many uploads. Limit is ${config.rateLimit.max} per ${Math.round(
      config.rateLimit.windowMs / 1000,
    )} seconds.`,
  },
});

/** Orchestration runs are expensive: limit manual full-workflow requests. */
export const workflowRateLimit = rateLimit({
  windowMs: config.rateLimit.workflowWindowMs,
  max: config.rateLimit.workflowMax,
  standardHeaders: true,
  legacyHeaders: false,
  message: {
    error: `Too many workflow runs. Limit is ${config.rateLimit.workflowMax} per ${Math.round(
      config.rateLimit.workflowWindowMs / 1000,
    )} seconds.`,
  },
});

export default uploadRateLimit;
