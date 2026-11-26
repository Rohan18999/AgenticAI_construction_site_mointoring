import Site from '../models/Site.js';
import MonitoringImage from '../models/MonitoringImage.js';
import Hazard from '../models/Hazard.js';
import config from '../config/index.js';
import ApiError from '../utils/ApiError.js';
import logger from '../utils/logger.js';
import * as aiService from './aiService.js';
import * as storage from './storage.js';
import { run as runRiskAgent } from '../agents/siteRiskAgent.js';
import { run as runSafetyAgent, SAFETY_RULES_VERSION } from '../agents/safetyAgent.js';
import SafetyAssessment from '../models/SafetyAssessment.js';
import SafetyAlert from '../models/SafetyAlert.js';

const MAGIC = [
  { type: 'image/jpeg', test: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  {
    type: 'image/png',
    test: (b) => b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47,
  },
  {
    type: 'image/webp',
    test: (b) =>
      b.slice(0, 4).toString('ascii') === 'RIFF' && b.slice(8, 12).toString('ascii') === 'WEBP',
  },
];

export function validateFile(file) {
  if (!file || !file.buffer?.length) {
    throw ApiError.badRequest('An image file is required (multipart field name: image)');
  }
  if (!config.upload.allowedTypes.includes(file.mimetype)) {
    throw ApiError.badRequest(
      `Unsupported image type "${file.mimetype}". Allowed: ${config.upload.allowedTypes.join(', ')}`,
    );
  }
  if (file.size > config.upload.maxBytes) {
    throw ApiError.badRequest(
      `Image is too large (${(file.size / 1024 / 1024).toFixed(1)} MB). Maximum is ${
        config.upload.maxBytes / 1024 / 1024
      } MB.`,
    );
  }
  const signatureOk = MAGIC.find((entry) => entry.type === file.mimetype)?.test(file.buffer);
  if (!signatureOk) {
    throw ApiError.badRequest('File content does not match its declared image type');
  }
  return true;
}

function decodeAnnotated(annotatedImage) {
  if (!annotatedImage || typeof annotatedImage !== 'string') return null;
  const base64 = annotatedImage.includes(',')
    ? annotatedImage.slice(annotatedImage.indexOf(',') + 1)
    : annotatedImage;
  try {
    return Buffer.from(base64, 'base64');
  } catch {
    return null;
  }
}

/**
 * Single source of truth for the safety summary returned by the API. The
 * dashboard reads the same semantics (compliant = fully verified, no
 * violation) so numbers never disagree between screens.
 */
export function summariseAssessments(assessments = []) {
  const totalWorkers = assessments.length;
  const compliantWorkers = assessments.filter((item) => item.compliant).length;
  const verifiedWorkers = assessments.filter((item) => item.verified).length;
  const fullyVerifiedCompliant = assessments.filter(
    (item) => item.compliant && item.verified,
  ).length;
  const violationWorkers = assessments.filter((item) => item.violations?.length).length;
  const unverifiedWorkers = assessments.filter(
    (item) => !item.violations?.length && (item.unknownItems?.length || 0) > 0,
  ).length;
  const violationCount = assessments.reduce(
    (count, item) => count + (item.violations?.length || 0),
    0,
  );
  const unknownItemCount = assessments.reduce(
    (count, item) => count + (item.unknownItems?.length || 0),
    0,
  );
  return {
    rulesVersion: assessments[0]?.rulesVersion || SAFETY_RULES_VERSION,
    requiredPpe: assessments[0]?.requiredPpe || [],
    totalWorkers,
    verifiedWorkers,
    verifiedCoverage: totalWorkers
      ? Math.round((verifiedWorkers / totalWorkers) * 10000) / 100
      : 0,
    compliantWorkers,
    fullyVerifiedCompliant,
    violationWorkers,
    unverifiedWorkers,
    nonCompliantWorkers: totalWorkers - compliantWorkers,
    complianceRate: totalWorkers
      ? Math.round((compliantWorkers / totalWorkers) * 10000) / 100
      : 0,
    verifiedComplianceRate: verifiedWorkers
      ? Math.round((fullyVerifiedCompliant / verifiedWorkers) * 10000) / 100
      : 0,
    violationCount,
    unknownItemCount,
  };
}

/**
 * Create or refresh one alert per (assessment, violation type). Distinct
 * workers therefore keep distinct alerts, while re-processing the same
 * observation only bumps `occurrences`.
 */
export async function persistSafetyAlerts(image, assessments) {  if (!assessments.length) return;

  const now = new Date();
  const operations = [];
  for (const assessment of assessments) {
    for (const violation of assessment.violations || []) {
      const dedupeKey = `${image.siteId}:${assessment._id}:${violation.type}`;
      operations.push({
        updateOne: {
          filter: { dedupeKey },
          update: {
            $setOnInsert: {
              siteId: image.siteId,
              imageId: image._id,
              assessmentId: assessment._id,
              workerId: assessment.workerId || null,
              workerCode: assessment.workerCode || '',
              violationType: violation.type,
              ppeType: violation.ppeType,
              severity: violation.severity,
              title: `${violation.ppeType} safety violation`,
              message: violation.description,
              dedupeKey,
              status: 'Open',
              firstSeenAt: now,
            },
            $set: { lastSeenAt: now },
            $inc: { occurrences: 1 },
          },
          upsert: true,
        },
      });
    }
  }

  if (!operations.length) return;
  try {
    await SafetyAlert.bulkWrite(operations, { ordered: false });
  } catch (error) {
    // A concurrent identical upload can race the upsert; the unique index
    // turns that into a duplicate-key error which is safe to ignore.
    if (error?.code !== 11000 && error?.writeErrors?.some((item) => item.code !== 11000)) {
      throw error;
    }
  }
}

async function existingAnalysis(image, siteId) {
  const hazards = await Hazard.find({ imageId: image._id }).sort({ riskScore: -1 });
  const assessments = await SafetyAssessment.find({ imageId: image._id }).sort({
    observationIndex: 1,
  });
  const alerts = await SafetyAlert.find({ imageId: image._id }).sort({ createdAt: -1 });
  return {
    image,
    siteId,
    detections: image.detections,
    hazards,
    safety: {
      assessments,
      alerts,
      summary: summariseAssessments(assessments),
    },
    duplicated: true,
    agent: {
      hazardCount: hazards.length,
      rulesVersion: hazards[0]?.rationale?.ruleVersion || '',
    },
  };
}

/**
 * Full upload pipeline: validate -> dedupe -> AI -> agents -> persist.
 * Callers get either a fresh analysis or the existing one (idempotency).
 * All derived records are cleaned up if any step fails, so a retry can never
 * be blocked by orphaned assessments or alerts.
 */
export async function uploadAndAnalyze({ siteId, file, annotated = true, site = null } = {}) {
  if (!site) site = await Site.findById(siteId);
  if (!site) throw ApiError.notFound('Site not found');

  validateFile(file);
  const fileHash = storage.sha256(file.buffer);

  const existing = await MonitoringImage.findOne({ siteId, fileHash });
  if (existing) {
    if (existing.status === 'Failed') {
      await MonitoringImage.deleteOne({ _id: existing._id });
    } else {
      return existingAnalysis(existing, siteId);
    }
  }

  let image;
  try {
    image = await MonitoringImage.create({
      siteId,
      fileHash,
      originalFilename: file.originalname || '',
      mimetype: file.mimetype,
      size: file.size,
      status: 'Analyzing',
    });
  } catch (error) {
    // Concurrency backstop: the unique index caught a parallel duplicate.
    if (error.code === 11000) {
      const raced = await MonitoringImage.findOne({ siteId, fileHash });
      if (raced) return existingAnalysis(raced, siteId);
    }
    throw error;
  }

  let originalPath = '';
  let annotatedPath = '';

  try {
    const analysis = await aiService.analyzeImage(file.buffer, file.mimetype, { annotated });

    const agentResult = runRiskAgent(
      {
        detections: analysis.detections || [],
        imageMeta: { width: analysis.width, height: analysis.height },
      },
      {
        siteId: image.siteId,
        imageId: image._id,
        modelVersion: analysis.modelVersion,
      },
    );

    // Persist files first: a storage failure must not leave hazard records behind.
    const original = await storage.saveBuffer('original', file.buffer, file.mimetype);
    originalPath = original.relativePath;

    const annotatedBuffer = decodeAnnotated(analysis.annotatedImage);
    if (annotatedBuffer) {
      const annotatedFile = await storage.saveBuffer('annotated', annotatedBuffer, 'image/jpeg');
      annotatedPath = annotatedFile.relativePath;
    }

    if (agentResult.hazards.length) {
      await Hazard.insertMany(agentResult.hazards);
    }

    const safetyResult = runSafetyAgent(
      {
        detections: analysis.detections || [],
        imageMeta: { width: analysis.width, height: analysis.height },
      },
      {
        siteId: image.siteId,
        imageId: image._id,
        requiredPpe: site.requiredPpe,
      },
    );

    if (safetyResult.assessments.length) {
      const assessments = safetyResult.assessments.map((assessment) => ({
        ...assessment,
        rulesVersion: SAFETY_RULES_VERSION,
        requiredPpe: safetyResult.summary.requiredPpe,
      }));
      await SafetyAssessment.insertMany(assessments);
    }

    const assessments = await SafetyAssessment.find({ imageId: image._id }).sort({
      observationIndex: 1,
    });

    await persistSafetyAlerts(image, assessments);

    image.set({
      status: 'Analyzed',
      width: analysis.width || 0,
      height: analysis.height || 0,
      detections: analysis.detections || [],
      hazardCount: agentResult.hazards.length,
      modelVersion: analysis.modelVersion || '',
      inferenceMs: analysis.inferenceMs || 0,
      originalPath,
      annotatedPath,
      analyzedAt: new Date(),
      error: '',
    });
    await image.save();

    const hazards = await Hazard.find({ imageId: image._id }).sort({ riskScore: -1 });
    const safetyAlerts = await SafetyAlert.find({ imageId: image._id }).sort({ createdAt: -1 });

    logger.info('Image analyzed', {
      imageId: image._id.toString(),
      siteId: site._id.toString(),
      detections: image.detections.length,
      hazards: hazards.length,
      workers: assessments.length,
      violations: safetyResult.summary.violationCount,
    });

    return {
      image,
      siteId,
      detections: image.detections,
      hazards,
      duplicated: false,
      agent: agentResult.summary,
      safety: {
        assessments,
        alerts: safetyAlerts,
        summary: summariseAssessments(assessments),
      },
    };
  } catch (error) {
    // Remove every derived record so no orphan can suppress future alerts.
    await Promise.allSettled([
      Hazard.deleteMany({ imageId: image._id }),
      SafetyAssessment.deleteMany({ imageId: image._id }),
      SafetyAlert.deleteMany({ imageId: image._id }),
      originalPath ? storage.removeStoredFile(originalPath) : null,
      annotatedPath ? storage.removeStoredFile(annotatedPath) : null,
    ]);
    image.set({
      status: 'Failed',
      error: error.message,
      analyzedAt: new Date(),
    });
    await image.save();
    logger.error('Image analysis failed', {
      imageId: image._id.toString(),
      error: error.message,
    });
    throw error;
  }
}

export async function listImages({ siteId, page = 1, limit = 20 } = {}) {
  const filter = siteId ? { siteId } : {};
  const skip = (Math.max(1, page) - 1) * limit;
  const [items, total] = await Promise.all([
    MonitoringImage.find(filter)
      .select(
        'siteId originalFilename status width height hazardCount modelVersion inferenceMs originalPath annotatedPath createdAt analyzedAt error',
      )
      .populate('siteId', 'name location')
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit),
    MonitoringImage.countDocuments(filter),
  ]);
  return { items, total, page: Number(page), limit: Number(limit) };
}

