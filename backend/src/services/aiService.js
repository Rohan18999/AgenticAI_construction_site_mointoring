import axios from 'axios';
import FormData from 'form-data';
import config from '../config/index.js';
import ApiError from '../utils/ApiError.js';
import logger from '../utils/logger.js';

/**
 * Thin HTTP client around the stateless Python AI service.
 * Node never talks to YOLO directly; it only knows the /analyze contract.
 */
async function postMedia(endpoint, field, buffer, mimetype, options) {
  const {
    annotate = true,
    timeoutMs = config.aiTimeoutMs,
    maxBytes = config.upload.maxBytes,
    label = 'image',
  } = options;

  const form = new FormData();
  form.append(field, buffer, {
    filename: field,
    contentType: mimetype,
  });
  form.append('annotate', String(annotate));

  try {
    const response = await axios.post(`${config.aiServiceUrl}${endpoint}`, form, {
      headers: form.getHeaders(),
      timeout: timeoutMs,
      maxBodyLength: maxBytes * 2,
      maxContentLength: maxBytes * 4,
      validateStatus: () => true,
    });

    if (response.status >= 200 && response.status < 300) {
      return response.data;
    }

    const detail =
      response.data?.detail || response.data?.message || `HTTP ${response.status}`;
    if (response.status === 400 || response.status === 422) {
      throw ApiError.badRequest(detail);
    }
    if (response.status === 413) throw ApiError.badRequest(`AI service rejected ${label}: ${detail}`);
    if (response.status === 415) throw ApiError.badRequest(`AI service rejected ${label} type: ${detail}`);
    if (response.status === 503) {
      throw ApiError.serviceUnavailable(`AI service unavailable: ${detail}`);
    }
    throw ApiError.badGateway(`AI service failed: ${detail}`);
  } catch (error) {
    if (error instanceof ApiError) throw error;

    if (error.code === 'ECONNREFUSED' || error.code === 'ENOTFOUND') {
      logger.error('AI service unreachable', { code: error.code, url: config.aiServiceUrl });
      throw ApiError.badGateway(
        `AI service unreachable or failed: ${error.code} (${config.aiServiceUrl})`,
      );
    }
    if (error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT') {
      logger.error('AI service timeout', { timeoutMs });
      throw ApiError.badGateway(
        `AI service timed out after ${Math.round(timeoutMs / 1000)}s`,
      );
    }

    logger.error('AI service request failed', { message: error.message });
    throw ApiError.badGateway(`AI service unreachable or failed: ${error.message}`);
  }
}

export function analyzeImage(buffer, mimetype, { annotate = true } = {}) {
  return postMedia('/analyze', 'image', buffer, mimetype, { annotate, label: 'image' });
}

export function analyzeVideo(buffer, mimetype, { annotate = true } = {}) {
  return postMedia('/analyze-video', 'video', buffer, mimetype, {
    annotate,
    timeoutMs: config.aiVideoTimeoutMs,
    maxBytes: config.upload.maxVideoBytes,
    label: 'video',
  });
}

/**
 * Send an insurance PDF to the AI service for deterministic text/OCR
 * extraction. The document is not persisted by the AI service.
 */
export function extractInsurancePdf(buffer, filename = 'policy.pdf') {
  return postMedia('/insurance/extract', 'document', buffer, 'application/pdf', {
    timeoutMs: config.aiInsuranceTimeoutMs,
    maxBytes: config.upload.maxInsuranceBytes,
    label: 'insurance PDF',
  });
}

export async function getHealth() {
  try {
    const response = await axios.get(`${config.aiServiceUrl}/health`, {
      timeout: 3000,
      validateStatus: () => true,
    });
    return response.data;
  } catch (error) {
    return { status: 'unreachable', error: error.message };
  }
}

export default { analyzeImage, analyzeVideo, extractInsurancePdf, getHealth };
