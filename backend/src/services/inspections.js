import mongoose from 'mongoose';
import Site from '../models/Site.js';
import Inspection, {
  INSPECTION_TYPES,
  INSPECTION_STATUSES,
  inspectionStatus,
} from '../models/Inspection.js';
import ApiError from '../utils/ApiError.js';
import logger from '../utils/logger.js';
import { notifyInspectionOverdue } from './notifications.js';

export const INSPECTION_RULES_VERSION = 'm8-inspection-v1';

/** Default requirement an inspection provides evidence for. */
export const DEFAULT_INSPECTION_REQUIREMENT = 'monitoring_inspection';

function withDerivedStatus(inspection, now = new Date()) {
  const plain = inspection.toObject ? inspection.toObject() : { ...inspection };
  plain.derivedStatus = inspectionStatus(plain, now);
  return plain;
}

export async function listInspections(siteId, filters = {}) {
  if (!mongoose.isValidObjectId(siteId)) throw ApiError.badRequest('Invalid siteId');
  const query = { siteId };
  if (filters.status) query.status = filters.status;
  if (filters.type) query.type = filters.type;
  if (filters.linkedRequirementKey) query.linkedRequirementKey = filters.linkedRequirementKey;

  const page = Math.max(1, Number.parseInt(filters.page, 10) || 1);
  const limit = Math.min(200, Math.max(1, Number.parseInt(filters.limit, 10) || 50));
  const [items, total] = await Promise.all([
    Inspection.find(query)
      .sort({ scheduledFor: -1 })
      .skip((page - 1) * limit)
      .limit(limit),
    Inspection.countDocuments(query),
  ]);
  const now = new Date();
  return {
    items: items.map((item) => withDerivedStatus(item, now)),
    total,
    page,
    limit,
    pages: Math.ceil(total / limit) || 1,
  };
}

export async function createInspection(siteId, payload = {}) {
  if (!mongoose.isValidObjectId(siteId)) throw ApiError.badRequest('Invalid siteId');
  const site = await Site.findById(siteId);
  if (!site) throw ApiError.notFound('Site not found');
  if (!payload.title) throw ApiError.badRequest('title is required');
  if (!payload.scheduledFor) throw ApiError.badRequest('scheduledFor is required');
  if (!INSPECTION_TYPES.includes(payload.type || 'Routine')) {
    throw ApiError.badRequest(`type must be one of ${INSPECTION_TYPES.join(', ')}`);
  }

  const scheduledFor = new Date(payload.scheduledFor);
  if (Number.isNaN(scheduledFor.getTime())) {
    throw ApiError.badRequest('Invalid scheduledFor date');
  }

  const inspection = await Inspection.create({
    siteId,
    type: payload.type || 'Routine',
    title: String(payload.title).slice(0, 200),
    linkedRequirementKey: String(
      payload.linkedRequirementKey || DEFAULT_INSPECTION_REQUIREMENT,
    ).slice(0, 120),
    scheduledFor,
    inspector: String(payload.inspector || '').slice(0, 120),
    zone: String(payload.zone || 'Site-wide').slice(0, 120),
    status: 'Scheduled',
    findings: String(payload.findings || '').slice(0, 4000),
    correctiveAction: String(payload.correctiveAction || '').slice(0, 4000),
    score: Number.isFinite(Number(payload.score)) ? Number(payload.score) : null,
    createdBy: String(payload.createdBy || 'Supervisor').slice(0, 120),
  });
  return withDerivedStatus(inspection);
}

