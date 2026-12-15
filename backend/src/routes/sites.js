import express from 'express';
import Site from '../models/Site.js';
import Hazard from '../models/Hazard.js';
import MonitoringImage from '../models/MonitoringImage.js';
import SafetyAssessment from '../models/SafetyAssessment.js';
import SafetyAlert from '../models/SafetyAlert.js';
import Worker from '../models/Worker.js';
import Incident from '../models/Incident.js';
import InsurancePolicy from '../models/InsurancePolicy.js';
import InsuranceDocument from '../models/InsuranceDocument.js';
import ComplianceAssessment from '../models/ComplianceAssessment.js';
import ComplianceCheck from '../models/ComplianceCheck.js';
import InsuranceCase from '../models/InsuranceCase.js';
import ProjectIntelligence from '../models/ProjectIntelligence.js';
import ProjectReport from '../models/ProjectReport.js';
import ExecutiveAlert from '../models/ExecutiveAlert.js';
import WorkflowRun from '../models/WorkflowRun.js';
import ApiError from '../utils/ApiError.js';
import logger from '../utils/logger.js';
import { deleteImagesForSite } from '../services/monitoring.js';
import { removeStoredFile } from '../services/storage.js';
import { normaliseRequiredPpe } from '../config/safetyRules.js';
import { normaliseContact } from '../config/notificationRules.js';
import { ZONE_KINDS } from '../models/Site.js';
import Notification from '../models/Notification.js';
import MitigationTask from '../models/MitigationTask.js';
import Attendance from '../models/Attendance.js';
import Inspection from '../models/Inspection.js';

export const sitesRouter = express.Router();

function sanitiseZones(value) {
  if (!Array.isArray(value)) return [];
  const seen = new Set();
  return value
    .map((zone) => {
      const name = String(typeof zone === 'string' ? zone : zone?.name || '').trim().slice(0, 120);
      const kind = typeof zone === 'object' && ZONE_KINDS.includes(zone?.kind) ? zone.kind : 'General';
      const note =
        typeof zone === 'object' ? String(zone?.note || '').trim().slice(0, 300) : '';
      return { name, kind, note };
    })
    .filter((zone) => zone.name && !seen.has(zone.name) && seen.add(zone.name));
}

function sanitiseContacts(value) {
  if (!Array.isArray(value)) return [];
  return value.map(normaliseContact).filter(Boolean);
}

function sanitiseSiteInput(body = {}) {
  const input = {};
  if (body.name !== undefined) input.name = String(body.name).trim();
  if (body.location !== undefined) input.location = String(body.location).trim();
  if (body.description !== undefined) input.description = String(body.description).trim();
  if (body.status !== undefined) input.status = body.status;
  if (body.requiredPpe !== undefined) input.requiredPpe = normaliseRequiredPpe(body.requiredPpe);
  if (body.startDate !== undefined) {
    if (!body.startDate) input.startDate = null;
    else {
      const date = new Date(body.startDate);
      if (Number.isNaN(date.getTime())) throw ApiError.badRequest('Invalid startDate');
      input.startDate = date;
    }
  }
  if (body.zones !== undefined) input.zones = sanitiseZones(body.zones);
  if (body.notificationContacts !== undefined) {
    input.notificationContacts = sanitiseContacts(body.notificationContacts);
  }
  if (body.escalationMinutes !== undefined) {
    const minutes = Number(body.escalationMinutes);
    if (body.escalationMinutes === null || body.escalationMinutes === '') {
      input.escalationMinutes = null;
    } else if (!Number.isFinite(minutes) || minutes < 0 || minutes > 10080) {
      throw ApiError.badRequest('escalationMinutes must be between 0 and 10080');
    } else {
      input.escalationMinutes = minutes;
    }
  }
  return input;
}

sitesRouter.post('/', async (req, res) => {
  const input = sanitiseSiteInput(req.body);
  if (!input.name) throw ApiError.badRequest('Site name is required');
  const site = await Site.create(input);
  res.status(201).json(site);
});

