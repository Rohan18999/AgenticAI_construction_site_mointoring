import express from 'express';
import mongoose from 'mongoose';
import Site from '../models/Site.js';
import Incident from '../models/Incident.js';
import InsurancePolicy from '../models/InsurancePolicy.js';
import ComplianceAssessment from '../models/ComplianceAssessment.js';
import ComplianceCheck from '../models/ComplianceCheck.js';
import InsuranceCase from '../models/InsuranceCase.js';
import ApiError from '../utils/ApiError.js';
import { ruleCatalog, COMPLIANCE_CATEGORIES } from '../config/complianceRules.js';
import {
  runAssessment,
  getOverview,
  listChecks,
  resolveCheck,
  getHistory,
  latestAssessment,
} from '../services/compliance.js';
import { buildReportPdf } from '../services/complianceReportPdf.js';

export const complianceRouter = express.Router();

const INCIDENT_SEVERITIES = ['Low', 'Medium', 'High', 'Critical'];
const INCIDENT_STATUSES = ['Open', 'Under Review', 'Closed'];

function validObjectId(value, label) {
  if (!mongoose.isValidObjectId(value)) throw ApiError.badRequest(`Invalid ${label}`);
  return value;
}

function parseDate(value, label) {
  if (value === undefined || value === null || value === '') return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw ApiError.badRequest(`Invalid ${label}`);
  return date;
}

function requireSiteId(req) {
  const siteId = req.query.siteId || req.body?.siteId;
  if (!siteId) throw ApiError.badRequest('siteId is required');
  validObjectId(siteId, 'siteId');
  return siteId;
}

function slugify(value) {
  return String(value || 'site')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'site';
}

/* ----------------------------------------------------------- requirements */

complianceRouter.get('/requirements', (req, res) => {
  res.json({
    categories: COMPLIANCE_CATEGORIES,
    rules: ruleCatalog(),
  });
});

/* -------------------------------------------------------------- assessment */

complianceRouter.post('/assess', async (req, res) => {
  const siteId = requireSiteId(req);
  const site = await Site.findById(siteId).select('_id');
  if (!site) throw ApiError.notFound('Site not found');

  const result = await runAssessment(siteId, {
    assessedBy: req.body?.assessedBy || '',
  });
  res.status(201).json(result);
});

complianceRouter.get('/overview', async (req, res) => {
  const siteId = requireSiteId(req);
  res.json(await getOverview(siteId));
});

complianceRouter.get('/checks', async (req, res) => {
  const siteId = requireSiteId(req);
  const filters = {
    assessmentId: req.query.assessmentId,
    status: req.query.status,
    category: req.query.category,
    violationStatus: req.query.violationStatus,
    page: req.query.page,
    limit: req.query.limit,
  };
  if (filters.assessmentId) validObjectId(filters.assessmentId, 'assessmentId');
  res.json(await listChecks(siteId, filters));
});

complianceRouter.patch('/checks/:id/resolve', async (req, res) => {
  validObjectId(req.params.id, 'check id');
  const result = await resolveCheck(req.params.id, {
    resolvedBy: req.body?.resolvedBy || 'Supervisor',
    note: req.body?.note || '',
  });
  res.json(result);
});

complianceRouter.get('/insurance', async (req, res) => {
  const siteId = requireSiteId(req);
  const assessment = await latestAssessment(siteId);
  if (!assessment) {
    res.json(null);
    return;
  }
  const insurance = await InsuranceCase.findOne({
    assessmentId: assessment._id,
  }).lean();
  res.json(insurance || null);
});

complianceRouter.get('/history', async (req, res) => {
  const siteId = requireSiteId(req);
  res.json(await getHistory(siteId, req.query.limit));
});

complianceRouter.get('/assessments/:id', async (req, res) => {
  validObjectId(req.params.id, 'assessment id');
  const assessment = await ComplianceAssessment.findById(req.params.id).lean();
  if (!assessment) throw ApiError.notFound('Compliance assessment not found');

  const [checks, insurance] = await Promise.all([
    ComplianceCheck.find({ assessmentId: assessment._id })
      .sort({ category: 1, weight: -1, requirementName: 1 })
      .lean(),
    InsuranceCase.findOne({ assessmentId: assessment._id }).lean(),
  ]);
  res.json({ assessment, checks, insurance });
});

/* ------------------------------------------------------------------ report */

complianceRouter.get('/report', async (req, res) => {
  const siteId = requireSiteId(req);
  const overview = await getOverview(siteId);
  if (!overview.assessment) {
    throw ApiError.badRequest('Run a compliance assessment before generating a report');
  }

  const format = String(req.query.format || 'pdf').toLowerCase();
  if (format === 'json') {
    res.json({
      generatedAt: new Date().toISOString(),
      ...overview,
    });
    return;
  }
  if (format !== 'pdf') {
    throw ApiError.badRequest('format must be pdf or json');
  }

  const pdf = await buildReportPdf({
    site: overview.site,
    assessment: overview.assessment,
    checks: overview.checks,
    categories: overview.categories,
    insurance: overview.insurance,
    incidents: overview.incidents,
    policy: overview.policy,
  });
  const filename = `compliance-report-${slugify(overview.site.name)}-${new Date()
    .toISOString()
    .slice(0, 10)}.pdf`;

  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Content-Length', pdf.length);
  res.setHeader('Cache-Control', 'no-store');
  res.send(pdf);
});