export async function updateInspection(inspectionId, payload = {}) {
  if (!mongoose.isValidObjectId(inspectionId)) throw ApiError.badRequest('Invalid inspection id');
  const inspection = await Inspection.findById(inspectionId);
  if (!inspection) throw ApiError.notFound('Inspection not found');

  if (payload.status && !INSPECTION_STATUSES.includes(payload.status)) {
    throw ApiError.badRequest(`status must be one of ${INSPECTION_STATUSES.join(', ')}`);
  }
  if (payload.type && !INSPECTION_TYPES.includes(payload.type)) {
    throw ApiError.badRequest(`type must be one of ${INSPECTION_TYPES.join(', ')}`);
  }

  if (payload.type) inspection.type = payload.type;
  if (payload.title !== undefined) inspection.title = String(payload.title).slice(0, 200);
  if (payload.scheduledFor !== undefined) {
    const date = new Date(payload.scheduledFor);
    if (Number.isNaN(date.getTime())) throw ApiError.badRequest('Invalid scheduledFor date');
    inspection.scheduledFor = date;
  }
  if (payload.inspector !== undefined) {
    inspection.inspector = String(payload.inspector).slice(0, 120);
  }
  if (payload.zone !== undefined) inspection.zone = String(payload.zone).slice(0, 120);
  if (payload.linkedRequirementKey !== undefined) {
    inspection.linkedRequirementKey = String(payload.linkedRequirementKey).slice(0, 120);
  }
  if (payload.findings !== undefined) {
    inspection.findings = String(payload.findings).slice(0, 4000);
  }
  if (payload.correctiveAction !== undefined) {
    inspection.correctiveAction = String(payload.correctiveAction).slice(0, 4000);
  }
  if (payload.score !== undefined) {
    inspection.score = payload.score === null ? null : Number(payload.score);
  }

  if (payload.status === 'Completed') {
    inspection.status = 'Completed';
    inspection.completedAt = payload.completedAt ? new Date(payload.completedAt) : new Date();
  } else if (payload.status === 'Cancelled') {
    inspection.status = 'Cancelled';
  } else if (payload.status) {
    inspection.status = payload.status;
    inspection.completedAt = null;
  }

  await inspection.save();
  return withDerivedStatus(inspection);
}

/** Completed inspections inside the evidence window, newest first. */
export async function recentCompletedInspections(siteId, withinDays = 30) {
  if (!mongoose.isValidObjectId(siteId)) return [];
  const since = new Date(Date.now() - withinDays * 86_400_000);
  return Inspection.find({
    siteId,
    completedAt: { $gte: since, $ne: null },
  })
    .sort({ completedAt: -1 })
    .lean();
}

export async function inspectionSummary(siteId) {
  if (!mongoose.isValidObjectId(siteId)) throw ApiError.badRequest('Invalid siteId');
  const now = new Date();
  const inspections = await Inspection.find({ siteId }).sort({ scheduledFor: 1 }).lean();
  const derived = inspections.map((item) => ({
    ...item,
    derivedStatus: inspectionStatus(item, now),
  }));

  const upcoming = derived
    .filter((item) => item.derivedStatus === 'Scheduled')
    .sort((a, b) => new Date(a.scheduledFor) - new Date(b.scheduledFor));
  const completed = derived
    .filter((item) => item.derivedStatus === 'Completed')
    .sort((a, b) => new Date(b.completedAt) - new Date(a.completedAt));

  const lastCompleted = completed[0] || null;
  const ageDays = lastCompleted
    ? Math.floor((now - new Date(lastCompleted.completedAt)) / 86_400_000)
    : null;

  return {
    rulesVersion: INSPECTION_RULES_VERSION,
    total: derived.length,
    scheduled: upcoming.length,
    completed: completed.length,
    overdue: derived.filter((item) => item.derivedStatus === 'Overdue').length,
    cancelled: derived.filter((item) => item.derivedStatus === 'Cancelled').length,
    nextDueAt: upcoming[0]?.scheduledFor || null,
    lastCompletedAt: lastCompleted?.completedAt || null,
    daysSinceLastCompleted: ageDays,
    items: derived.slice(0, 50),
  };
}

/**
 * Mark overdue inspections and notify once per inspection. Called by the
 * scheduler; returns the number of inspections that changed state.
 */
export async function refreshOverdueInspections(now = new Date()) {
  const candidates = await Inspection.find({
    status: 'Scheduled',
    scheduledFor: { $lt: now },
  }).limit(100);
  let updated = 0;
  for (const inspection of candidates) {
    inspection.status = 'Overdue';
    await inspection.save();
    updated += 1;
    const site = await Site.findById(inspection.siteId);
    if (!site) continue;
    try {
      await notifyInspectionOverdue(site, inspection);
    } catch (error) {
      logger.warn('Inspection notification failed', {
        inspectionId: String(inspection._id),
        error: error.message,
      });
    }
  }
  return { updated };
}

export async function deleteInspectionsForSite(siteId) {
  await Inspection.deleteMany({ siteId });
}

export default {
  INSPECTION_RULES_VERSION,
  DEFAULT_INSPECTION_REQUIREMENT,
  listInspections,
  createInspection,
  updateInspection,
  recentCompletedInspections,
  inspectionSummary,
  refreshOverdueInspections,
  deleteInspectionsForSite,
};
