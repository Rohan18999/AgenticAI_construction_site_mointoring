import express from 'express';
import mongoose from 'mongoose';
import multer from 'multer';
import config from '../config/index.js';
import { uploadRateLimit } from '../middleware/rateLimit.js';
import Site from '../models/Site.js';
import Incident from '../models/Incident.js';
import InsurancePolicy from '../models/InsurancePolicy.js';
import InsuranceDocument from '../models/InsuranceDocument.js';
import ComplianceAssessment from '../models/ComplianceAssessment.js';
import ComplianceCheck from '../models/ComplianceCheck.js';
import InsuranceCase from '../models/InsuranceCase.js';
import ApiError from '../utils/ApiError.js';
import logger from '../utils/logger.js';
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
import {
  loadSitePolicies,
  selectPrimaryPolicy,
} from '../services/insurancePolicies.js';
import {
  createInsuranceDocument,
  listInsuranceDocuments,
  getInsuranceDocument,
  confirmInsuranceExtraction,
  discardInsuranceDocument,
  removeInsuranceDocument,
  resolveInsuranceSourceFile,
} from '../services/insuranceDocuments.js';
import { notifyIncident } from '../services/notifications.js';
import {
  listInspections,
  createInspection,
  updateInspection,
  inspectionSummary,
} from '../services/inspections.js';

export const complianceRouter = express.Router();

const INCIDENT_SEVERITIES = ['Low', 'Medium', 'High', 'Critical'];
const INCIDENT_STATUSES = ['Open', 'Under Review', 'Closed'];

const insuranceUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.upload.maxInsuranceBytes, files: 1 },
});

function handleInsuranceUpload(req, res, next) {
  insuranceUpload.single('document')(req, res, (error) => {
    if (!error) return next();
    if (error.code === 'LIMIT_FILE_SIZE') {
      return next(
        ApiError.badRequest(
          `The PDF is too large. Maximum is ${Math.round(
            config.upload.maxInsuranceBytes / 1024 / 1024,
          )} MB.`,
        ),
      );
    }
    if (error.code === 'LIMIT_UNEXPECTED_FILE') {
      return next(
        ApiError.badRequest('Unexpected file field. Use the multipart field name "document".'),
      );
    }
    return next(ApiError.badRequest(error.message || 'The PDF could not be uploaded.'));
  });
}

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

const POLICY_TEXT_FIELDS = {
  insurer: 160,
  policyName: 160,
  policyNumber: 120,
  policyType: 120,
  insuredParty: 200,
  projectDetails: 500,
  coverageConditions: 4000,
  exclusions: 4000,
  otherInfo: 4000,
  notes: 2000,
};

function policyUpdates(body = {}, { partial = false } = {}) {
  const updates = {};
  const shouldSet = (field) => !partial || body[field] !== undefined;

  Object.entries(POLICY_TEXT_FIELDS).forEach(([field, maxLength]) => {
    if (shouldSet(field)) {
      updates[field] = String(body[field] || '').trim().slice(0, maxLength);
    }
  });

  if (shouldSet('coverageLimit')) {
    if (
      body.coverageLimit === undefined ||
      body.coverageLimit === null ||
      body.coverageLimit === ''
    ) {
      updates.coverageLimit = null;
    } else {
      const coverageLimit = Number(body.coverageLimit);
      if (!Number.isFinite(coverageLimit) || coverageLimit < 0) {
        throw ApiError.badRequest('coverageLimit must be a non-negative number');
      }
      updates.coverageLimit = coverageLimit;
    }
  }
  if (shouldSet('currency')) {
    updates.currency = String(body.currency || '').trim().slice(0, 8);
  }
  if (shouldSet('validFrom')) updates.validFrom = parseDate(body.validFrom, 'validFrom');
  if (shouldSet('validTo')) updates.validTo = parseDate(body.validTo, 'validTo');
  if (shouldSet('updatedBy')) {
    updates.updatedBy = String(body.updatedBy || 'Supervisor').trim().slice(0, 120);
  } else if (!partial) {
    updates.updatedBy = 'Supervisor';
  }
  if (body.verificationStatus !== undefined && !partial) {
    const status = String(body.verificationStatus);
    if (!['Confirmed', 'Requires Review'].includes(status)) {
      throw ApiError.badRequest('verificationStatus must be Confirmed or Requires Review');
    }
    updates.verificationStatus = status;
  }

  return updates;
}