export async function getImage(id) {
  const image = await MonitoringImage.findById(id).populate('siteId', 'name location');
  if (!image) throw ApiError.notFound('Monitoring image not found');
  const hazards = await Hazard.find({ imageId: image._id }).sort({ riskScore: -1 });
  const assessments = await SafetyAssessment.find({ imageId: image._id })
    .populate('workerId', 'name code')
    .sort({ observationIndex: 1 });
  const alerts = await SafetyAlert.find({ imageId: image._id }).sort({ createdAt: -1 });
  return {
    image,
    hazards,
    safety: {
      assessments,
      alerts,
      summary: summariseAssessments(assessments),
    },
  };
}

export async function deleteImagesForSite(siteId) {
  const images = await MonitoringImage.find({ siteId }).select('originalPath annotatedPath');
  const imageIds = images.map((image) => image._id);
  await SafetyAlert.deleteMany({ $or: [{ siteId }, { imageId: { $in: imageIds } }] });
  await SafetyAssessment.deleteMany({ $or: [{ siteId }, { imageId: { $in: imageIds } }] });
  await Promise.all(
    images.flatMap((image) => [
      storage.removeStoredFile(image.originalPath),
      storage.removeStoredFile(image.annotatedPath),
    ]),
  );
  await MonitoringImage.deleteMany({ siteId });
}

export default {
  validateFile,
  summariseAssessments,
  persistSafetyAlerts,
  uploadAndAnalyze,
  listImages,
  getImage,
  deleteImagesForSite,
};
