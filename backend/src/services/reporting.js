import mongoose from 'mongoose';
import Site from '../models/Site.js';
import ProjectReport from '../models/ProjectReport.js';
import ProjectIntelligence from '../models/ProjectIntelligence.js';
import ApiError from '../utils/ApiError.js';
import { runReportingAgent } from '../agents/reportingAgent.js';
import { REPORT_TYPE_KEYS, DEFAULT_REPORT_TYPE_KEYS, reportTypeKeys } from '../config/m4Rules.js';
import { collectIntelligenceEvidence, latestIntelligence, runIntelligenceForSite } from './intelligence.js';

/**
 * Generate the Reporting Agent outputs for a site.
 *
 * If no intelligence run exists (or `refresh` is set), the engine runs first so
 * a report can never be built from a stale or missing project assessment.
 */
export async function generateReportsForSite(siteId, options = {}) {
  const now = options.now ? new Date(options.now) : new Date();
  const site = await Site.findById(siteId).lean();
  if (!site) throw ApiError.notFound('Site not found');

  let intelligence = null;
  let evidence = null;

  if (options.intelligenceId) {
    intelligence = await ProjectIntelligence.findById(options.intelligenceId).lean();
    if (!intelligence) throw ApiError.notFound('Intelligence run not found');
  } else if (!options.refresh) {
    intelligence = await latestIntelligence(siteId);
  }

  if (!intelligence || options.refresh) {
    const run = await runIntelligenceForSite(siteId, {
      now,
      generatedBy: options.generatedBy,
    });
    intelligence = run.intelligence.toObject ? run.intelligence.toObject() : run.intelligence;
    evidence = run.evidence;
  }

  if (!evidence) {
    evidence = await collectIntelligenceEvidence(siteId, { now });
  }

  const reportTypes = reportTypeKeys(options.reportTypes);
  const drafts = runReportingAgent({
    site,
    intelligence,
    evidence,
    now,
    reportTypes,
  });

  const reports = await ProjectReport.insertMany(
    drafts.map((draft) => ({
      siteId,
      intelligenceId: intelligence._id,
      reportType: draft.reportType,
      title: draft.title,
      status: 'Ready',
      periodFrom: draft.periodFrom,
      periodTo: draft.periodTo,
      summary: draft.summary,
      sections: draft.sections,
      metrics: draft.metrics,
      reportVersion: draft.reportVersion,
      generatedBy: String(options.generatedBy || '').slice(0, 120),
      generatedAt: now,
    })),
  );

  return {
    site,
    intelligence,
    reports,
    reportTypes: reportTypes.length ? reportTypes : [...DEFAULT_REPORT_TYPE_KEYS],
  };
}

export async function listReports(siteId, filters = {}) {
  const query = { siteId };
  if (filters.reportType) query.reportType = filters.reportType;
  if (filters.intelligenceId) query.intelligenceId = filters.intelligenceId;

  const page = Math.max(1, Number.parseInt(filters.page, 10) || 1);
  const limit = Math.min(100, Math.max(1, Number.parseInt(filters.limit, 10) || 20));

  const [items, total] = await Promise.all([
    ProjectReport.find(query)
      .select(
        'siteId intelligenceId reportType title status periodFrom periodTo summary metrics reportVersion generatedBy generatedAt createdAt',
      )
      .sort({ generatedAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    ProjectReport.countDocuments(query),
  ]);

  return { items, total, page, limit, pages: Math.ceil(total / limit) || 1 };
}

export async function latestReportsByType(siteId) {
  const latest = await ProjectReport.aggregate([
    { $match: { siteId: new mongoose.Types.ObjectId(String(siteId)) } },
    { $sort: { generatedAt: -1 } },
    { $group: { _id: '$reportType', report: { $first: '$$ROOT' } } },
  ]);

  const byType = new Map(latest.map((row) => [row._id, row.report]));
  return DEFAULT_REPORT_TYPE_KEYS.map((type) => byType.get(type) || null);
}

export async function getReport(id) {
  const report = await ProjectReport.findById(id).lean();
  if (!report) throw ApiError.notFound('Report not found');
  const site = await Site.findById(report.siteId).lean();
  const intelligence = await ProjectIntelligence.findById(report.intelligenceId).lean();
  return { report, site, intelligence };
}

export async function getLatestReport(siteId, reportType) {
  const query = { siteId };
  if (reportType) query.reportType = reportType;
  const report = await ProjectReport.findOne(query).sort({ generatedAt: -1 }).lean();
  if (!report) throw ApiError.notFound('No report has been generated for this site');
  const site = await Site.findById(report.siteId).lean();
  const intelligence = await ProjectIntelligence.findById(report.intelligenceId).lean();
  return { report, site, intelligence };
}

export default {
  generateReportsForSite,
  listReports,
  latestReportsByType,
  getReport,
  getLatestReport,
};
