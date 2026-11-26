import axios from 'axios';
import FormData from 'form-data';
import config from '../config/index.js';
import ApiError from '../utils/ApiError.js';
import logger from '../utils/logger.js';

/**
 * Thin HTTP client around the stateless Python AI service.
 * Node never talks to YOLO directly; it only knows the /analyze contract.
 */
export async function analyzeImage(buffer, mimetype, { annotate = true } = {}) {
  const form = new FormData();
  form.append('image', buffer, {
    filename: 'upload',
    contentType: mimetype,
  });
  form.append('annotate', String(annotate));

  try {
    const response = await axios.post(`${config.aiServiceUrl}/analyze`, form, {
      headers: form.getHeaders(),
      timeout: config.aiTimeoutMs,
      maxBodyLength: config.upload.maxBytes * 2,
      maxContentLength: config.upload.maxBytes * 4,
      validateStatus: () => true,
    });

    if (response.status >= 200 && response.status < 300) {
      return response.data;
    }

    const detail =
      response.data?.detail || response.data?.message || `HTTP ${response.status}`;
    if (response.status === 413) throw ApiError.badRequest(`AI service rejected image: ${detail}`);
    if (response.status === 415) throw ApiError.badRequest(`AI service rejected image type: ${detail}`);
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
      logger.error('AI service timeout', { timeoutMs: config.aiTimeoutMs });
      throw ApiError.badGateway(
        `AI service timed out after ${Math.round(config.aiTimeoutMs / 1000)}s`,
      );
    }

    logger.error('AI service request failed', { message: error.message });
    throw ApiError.badGateway(`AI service unreachable or failed: ${error.message}`);
  }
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

export default { analyzeImage, getHealth };