sitesRouter.get('/', async (req, res) => {
  const sites = await Site.find().sort({ createdAt: -1 });

  const [counts, hazardCounts] = await Promise.all([
    MonitoringImage.aggregate([
      { $match: { status: 'Analyzed' } },
      {
        $group: {
          _id: '$siteId',
          images: { $sum: 1 },
          videos: { $sum: { $cond: [{ $eq: ['$mediaType', 'video'] }, 1, 0] } },
        },
      },
    ]),
    Hazard.aggregate([
      {
        $group: {
          _id: '$siteId',
          hazards: { $sum: 1 },
          openHazards: { $sum: { $cond: [{ $eq: ['$status', 'Open'] }, 1, 0] } },
          criticalHigh: {
            $sum: { $cond: [{ $in: ['$riskLevel', ['Critical', 'High']] }, 1, 0] },
          },
        },
      },
    ]),
  ]);

  const imageMap = new Map(counts.map((c) => [String(c._id), c.images]));
  const videoMap = new Map(counts.map((c) => [String(c._id), c.videos]));
  const hazardMap = new Map(hazardCounts.map((c) => [String(c._id), c]));

  res.json(
    sites.map((site) => {
      const id = String(site._id);
      const stats = hazardMap.get(id) || {};
      return {
        ...site.toObject(),
        imageCount: imageMap.get(id) || 0,
        videoCount: videoMap.get(id) || 0,
        hazardCount: stats.hazards || 0,
        openHazards: stats.openHazards || 0,
        criticalHigh: stats.criticalHigh || 0,
      };
    }),
  );
});

sitesRouter.get('/:id', async (req, res) => {
  const site = await Site.findById(req.params.id);
  if (!site) throw ApiError.notFound('Site not found');

  const [images, totalHazards, openHazards, byRisk, recentHazards] = await Promise.all([
    MonitoringImage.countDocuments({ siteId: site._id, status: 'Analyzed' }),
    Hazard.countDocuments({ siteId: site._id }),
    Hazard.countDocuments({ siteId: site._id, status: 'Open' }),
    Hazard.aggregate([
      { $match: { siteId: site._id } },
      { $group: { _id: '$riskLevel', count: { $sum: 1 } } },
    ]),
    Hazard.find({ siteId: site._id }).sort({ detectedAt: -1 }).limit(5),
  ]);

  const riskCounts = { Low: 0, Medium: 0, High: 0, Critical: 0 };
  byRisk.forEach((row) => {
    riskCounts[row._id] = row.count;
  });

  res.json({
    ...site.toObject(),
    hazardSummary: {
      images,
      totalHazards,
      openHazards,
      criticalHigh: riskCounts.Critical + riskCounts.High,
      byRiskLevel: riskCounts,
      recentHazards,
    },
  });
});

sitesRouter.put('/:id', async (req, res) => {
  const input = sanitiseSiteInput(req.body);
  if (input.name !== undefined && !input.name) {
    throw ApiError.badRequest('Site name cannot be empty');
  }
  const site = await Site.findByIdAndUpdate(req.params.id, input, {
    new: true,
    runValidators: true,
  });
  if (!site) throw ApiError.notFound('Site not found');
  res.json(site);
});

sitesRouter.delete('/:id', async (req, res) => {
  const site = await Site.findById(req.params.id);
  if (!site) throw ApiError.notFound('Site not found');

  await Hazard.deleteMany({ siteId: site._id });
  await SafetyAlert.deleteMany({ siteId: site._id });
  await SafetyAssessment.deleteMany({ siteId: site._id });
  await Worker.deleteMany({ siteId: site._id });
  await Incident.deleteMany({ siteId: site._id });
  await InsurancePolicy.deleteMany({ siteId: site._id });
  const insuranceDocuments = await InsuranceDocument.find({ siteId: site._id })
    .select('storedPath')
    .lean();
  await Promise.all(
    insuranceDocuments.map((document) => removeStoredFile(document.storedPath)),
  );
  await InsuranceDocument.deleteMany({ siteId: site._id });
  await ComplianceCheck.deleteMany({ siteId: site._id });
  await ComplianceAssessment.deleteMany({ siteId: site._id });
  await InsuranceCase.deleteMany({ siteId: site._id });
  await ProjectReport.deleteMany({ siteId: site._id });
  await ExecutiveAlert.deleteMany({ siteId: site._id });
  await WorkflowRun.deleteMany({ siteId: site._id });
  await ProjectIntelligence.deleteMany({ siteId: site._id });
  await Notification.deleteMany({ siteId: site._id });
  await MitigationTask.deleteMany({ siteId: site._id });
  await Attendance.deleteMany({ siteId: site._id });
  await Inspection.deleteMany({ siteId: site._id });
  await deleteImagesForSite(site._id);
  await site.deleteOne();

  logger.info('Site deleted with cascade', { siteId: String(site._id) });
  res.json({ deleted: true, id: site._id });
});

export default sitesRouter;
