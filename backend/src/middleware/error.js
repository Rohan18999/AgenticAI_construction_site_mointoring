import mongoose from 'mongoose';
import ApiError from '../utils/ApiError.js';
import logger from '../utils/logger.js';

export function notFound(req, res) {
  res.status(404).json({ error: 'Route not found', path: req.originalUrl });
}

// eslint-disable-next-line no-unused-vars
export function errorHandler(error, req, res, next) {
  if (error instanceof ApiError) {
    const body = { error: error.message };
    if (error.details) body.details = error.details;
    return res.status(error.statusCode).json(body);
  }

  if (error instanceof mongoose.Error.ValidationError) {
    return res.status(400).json({
      error: 'Validation failed',
      details: Object.values(error.errors).map((item) => item.message),
    });
  }

  if (error instanceof mongoose.Error.CastError) {
    return res.status(400).json({ error: `Invalid ${error.path}` });
  }

  if (error.code === 11000) {
    return res.status(409).json({ error: 'Duplicate record', details: error.keyValue });
  }

  logger.error('Unhandled request error', {
    message: error.message,
    stack: error.stack,
    path: req.originalUrl,
    method: req.method,
  });

  return res.status(500).json({ error: 'Internal server error' });
}

export default { notFound, errorHandler };
