import mongoose from 'mongoose';
import Worker from '../models/Worker.js';
import SafetyAssessment from '../models/SafetyAssessment.js';
import SafetyAlert from '../models/SafetyAlert.js';
import ApiError from '../utils/ApiError.js';
import { escalateSeverity, highestSeverity, PPE_RULES } from '../config/safetyRules.js';

const PPE_LABEL = new Map(PPE_RULES.map((rule) => [rule.item, rule.label]));
export const REPEAT_VIOLATION_THRESHOLD = 3;

/**
 * Resolve a registered worker by id or by site-local code. A code that does
 * not exist is created on demand so a supervisor can label a worker directly
 * from the assessment table.
 */
export async function resolveWorker({ siteId, workerId, workerCode, workerName } = {}) {
  if (workerId) {
    if (!mongoose.isValidObjectId(workerId)) throw ApiError.badRequest('Invalid workerId');
    const worker = await Worker.findById(workerId);
    if (!worker) throw ApiError.notFound('Worker not found');
    if (String(worker.siteId) !== String(siteId)) {
      throw ApiError.badRequest('Worker belongs to a different site');
    }
    return worker;
  }

  const code = String(workerCode ?? '').trim();
  if (!code) throw ApiError.badRequest('A workerId or workerCode is required');
  if (code.length > 60) throw ApiError.badRequest('Worker code is too long');

  const existing = await Worker.findOne({ siteId, code });
  if (existing) return existing;
  return Worker.create({
    siteId,
    code,
    name: String(workerName ?? '').trim().slice(0, 120),
  });
}

function plainViolations(assessment) {
  return (assessment.violations || []).map((violation) =>
    typeof violation.toObject === 'function' ? violation.toObject() : violation,
  );
}

async function upsertRepeatAlerts(siteId, worker, workerCode, assessments) {
  const now = new Date();
  const operations = [];
  for (const assessment of assessments) {
    for (const violation of assessment.violations || []) {
      if ((violation.repeatCount || 1) < REPEAT_VIOLATION_THRESHOLD) continue;
      const label = PPE_LABEL.get(violation.ppeType) || violation.ppeType;
      const dedupeKey = `${siteId}:repeat:${worker._id}:${violation.type}:${assessment._id}`;
      operations.push({
        updateOne: {
          filter: { dedupeKey },
          update: {
            $setOnInsert: {
              siteId,
              imageId: assessment.imageId,
              assessmentId: assessment._id,
              workerId: worker._id,
              workerCode,
              violationType: `repeat_${violation.type}`,
              ppeType: violation.ppeType,
              severity: violation.severity,
              title: `Repeated ${label} violation`,
              message: `${label} has been recorded ${violation.repeatCount} times for this worker. Supervisor attention required.`,
              dedupeKey,
              status: 'Open',
              firstSeenAt: now,
            },
            $set: { lastSeenAt: now },
          },
          upsert: true,
        },
      });
    }
  }
  if (operations.length) {
    await SafetyAlert.bulkWrite(operations, { ordered: false }).catch((error) => {
      if (error?.code !== 11000 && error?.writeErrors?.some((item) => item.code !== 11000)) {
        throw error;
      }
    });
  }
}

/**
 * Recompute per-worker violation streaks and escalate repeat offenders.
 *
 * - `violation.repeatCount` counts the same violation for the worker so far.
 * - At 3 occurrences the severity is escalated one step above the base rule
 *   severity, and a dedicated "Repeated ... violation" alert is created.
 */