/* --------------------------------------------------------------- incidents */

complianceRouter.get('/incidents', async (req, res) => {
  const siteId = requireSiteId(req);
  const query = { siteId };
  if (req.query.status) query.status = req.query.status;
  if (req.query.severity) query.severity = req.query.severity;

  const limit = Math.min(200, Math.max(1, Number.parseInt(req.query.limit, 10) || 50));
  const incidents = await Incident.find(query)
    .sort({ occurredAt: -1 })
    .limit(limit)
    .lean();
  res.json({ items: incidents, total: incidents.length });
});

complianceRouter.post('/incidents', async (req, res) => {
  const siteId = requireSiteId(req);
  const site = await Site.findById(siteId).select('_id');
  if (!site) throw ApiError.notFound('Site not found');

  const incidentType = String(req.body?.incidentType || '').trim();
  if (!incidentType) throw ApiError.badRequest('incidentType is required');

  const severity = req.body?.severity || 'Medium';
  if (!INCIDENT_SEVERITIES.includes(severity)) {
    throw ApiError.badRequest(`severity must be one of ${INCIDENT_SEVERITIES.join(', ')}`);
  }
  const status = req.body?.status || 'Open';
  if (!INCIDENT_STATUSES.includes(status)) {
    throw ApiError.badRequest(`status must be one of ${INCIDENT_STATUSES.join(', ')}`);
  }

  const incident = await Incident.create({
    siteId,
    incidentType,
    severity,
    status,
    description: String(req.body?.description || '').trim(),
    reportedBy: String(req.body?.reportedBy || '').trim(),
    occurredAt: parseDate(req.body?.occurredAt, 'occurredAt') || new Date(),
    closedAt: status === 'Closed' ? new Date() : null,
    closedBy: status === 'Closed' ? String(req.body?.reportedBy || '').trim() : '',
  });
  res.status(201).json(incident);
});

complianceRouter.patch('/incidents/:id', async (req, res) => {
  validObjectId(req.params.id, 'incident id');
  const incident = await Incident.findById(req.params.id);
  if (!incident) throw ApiError.notFound('Incident not found');

  if (req.body?.status !== undefined) {
    if (!INCIDENT_STATUSES.includes(req.body.status)) {
      throw ApiError.badRequest(`status must be one of ${INCIDENT_STATUSES.join(', ')}`);
    }
    incident.status = req.body.status;
    if (req.body.status === 'Closed') {
      incident.closedAt = new Date();
      incident.closedBy = String(req.body?.closedBy || 'Supervisor').slice(0, 120);
    } else {
      incident.closedAt = null;
      incident.closedBy = '';
    }
  }
  if (req.body?.description !== undefined) {
    incident.description = String(req.body.description).slice(0, 2000);
  }
  if (req.body?.reportedBy !== undefined) {
    incident.reportedBy = String(req.body.reportedBy).slice(0, 120);
  }
  if (req.body?.severity !== undefined) {
    if (!INCIDENT_SEVERITIES.includes(req.body.severity)) {
      throw ApiError.badRequest(`severity must be one of ${INCIDENT_SEVERITIES.join(', ')}`);
    }
    incident.severity = req.body.severity;
  }

  await incident.save();
  res.json(incident);
});

/* ------------------------------------------------------------------ policy */

complianceRouter.get('/policy', async (req, res) => {
  const siteId = requireSiteId(req);
  const policy = await InsurancePolicy.findOne({ siteId }).lean();
  res.json(policy || null);
});

complianceRouter.put('/policy', async (req, res) => {
  const siteId = requireSiteId(req);
  const site = await Site.findById(siteId).select('_id');
  if (!site) throw ApiError.notFound('Site not found');

  let coverageLimit = null;
  if (
    req.body?.coverageLimit !== undefined &&
    req.body.coverageLimit !== null &&
    req.body.coverageLimit !== ''
  ) {
    coverageLimit = Number(req.body.coverageLimit);
    if (!Number.isFinite(coverageLimit) || coverageLimit < 0) {
      throw ApiError.badRequest('coverageLimit must be a non-negative number');
    }
  }

  const updates = {
    insurer: String(req.body?.insurer || '').trim().slice(0, 160),
    policyNumber: String(req.body?.policyNumber || '').trim().slice(0, 120),
    coverageLimit,
    currency: String(req.body?.currency || '').trim().slice(0, 8),
    validFrom: parseDate(req.body?.validFrom, 'validFrom'),
    validTo: parseDate(req.body?.validTo, 'validTo'),
    notes: String(req.body?.notes || '').trim().slice(0, 2000),
    updatedBy: String(req.body?.updatedBy || 'Supervisor').trim().slice(0, 120),
  };

  const policy = await InsurancePolicy.findOneAndUpdate({ siteId }, updates, {
    new: true,
    upsert: true,
    runValidators: true,
    setDefaultsOnInsert: true,
  });
  res.json(policy);
});

export default complianceRouter;
