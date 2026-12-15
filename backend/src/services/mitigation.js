import mongoose from 'mongoose';
import Site from '../models/Site.js';
import MitigationTask, { MITIGATION_STATUSES } from '../models/MitigationTask.js';
import ProjectIntelligence from '../models/ProjectIntelligence.js';
import ApiError from '../utils/ApiError.js';
import logger from '../utils/logger.js';
import { notifyMitigationTask } from './notifications.js';

export const MITIGATION_RULES_VERSION = 'm8-mitigation-v1';

const PRIORITY_RANK = { P1: 1, P2: 2, P3: 3 };
const OPEN_STATUSES = ['Open', 'In Progress', 'Blocked'];

/** Stable key for a recommendation, derived from its explicit key or title. */
export function recommendationKey(recommendation, index = 0) {
  if (recommendation?.key) return String(recommendation.key).slice(0, 120);
  const slug = String(recommendation?.title || `recommendation-${index}`)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100);
  return `${recommendation?.priority || 'P3'}:${slug || index}`;
}

function ownerFromContacts(site) {
  const contacts = site?.notificationContacts || [];
  const preferred = ['Safety Officer', 'Supervisor', 'Manager'];
  for (const role of preferred) {
    const contact = contacts.find((item) => item.role === role);
    if (contact?.name) return { owner: contact.name, ownerEmail: contact.email || '' };
  }
  return { owner: '', ownerEmail: '' };
}

function dueDateFor(recommendation, now) {
  const days = Number.isFinite(recommendation?.dueInDays) ? recommendation.dueInDays : 7;
  return new Date(now.getTime() + days * 86_400_000);
}

/**
 * Turn the latest intelligence recommendations into mitigation tasks.
 *
 * Existing tasks keep their owner, status and closure notes; only the
 * descriptive fields and due date are refreshed. Closed tasks are never
 * reopened by a re-run, so history stays intact.
 */
export async function syncMitigationTasks(siteId, intelligence, options = {}) {
  if (!intelligence) return { created: 0, updated: 0, tasks: [] };
  const now = options.now ? new Date(options.now) : new Date();
  const site = options.site || (await Site.findById(siteId));
  if (!site) throw ApiError.notFound('Site not found');

  const { owner, ownerEmail } = ownerFromContacts(site);
  const recommendations = (intelligence.recommendations || []).slice(0, 10);
  const created = [];
  let updated = 0;

  for (let index = 0; index < recommendations.length; index += 1) {
    const recommendation = recommendations[index];
    const key = recommendationKey(recommendation, index);
    const dueAt = dueDateFor(recommendation, now);

    const existing = await MitigationTask.findOne({ siteId, key });
    if (existing) {
      if (OPEN_STATUSES.includes(existing.status)) {
        existing.priority = recommendation.priority || existing.priority;
        existing.title = recommendation.title || existing.title;
        existing.action = recommendation.action || existing.action;
        existing.rationale = recommendation.rationale || existing.rationale;
        existing.source = recommendation.source || existing.source;
        existing.relatedRisks = recommendation.relatedRisks || existing.relatedRisks;
        existing.dueAt = dueAt;
        existing.intelligenceId = intelligence._id;
        existing.activity.push({
          at: now,
          by: 'Intelligence Engine',
          action: 'Refreshed',
          note: 'The recommendation was refreshed by a new intelligence run.',
        });
        await existing.save();
        updated += 1;
      }
      continue;
    }

    const task = await MitigationTask.create({
      siteId,
      intelligenceId: intelligence._id || null,
      key,
      priority: recommendation.priority || 'P3',
      title: recommendation.title,
      action: recommendation.action || '',
      rationale: recommendation.rationale || '',
      source: recommendation.source || '',
      relatedRisks: recommendation.relatedRisks || [],
      owner,
      ownerEmail,
      dueAt,
      status: 'Open',
      activity: [
        {
          at: now,
          by: 'Intelligence Engine',
          action: 'Created',
          note: 'Created from the latest Construction Risk Intelligence Engine run.',
        },
      ],
    });
    created.push(task);
  }

  // Notify only for new tasks that a person must act on.
  for (const task of created) {
    if (task.priority === 'P3') continue;
    try {
      const result = await notifyMitigationTask(site, task);
      if (result.total > 0) {
        task.notifiedAt = now;
        await task.save();
      }
    } catch (error) {
      logger.warn('Mitigation notification failed', {
        taskId: String(task._id),
        error: error.message,
      });
    }
  }

  return {
    created: created.length,
    updated,
    tasks: await MitigationTask.find({ siteId }).sort({ priority: 1, dueAt: 1 }).lean(),
  };
}