function assertPolicyDates(values = {}) {
  const from = values.validFrom ? new Date(values.validFrom) : null;
  const to = values.validTo ? new Date(values.validTo) : null;
  if (from && to && to.getTime() < from.getTime()) {
    throw ApiError.badRequest('validTo cannot be before validFrom');
  }
}

function policyNumberKey(value) {
  return String(value || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

/**
 * Refuse an exact policy-number duplicate for the same site. Numbers are
 * compared case-insensitively; a missing number is not treated as a duplicate
 * because real documents sometimes omit it and the reviewer can still add it.
 */
async function assertNoDuplicatePolicy(siteId, policyNumber, excludeId = null) {
  const key = policyNumberKey(policyNumber);
  if (!key) return;
  const query = {
    siteId,
    policyNumber: { $regex: `^\\s*${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, $options: 'i' },
  };
  if (excludeId) query._id = { $ne: excludeId };
  const existing = await InsurancePolicy.findOne(query).select('_id policyNumber').lean();
  if (existing) {
    throw ApiError.conflict(
      `A policy with number ${policyNumber} is already recorded for this site`,
    );
  }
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
    policies: overview.policies,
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

/* -------------------------------------------------------------- inspections */

complianceRouter.get('/inspections', async (req, res) => {
  const siteId = requireSiteId(req);
  res.json(await listInspections(siteId, req.query));
});

complianceRouter.get('/inspections/summary', async (req, res) => {
  const siteId = requireSiteId(req);
  res.json(await inspectionSummary(siteId));
});

complianceRouter.post('/inspections', async (req, res) => {
  const siteId = requireSiteId(req);
  const inspection = await createInspection(siteId, req.body || {});
  res.status(201).json(inspection);
});

complianceRouter.patch('/inspections/:id', async (req, res) => {
  validObjectId(req.params.id, 'inspection id');
  res.json(await updateInspection(req.params.id, req.body || {}));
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
    zone: String(req.body?.zone || 'Site-wide').slice(0, 120),
    occurredAt: parseDate(req.body?.occurredAt, 'occurredAt') || new Date(),
    closedAt: status === 'Closed' ? new Date() : null,
    closedBy: status === 'Closed' ? String(req.body?.reportedBy || '').trim() : '',
  });

  // Module 8: incident escalation. A transport failure is logged inside the
  // dispatcher and never blocks recording the incident itself.
  try {
    const fullSite = await Site.findById(siteId);
    const result = await notifyIncident(fullSite, incident);
    if (result.total > 0) {
      incident.escalationLevel = 1;
      await incident.save();
    }
  } catch (error) {
    logger.warn('Incident notification failed', {
      incidentId: String(incident._id),
      error: error.message,
    });
  }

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

complianceRouter.get('/policies', async (req, res) => {
  const siteId = requireSiteId(req);
  // Listing is site-scoped and returns an empty collection for a site that no
  // longer exists, matching the other list endpoints used by cascade checks.
  res.json(await loadSitePolicies(siteId));
});

complianceRouter.post('/policies', async (req, res) => {
  const siteId = requireSiteId(req);
  const site = await Site.findById(siteId).select('_id');
  if (!site) throw ApiError.notFound('Site not found');

  const updates = policyUpdates(req.body);
  assertPolicyDates(updates);
  await assertNoDuplicatePolicy(siteId, updates.policyNumber);

  const policy = await InsurancePolicy.create({
    siteId,
    verificationStatus: 'Confirmed',
    ...updates,
  });
  res.status(201).json(policy);
});

complianceRouter.patch('/policies/:id', async (req, res) => {
  validObjectId(req.params.id, 'policy id');
  const siteId = requireSiteId(req);
  const site = await Site.findById(siteId).select('_id');
  if (!site) throw ApiError.notFound('Site not found');

  const existing = await InsurancePolicy.findOne({
    _id: req.params.id,
    siteId,
  }).lean();
  if (!existing) throw ApiError.notFound('Insurance policy not found');

  const updates = policyUpdates(req.body, { partial: true });
  assertPolicyDates({
    validFrom: updates.validFrom !== undefined ? updates.validFrom : existing.validFrom,
    validTo: updates.validTo !== undefined ? updates.validTo : existing.validTo,
  });
  if (updates.policyNumber !== undefined) {
    await assertNoDuplicatePolicy(siteId, updates.policyNumber, existing._id);
  }

  const policy = await InsurancePolicy.findByIdAndUpdate(existing._id, updates, {
    new: true,
    runValidators: true,
  });
  res.json(policy);
});

complianceRouter.delete('/policies/:id', async (req, res) => {
  validObjectId(req.params.id, 'policy id');
  const siteId = requireSiteId(req);
  const site = await Site.findById(siteId).select('_id');
  if (!site) throw ApiError.notFound('Site not found');

  const policy = await InsurancePolicy.findOneAndDelete({
    _id: req.params.id,
    siteId,
  });
  if (!policy) throw ApiError.notFound('Insurance policy not found');

  await InsuranceDocument.updateMany(
    { confirmedPolicyIds: policy._id },
    { $pull: { confirmedPolicyIds: policy._id } },
  );
  res.json({ removed: true, policyId: policy._id });
});

/**
 * Compatibility endpoint for clients that only know the single-policy shape.
 * It always reads/writes the policy the agent would select for assessment.
 */
complianceRouter.get('/policy', async (req, res) => {
  const siteId = requireSiteId(req);
  const policies = await loadSitePolicies(siteId);
  const policy = selectPrimaryPolicy(policies);
  res.json(policy || null);
});

complianceRouter.put('/policy', async (req, res) => {
  const siteId = requireSiteId(req);
  const site = await Site.findById(siteId).select('_id');
  if (!site) throw ApiError.notFound('Site not found');

  const policies = await loadSitePolicies(siteId);
  const primary = selectPrimaryPolicy(policies);
  const updates = policyUpdates(req.body);

  if (primary) {
    assertPolicyDates({
      validFrom: updates.validFrom,
      validTo: updates.validTo,
    });
    if (updates.policyNumber) {
      await assertNoDuplicatePolicy(siteId, updates.policyNumber, primary._id);
    }
    const policy = await InsurancePolicy.findByIdAndUpdate(primary._id, updates, {
      new: true,
      runValidators: true,
    });
    res.json(policy);
    return;
  }

  assertPolicyDates(updates);
  await assertNoDuplicatePolicy(siteId, updates.policyNumber);
  const policy = await InsurancePolicy.create({
    siteId,
    verificationStatus: 'Confirmed',
    ...updates,
  });
  res.json(policy);
});

/* ---------------------------------------------------------- PDF documents */

complianceRouter.get('/documents', async (req, res) => {
  const siteId = requireSiteId(req);
  // Same as the other site-scoped list endpoints: an unknown site yields an
  // empty collection so cleanup can be verified after a cascade delete.
  res.json(await listInsuranceDocuments(siteId));
});

complianceRouter.post(
  '/documents',
  uploadRateLimit,
  handleInsuranceUpload,
  async (req, res) => {
    const siteId = requireSiteId(req);
    const site = await Site.findById(siteId).select('_id');
    if (!site) throw ApiError.notFound('Site not found');
    if (!req.file) throw ApiError.badRequest('Upload a PDF document.');

    const document = await createInsuranceDocument(siteId, req.file, {
      uploadedBy: req.body?.uploadedBy || 'Supervisor',
    });
    res.status(201).json(document);
  },
);

complianceRouter.get('/documents/:id', async (req, res) => {
  const siteId = requireSiteId(req);
  res.json(await getInsuranceDocument(req.params.id, siteId));
});

complianceRouter.post('/documents/:id/confirm', async (req, res) => {
  const siteId = requireSiteId(req);
  const result = await confirmInsuranceExtraction(req.params.id, siteId, req.body);
  res.status(201).json(result);
});

complianceRouter.post('/documents/:id/discard', async (req, res) => {
  const siteId = requireSiteId(req);
  res.json(
    await discardInsuranceDocument(req.params.id, siteId, {
      reviewedBy: req.body?.reviewedBy,
    }),
  );
});

complianceRouter.delete('/documents/:id', async (req, res) => {
  const siteId = requireSiteId(req);
  res.json(await removeInsuranceDocument(req.params.id, siteId));
});

complianceRouter.get('/documents/:id/file', async (req, res, next) => {
  const siteId = requireSiteId(req);
  const { absolutePath, filename } = await resolveInsuranceSourceFile(
    req.params.id,
    siteId,
  );
  const safeName = String(filename).replace(/[^A-Za-z0-9._-]+/g, '_') || 'policy.pdf';
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.sendFile(absolutePath, (error) => {
    if (!error) return;
    if (res.headersSent) return;
    next(error.code === 'ENOENT' ? ApiError.notFound('Source document not found') : error);
  });
});

export default complianceRouter;