export async function recomputeWorkerHistory(workerId, siteId, workerCode = '') {
  const assessments = await SafetyAssessment.find({ workerId, siteId }).sort({
    createdAt: 1,
    observationIndex: 1,
  });
  if (!assessments.length) return [];

  const seen = new Map();
  const operations = [];
  for (const assessment of assessments) {
    let changed = false;
    let maxRepeat = 1;

    for (const violation of assessment.violations || []) {
      const hadBaseSeverity = Boolean(violation.baseSeverity);
      violation.baseSeverity = violation.baseSeverity || violation.severity;
      const count = (seen.get(violation.type) || 0) + 1;
      seen.set(violation.type, count);
      const severity =
        count >= REPEAT_VIOLATION_THRESHOLD
          ? escalateSeverity(violation.baseSeverity, 1)
          : violation.baseSeverity;
      if (violation.repeatCount !== count || violation.severity !== severity || !hadBaseSeverity) {
        changed = true;
      }
      violation.repeatCount = count;
      violation.severity = severity;
      maxRepeat = Math.max(maxRepeat, count);
    }

    if ((assessment.repeatCount || 1) !== maxRepeat) changed = true;
    assessment.repeatCount = maxRepeat;
    if (assessment.violations?.length) {
      const severity = highestSeverity(assessment.violations);
      if (assessment.severity !== severity) changed = true;
      assessment.severity = severity;
    }

    if (changed) {
      operations.push({
        updateOne: {
          filter: { _id: assessment._id },
          update: {
            $set: {
              violations: plainViolations(assessment),
              repeatCount: assessment.repeatCount,
              severity: assessment.severity,
            },
          },
        },
      });
    }
  }

  if (operations.length) {
    await SafetyAssessment.bulkWrite(operations, { ordered: false });
  }

  // Keep existing alerts consistent with the escalated assessment severity.
  const alertOps = [];
  for (const assessment of assessments) {
    for (const violation of assessment.violations || []) {
      alertOps.push({
        updateOne: {
          filter: { assessmentId: assessment._id, violationType: violation.type },
          update: {
            $set: {
              severity: violation.severity,
              workerId,
              workerCode: assessment.workerCode || workerCode,
            },
          },
        },
      });
    }
  }
  if (alertOps.length) {
    await SafetyAlert.bulkWrite(alertOps, { ordered: false }).catch(() => {});
  }

  await upsertRepeatAlerts(
    siteId,
    { _id: workerId },
    assessments.at(-1)?.workerCode || workerCode,
    assessments,
  );
  return assessments;
}

export async function assignWorkerToAssessment(assessmentId, payload = {}) {
  if (!mongoose.isValidObjectId(assessmentId)) throw ApiError.badRequest('Invalid assessment id');
  const assessment = await SafetyAssessment.findById(assessmentId);
  if (!assessment) throw ApiError.notFound('Safety assessment not found');

  const worker = await resolveWorker({
    siteId: assessment.siteId,
    workerId: payload.workerId,
    workerCode: payload.workerCode,
    workerName: payload.workerName,
  });
  const previousWorkerId = assessment.workerId ? String(assessment.workerId) : null;

  assessment.workerId = worker._id;
  assessment.workerCode = worker.code || '';
  await assessment.save();

  await SafetyAlert.updateMany(
    { assessmentId: assessment._id },
    { $set: { workerId: worker._id, workerCode: worker.code || '' } },
  );

  // A repeat alert is derived from this assessment's worker history; drop any
  // stale one before recomputing (it is recreated below if still warranted).
  await SafetyAlert.deleteMany({
    assessmentId: assessment._id,
    violationType: /^repeat_/,
  });

  await recomputeWorkerHistory(worker._id, assessment.siteId, worker.code || '');
  if (previousWorkerId && previousWorkerId !== String(worker._id)) {
    const previous = await Worker.findById(previousWorkerId);
    if (previous) {
      await recomputeWorkerHistory(previous._id, previous.siteId, previous.code || '');
    }
  }

  const refreshed = await SafetyAssessment.findById(assessment._id)
    .populate('workerId', 'name code status')
    .lean();
  const alerts = await SafetyAlert.find({ assessmentId: assessment._id }).lean();
  return { assessment: refreshed, alerts, worker };
}

/** Per-worker aggregates for the Safety Analytics dashboard. */
export async function workerSafetyHistory(siteId = null) {
  const match = { workerId: { $ne: null } };
  if (siteId) match.siteId = new mongoose.Types.ObjectId(siteId);
  return SafetyAssessment.aggregate([
    { $match: match },
    {
      $group: {
        _id: '$workerId',
        observations: { $sum: 1 },
        violations: { $sum: { $size: '$violations' } },
        nonCompliant: { $sum: { $cond: ['$compliant', 0, 1] } },
        repeatViolations: {
          $sum: {
            $size: {
              $filter: {
                input: '$violations',
                as: 'violation',
                cond: { $gte: [{ $ifNull: ['$$violation.repeatCount', 1] }, 2] },
              },
            },
          },
        },
        maxRepeat: { $max: '$repeatCount' },
        lastObservationAt: { $max: '$createdAt' },
      },
    },
  ]);
}

export default {
  resolveWorker,
  assignWorkerToAssessment,
  recomputeWorkerHistory,
  workerSafetyHistory,
  REPEAT_VIOLATION_THRESHOLD,
};
