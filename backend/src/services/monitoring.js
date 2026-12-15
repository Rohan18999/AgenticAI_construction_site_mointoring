import Site, { DEFAULT_ZONE } from '../models/Site.js';
import MonitoringImage from '../models/MonitoringImage.js';
import Hazard from '../models/Hazard.js';
import config from '../config/index.js';
import ApiError from '../utils/ApiError.js';
import logger from '../utils/logger.js';
import * as aiService from './aiService.js';
import * as storage from './storage.js';
import { run as runRiskAgent } from '../agents/siteRiskAgent.js';
import { run as runSafetyAgent, SAFETY_RULES_VERSION } from '../agents/safetyAgent.js';
import { notifySafetyAlerts } from './notifications.js';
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
  {
    type: 'video/mp4',
    test: (b) => b.slice(4, 8).toString('ascii') === 'ftyp',
  },
  {
    type: 'video/m4v',
    test: (b) => b.slice(4, 8).toString('ascii') === 'ftyp',
  },
  {
    type: 'video/quicktime',
    test: (b) => b.slice(4, 8).toString('ascii') === 'ftyp' && ['qt  ', 'moov'].includes(b.slice(8, 12).toString('ascii')),
  },
  {
    type: 'video/webm',
    test: (b) => b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3,
  },
  {
    type: 'video/x-matroska',
    test: (b) => b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3,
  },
  {
    type: 'video/x-msvideo',
    test: (b) => b.slice(0, 4).toString('ascii') === 'RIFF' && b.slice(8, 12).toString('ascii') === 'AVI ',
  },
];

const IMAGE_LABEL = 'image';
const VIDEO_LABEL = 'video';

export function isVideoMimetype(mimetype) {
  return String(mimetype || '').startsWith('video/');
}

function validateMedia(file, kind) {
  const isVideo = kind === VIDEO_LABEL;
  const field = isVideo ? 'video' : 'image';
  const allowed = isVideo ? config.upload.allowedVideoTypes : config.upload.allowedTypes;
  const maxBytes = isVideo ? config.upload.maxVideoBytes : config.upload.maxBytes;

  if (!file || !file.buffer?.length) {
    throw ApiError.badRequest(`A ${field} file is required (multipart field name: ${field})`);
  }
  if (!allowed.includes(file.mimetype)) {
    throw ApiError.badRequest(
      `Unsupported ${kind} type "${file.mimetype}". Allowed: ${allowed.join(', ')}`,
    );
  }
  if (file.size > maxBytes) {
    throw ApiError.badRequest(
      `${isVideo ? 'Video' : 'Image'} is too large (${(file.size / 1024 / 1024).toFixed(1)} MB). Maximum is ${
        maxBytes / 1024 / 1024
      } MB.`,
    );
  }
  const signatureOk = MAGIC.find((entry) => entry.type === file.mimetype)?.test(file.buffer);
  if (!signatureOk) {
    throw ApiError.badRequest(
      `File content does not match its declared ${kind} type`,
    );
  }
  return true;
}

export function validateFile(file) {
  return validateMedia(file, IMAGE_LABEL);
}

