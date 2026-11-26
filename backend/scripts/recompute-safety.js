/**
 * Rebuild Safety Assessment / Safety Alert records from the stored detections
 * of every analysed image using the current Safety Agent rules.
 *
 * Use this after upgrading the rule version (for example, the M2 v1 -> v2
 * evidence-based rules). Worker labels are preserved by image + observation
 * index; alert acknowledgements are recreated as Open because their evidence
 * is regenerated.
 *
 * Usage: cd backend && npm run safety:recompute
 */
import 'dotenv/config';
import mongoose from 'mongoose';

import Site from '../src/models/Site.js';
import MonitoringImage from '../src/models/MonitoringImage.js';
import SafetyAssessment from '../src/models/SafetyAssessment.js';
import SafetyAlert from '../src/models/SafetyAlert.js';
import Worker from '../src/models/Worker.js';
import { run as runSafetyAgent, SAFETY_RULES_VERSION } from '../src/agents/safetyAgent.js';
import { persistSafetyAlerts } from '../src/services/monitoring.js';
import { recomputeWorkerHistory } from '../src/services/safetyWorkers.js';

async function main() {
  if (!process.env.MONGODB_URI) throw new Error('MONGODB_URI is not configured');
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 10000 });
  console.log(`Connected to ${mongoose.connection.name}`);

  // Preserve manual worker assignments and the original observation time by
  // (imageId, observationIndex). The timestamp matters: analytics group
  // observations by createdAt, so rebuilding must not move old images to today.
  const preserved = new Map();
  for (const assessment of await SafetyAssessment.find().select(
    'imageId observationIndex workerId workerCode createdAt',
  )) {
    preserved.set(`${assessment.imageId}:${assessment.observationIndex}`, {
      workerId: assessment.workerId,
      workerCode: assessment.workerCode,
      createdAt: assessment.createdAt,
    });
  }

  const [images, sites, workers] = await Promise.all([
    MonitoringImage.find({ status: 'Analyzed', 'detections.0': { $exists: true } }),
    Site.find(),
    Worker.find(),
  ]);
  const sitesById = new Map(sites.map((site) => [String(site._id), site]));
  const workersById = new Map(workers.map((worker) => [String(worker._id), worker]));

  await Promise.all([SafetyAssessment.deleteMany({}), SafetyAlert.deleteMany({})]);

  let assessmentCount = 0;
  let alertCount = 0;
  const touchedWorkers = new Set();

  for (const image of images) {
    const site = sitesById.get(String(image.siteId));
    const result = runSafetyAgent(
      {
        detections: image.detections,
        imageMeta: { width: image.width, height: image.height },
      },
      {
        siteId: image.siteId,
        imageId: image._id,
        requiredPpe: site?.requiredPpe,
      },
    );

    if (result.assessments.length) {
      const documents = result.assessments.map((assessment) => {
        const previous = preserved.get(`${image._id}:${assessment.observationIndex}`) || {};
        if (previous.workerId) touchedWorkers.add(String(previous.workerId));
        const fallbackTime = new Date(
          (image.createdAt ? image.createdAt.getTime() : Date.now()) +
            assessment.observationIndex * 1000,
        );
        return {
          ...assessment,
          workerId: previous.workerId || null,
          workerCode: previous.workerCode || '',
          createdAt: previous.createdAt || fallbackTime,
          updatedAt: previous.createdAt || fallbackTime,
          rulesVersion: SAFETY_RULES_VERSION,
          requiredPpe: result.summary.requiredPpe,
        };
      });
      const intendedTimestamps = documents.map((document) => document.createdAt);
      const inserted = await SafetyAssessment.insertMany(documents);
      // Mongoose stamps createdAt on insert; restore the original observation
      // time so historical trends stay in their real periods.
      await SafetyAssessment.collection.bulkWrite(
        inserted.map((document, index) => ({
          updateOne: {
            filter: { _id: document._id },
            update: {
              $set: {
                createdAt: intendedTimestamps[index],
                updatedAt: intendedTimestamps[index],
              },
            },
          },
        })),
        { ordered: false },
      );
      assessmentCount += documents.length;

      const stored = await SafetyAssessment.find({ imageId: image._id }).sort({
        observationIndex: 1,
      });
      await persistSafetyAlerts(image, stored);
      alertCount += await SafetyAlert.countDocuments({ imageId: image._id });
    }
  }

  for (const workerId of touchedWorkers) {
    const worker = workersById.get(workerId);
    if (worker) await recomputeWorkerHistory(worker._id, worker.siteId, worker.code);
  }

  // Old alert dedupe keys may have left duplicate-key blockers in place; a
  // full sync makes sure the unique index now exists.
  await Promise.all([SafetyAssessment.syncIndexes(), SafetyAlert.syncIndexes(), Worker.syncIndexes()]);

  console.log(
    `Rebuilt ${assessmentCount} assessment(s) and ${alertCount} alert(s) from ${images.length} image(s) using ${SAFETY_RULES_VERSION}.`,
  );
  await mongoose.disconnect();
}

main().catch(async (error) => {
  console.error(error);
  await mongoose.disconnect().catch(() => {});
  process.exitCode = 1;
});