export async function listMitigationTasks(siteId, filters = {}) {
  if (!mongoose.isValidObjectId(siteId)) throw ApiError.badRequest('Invalid siteId');
  const query = { siteId };
  if (filters.status) query.status = filters.status;
  if (filters.priority) query.priority = filters.priority;
  if (filters.owner) query.owner = filters.owner;
  if (filters.overdue === 'true') {
    query.status = { $in: OPEN_STATUSES };
    query.dueAt = { $lt: new Date(), $ne: null };
  }

  const page = Math.max(1, Number.parseInt(filters.page, 10) || 1);
  const limit = Math.min(200, Math.max(1, Number.parseInt(filters.limit, 10) || 50));
  const [items, total] = await Promise.all([
    MitigationTask.find(query)
      .sort({ priority: 1, dueAt: 1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    MitigationTask.countDocuments(query),
  ]);
  return { items, total, page, limit, pages: Math.ceil(total / limit) || 1 };
}

export async function createMitigationTask(siteId, payload = {}) {
  if (!mongoose.isValidObjectId(siteId)) throw ApiError.badRequest('Invalid siteId');
  const site = await Site.findById(siteId);
  if (!site) throw ApiError.notFound('Site not found');
  if (!payload.title) throw ApiError.badRequest('title is required');

  const now = new Date();
  const defaults = ownerFromContacts(site);
  const key = String(payload.key || `manual:${now.getTime()}`).slice(0, 120);
  const task = await MitigationTask.create({
    siteId,
    key,
    priority: PRIORITY_RANK[payload.priority] ? payload.priority : 'P2',
    title: String(payload.title).slice(0, 240),
    action: String(payload.action || '').slice(0, 2000),
    rationale: String(payload.rationale || '').slice(0, 2000),
    source: String(payload.source || 'Manual').slice(0, 120),
    relatedRisks: Array.isArray(payload.relatedRisks) ? payload.relatedRisks : [],
    owner: String(payload.owner || defaults.owner).slice(0, 120),
    ownerEmail: String(payload.ownerEmail || defaults.ownerEmail).slice(0, 200),
    dueAt: payload.dueAt ? new Date(payload.dueAt) : new Date(now.getTime() + 7 * 86_400_000),
    status: 'Open',
    activity: [
      {
        at: now,
        by: String(payload.createdBy || 'Supervisor').slice(0, 120),
        action: 'Created',
        note: 'Created manually.',
      },
    ],
  });
  return task;
}

export async function updateMitigationTask(taskId, payload = {}) {
  if (!mongoose.isValidObjectId(taskId)) throw ApiError.badRequest('Invalid task id');
  const task = await MitigationTask.findById(taskId);
  if (!task) throw ApiError.notFound('Mitigation task not found');

  const now = new Date();
  const actor = String(payload.updatedBy || 'Supervisor').slice(0, 120);

  if (payload.status && !MITIGATION_STATUSES.includes(payload.status)) {
    throw ApiError.badRequest(
      `status must be one of ${MITIGATION_STATUSES.join(', ')}`,
    );
  }
  if (payload.status === 'Closed' && !String(payload.closureNote ?? task.closureNote ?? '').trim()) {
    throw ApiError.badRequest('A closure note is required to close a mitigation task');
  }

  if (payload.status && payload.status !== task.status) {
    task.activity.push({
      at: now,
      by: actor,
      action: `Status ${task.status} → ${payload.status}`,
      note: String(payload.closureNote || payload.note || '').slice(0, 2000),
    });
    task.status = payload.status;
    if (payload.status === 'Closed') {
      task.closedAt = now;
      task.closedBy = actor;
      task.closureNote = String(payload.closureNote || task.closureNote).slice(0, 2000);
    }
    if (payload.status !== 'Closed') {
      task.closedAt = null;
      task.closedBy = '';
    }
  }

  if (payload.owner !== undefined) task.owner = String(payload.owner).slice(0, 120);
  if (payload.ownerEmail !== undefined) {
    task.ownerEmail = String(payload.ownerEmail).slice(0, 200);
  }
  if (payload.priority && PRIORITY_RANK[payload.priority]) task.priority = payload.priority;
  if (payload.dueAt !== undefined) {
    task.dueAt = payload.dueAt ? new Date(payload.dueAt) : null;
    task.overdueAt = null;
  }
  if (payload.closureNote !== undefined && payload.status !== 'Closed') {
    task.closureNote = String(payload.closureNote).slice(0, 2000);
  }

  await task.save();
  return task;
}

/** Flag open tasks that have passed their due date. Used by the scheduler. */
export async function refreshOverdueTasks(now = new Date()) {
  const result = await MitigationTask.updateMany(
    {
      status: { $in: OPEN_STATUSES },
      dueAt: { $lt: now },
      overdueAt: null,
    },
    { $set: { overdueAt: now } },
  );
  return { overdue: result.modifiedCount || 0 };
}

export async function mitigationSummary(siteId) {
  if (!mongoose.isValidObjectId(siteId)) throw ApiError.badRequest('Invalid siteId');
  const tasks = await MitigationTask.find({ siteId }).select(
    'priority status dueAt overdueAt closedAt',
  );
  const now = new Date();
  const summary = {
    total: tasks.length,
    open: 0,
    inProgress: 0,
    blocked: 0,
    closed: 0,
    cancelled: 0,
    overdue: 0,
    dueSoon: 0,
    byPriority: { P1: 0, P2: 0, P3: 0 },
    closureRate: 0,
    meanClosureDays: null,
  };
  let closureDays = 0;
  let closedCount = 0;

  tasks.forEach((task) => {
    summary.byPriority[task.priority] = (summary.byPriority[task.priority] || 0) + 1;
    if (task.status === 'Open') summary.open += 1;
    if (task.status === 'In Progress') summary.inProgress += 1;
    if (task.status === 'Blocked') summary.blocked += 1;
    if (task.status === 'Cancelled') summary.cancelled += 1;
    if (task.status === 'Closed') {
      summary.closed += 1;
      if (task.closedAt) {
        closureDays +=
          (new Date(task.closedAt) - new Date(task.createdAt || task.closedAt)) / 86_400_000;
        closedCount += 1;
      }
    } else if (task.dueAt) {
      const remaining = new Date(task.dueAt) - now;
      if (remaining < 0) summary.overdue += 1;
      else if (remaining < 3 * 86_400_000) summary.dueSoon += 1;
    }
  });

  const actionable = summary.total - summary.cancelled;
  summary.closureRate = actionable
    ? Math.round((summary.closed / actionable) * 10000) / 100
    : 0;
  summary.meanClosureDays = closedCount
    ? Math.round((closureDays / closedCount) * 10) / 10
    : null;
  return summary;
}

/** Latest intelligence run for a site, used by the workflow panel. */
export async function latestIntelligenceForSite(siteId) {
  return ProjectIntelligence.findOne({ siteId }).sort({ generatedAt: -1 });
}

export default {
  MITIGATION_RULES_VERSION,
  recommendationKey,
  syncMitigationTasks,
  listMitigationTasks,
  createMitigationTask,
  updateMitigationTask,
  refreshOverdueTasks,
  mitigationSummary,
  latestIntelligenceForSite,
};
