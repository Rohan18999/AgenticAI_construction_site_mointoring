import express from 'express';
import mongoose from 'mongoose';
import ApiError from '../utils/ApiError.js';
import { reportTypeKeys, REPORT_TYPE_KEYS } from '../config/m4Rules.js';
import {
  generateReportsForSite,
  getLatestReport,
  getReport,
  latestReportsByType,
  listReports,
} from '../services/reporting.js';
import { buildProjectReportPdf } from '../services/projectReportPdf.js';

export const reportsRouter = express.Router();

function validObjectId(value, label) {
  if (!mongoose.isValidObjectId(value)) throw ApiError.badRequest(`Invalid ${label}`);
  return value;
}

function requireSiteId(value) {
  if (!value) throw ApiError.badRequest('siteId is required');
  return validObjectId(value, 'siteId');
}

function safeFilename(value) {
  return String(value || 'project-report')
    .replace(/[^a-z0-9-_]+/gi, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80)
    .toLowerCase();
}

reportsRouter.post('/generate', async (req, res) => {
  const siteId = requireSiteId(req.body?.siteId);
  const reportTypes = reportTypeKeys(req.body?.reportTypes);
  if (req.body?.reportTypes && !reportTypes.length) {
    throw ApiError.badRequest(
      `reportTypes must include at least one of: ${REPORT_TYPE_KEYS.join(', ')}`,
    );
  }

  const result = await generateReportsForSite(siteId, {
    reportTypes,
    refresh: Boolean(req.body?.refresh),
    generatedBy: req.body?.generatedBy,
    intelligenceId: req.body?.intelligenceId,
  });

  res.status(201).json({
    site: result.site,
    intelligence: result.intelligence,
    reports: result.reports,
    reportTypes: result.reportTypes,
  });
});

reportsRouter.get('/latest', async (req, res) => {
  const siteId = requireSiteId(req.query.siteId);
  if (req.query.reportType) {
    const result = await getLatestReport(siteId, req.query.reportType);
    return res.json(result);
  }
  const reports = await latestReportsByType(siteId);
  return res.json({ reports });
});

reportsRouter.get('/', async (req, res) => {
  const siteId = requireSiteId(req.query.siteId);
  if (req.query.reportType && !REPORT_TYPE_KEYS.includes(req.query.reportType)) {
    throw ApiError.badRequest(`Unknown reportType: ${req.query.reportType}`);
  }
  const result = await listReports(siteId, {
    reportType: req.query.reportType,
    intelligenceId: req.query.intelligenceId,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.json(result);
});

reportsRouter.get('/:id/pdf', async (req, res) => {
  validObjectId(req.params.id, 'report id');
  const data = await getReport(req.params.id);
  const buffer = await buildProjectReportPdf(data);
  const filename = `${safeFilename(data.site?.name)}-${data.report.reportType}-report.pdf`;
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Content-Length', buffer.length);
  res.send(buffer);
});

reportsRouter.get('/:id', async (req, res) => {
  validObjectId(req.params.id, 'report id');
  const result = await getReport(req.params.id);
  res.json(result);
});

export default reportsRouter;