export function validateVideoFile(file) {
  return validateMedia(file, VIDEO_LABEL);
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
  const behaviorCounts = {};
  assessments.forEach((item) => {
    (item.behaviorFlags || []).forEach((flag) => {
      behaviorCounts[flag.key] = (behaviorCounts[flag.key] || 0) + 1;
    });
  });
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
    unsafeBehaviorWorkers: assessments.filter((item) => (item.behaviorFlags || []).length > 0)
      .length,
    behaviorCounts,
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
export async function persistSafetyAlerts(image, assessments) {
  if (!assessments.length) return;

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
              zone: assessment.zone || image.zone || 'Site-wide',
              title: `${violation.ppeType} safety violation`,
              message: violation.description,
              recommendation: assessment.recommendation || '',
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
    mediaType: image.mediaType || 'image',
    detections: image.detections,
    frames: image.videoFrames || [],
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

function mediaFields(analysis) {
  return {
    mediaType: analysis.mediaType || 'image',
    width: analysis.width || 0,
    height: analysis.height || 0,
    durationSec: analysis.durationSec || 0,
    fps: analysis.fps || 0,
    frameCount: analysis.frameCount || 0,
    sampledFrames: analysis.sampledFrames || 0,
    evidenceFrameIndex: analysis.evidenceFrameIndex ?? null,
    evidenceTimestampSec: analysis.evidenceTimestampSec ?? null,
    videoFrames: analysis.frames || [],
  };
}

/**
 * Full upload pipeline: validate -> dedupe -> AI -> agents -> persist.
 * Callers get either a fresh analysis or the existing one (idempotency).
 * Handles still images and sampled-frame video analysis.
 * All derived records are cleaned up if any step fails, so a retry can never
 * be blocked by orphaned assessments or alerts.
 */
export async function uploadAndAnalyze({
  siteId,
  file,
  annotated = true,
  site = null,
  zone = DEFAULT_ZONE,
  camera = '',
  sourceType = 'Upload',
} = {}) {
  if (!site) site = await Site.findById(siteId);
  if (!site) throw ApiError.notFound('Site not found');

  const mediaZone = String(zone || DEFAULT_ZONE).trim().slice(0, 120) || DEFAULT_ZONE;
  const configuredZones = (site.zones || []).map((item) => item.name).filter(Boolean);
  if (
    configuredZones.length &&
    mediaZone !== DEFAULT_ZONE &&
    !configuredZones.includes(mediaZone)
  ) {
    throw ApiError.badRequest(
      `Unknown zone "${mediaZone}". Configured zones: ${configuredZones.join(', ')}`,
    );
  }

  const isVideo = isVideoMimetype(file?.mimetype);
  if (isVideo) validateVideoFile(file);
  else validateFile(file);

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
      mediaType: isVideo ? 'video' : 'image',
      sourceType: sourceType === 'CCTV' ? 'CCTV' : 'Upload',
      camera: String(camera || '').slice(0, 120),
      zone: mediaZone,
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
    const analysis = isVideo
      ? await aiService.analyzeVideo(file.buffer, file.mimetype, { annotate: annotated })
      : await aiService.analyzeImage(file.buffer, file.mimetype, { annotate: annotated });

    const agentResult = runRiskAgent(
      {
        detections: analysis.detections || [],
        imageMeta: { width: analysis.width, height: analysis.height },
      },
      {
        siteId: image.siteId,
        imageId: image._id,
        modelVersion: analysis.modelVersion,
        zone: mediaZone,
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
        zone: mediaZone,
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

    const safetyAlerts = await SafetyAlert.find({ imageId: image._id }).sort({ createdAt: -1 });

    // Module 8: notify on new High/Critical alerts without letting a transport
    // problem fail the analysis that produced the evidence.
    try {
      await notifySafetyAlerts(site, safetyAlerts);
    } catch (notificationError) {
      logger.warn('Safety alert notification dispatch failed', {
        imageId: String(image._id),
        error: notificationError.message,
      });
    }

    image.set({
      ...mediaFields(analysis),
      status: 'Analyzed',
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

    logger.info(isVideo ? 'Video analyzed' : 'Image analyzed', {
      imageId: image._id.toString(),
      siteId: site._id.toString(),
      mediaType: image.mediaType,
      detections: image.detections.length,
      hazards: hazards.length,
      workers: assessments.length,
      violations: safetyResult.summary.violationCount,
      sampledFrames: image.sampledFrames || 0,
    });

    return {
      image,
      siteId,
      mediaType: image.mediaType,
      detections: image.detections,
      frames: image.videoFrames,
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
    logger.error('Media analysis failed', {
      imageId: image._id.toString(),
      error: error.message,
    });
    throw error;
  }
}

export async function listImages({ siteId, mediaType, page = 1, limit = 20 } = {}) {
  const filter = {};
  if (siteId) filter.siteId = siteId;
  if (mediaType === 'image' || mediaType === 'video') filter.mediaType = mediaType;
  const skip = (Math.max(1, page) - 1) * limit;
  const [items, total] = await Promise.all([
    MonitoringImage.find(filter)
      .select(
        'siteId mediaType sourceType camera zone originalFilename status width height durationSec fps sampledFrames hazardCount modelVersion inferenceMs originalPath annotatedPath createdAt analyzedAt error',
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
  if (!image) throw ApiError.notFound('Monitoring media not found');
  const hazards = await Hazard.find({ imageId: image._id }).sort({ riskScore: -1 });
  const assessments = await SafetyAssessment.find({ imageId: image._id })
    .populate('workerId', 'name code')
    .sort({ observationIndex: 1 });
  const alerts = await SafetyAlert.find({ imageId: image._id }).sort({ createdAt: -1 });
  return {
    image,
    mediaType: image.mediaType || 'image',
    frames: image.videoFrames || [],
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
  validateVideoFile,
  isVideoMimetype,
  summariseAssessments,
  persistSafetyAlerts,
  uploadAndAnalyze,
  listImages,
  getImage,
  deleteImagesForSite,
};
