import Site from '../models/Site.js';
import MonitoringImage from '../models/MonitoringImage.js';
import ComplianceAssessment from '../models/ComplianceAssessment.js';
import ComplianceCheck from '../models/ComplianceCheck.js';
import InsuranceCase from '../models/InsuranceCase.js';
import ProjectIntelligence from '../models/ProjectIntelligence.js';
import ApiError from '../utils/ApiError.js';
import logger from '../utils/logger.js';
import { collectProjectEvidence } from './compliance.js';
import { runRiskIntelligenceAgent } from '../agents/riskIntelligenceAgent.js';
import { alertSummary, listExecutiveAlerts, refreshExecutiveAlerts } from './executiveAlerts.js';

/**
 * Extend the M3 evidence set with the latest compliance run, its findings and
 * the matching insurance case. The Intelligence Engine consumes all of it.
 */
export async function collectIntelligenceEvidence(siteId, options = {}) {
  const now = options.now ? new Date(options.now) : new Date();
  const base = await collectProjectEvidence(siteId, { now });
  if (!base.site) throw ApiError.notFound('Site not found');

  const assessment = await ComplianceAssessment.findOne({ siteId })
    .sort({ assessedAt: -1 })
    .lean();

  const [checks, insurance, mediaCount] = await Promise.all([
    assessment
      ? ComplianceCheck.find({ assessmentId: assessment._id }).lean()
      : [],
    assessment ? InsuranceCase.findOne({ assessmentId: assessment._id }).lean() : null,
    MonitoringImage.countDocuments({ siteId, status: 'Analyzed' }),
  ]);

  return {
    ...base,
    compliance: { assessment, checks },
    insurance,
    mediaCount,
  };
}

/**
 * Run the Intelligence Engine, persist the snapshot and refresh project-level
 * alerts. This does not run M3; the orchestrator handles the full sequence.
 */
export async function runIntelligenceForSite(siteId, options = {}) {
  const now = options.now ? new Date(options.now) : new Date();
  const evidence = await collectIntelligenceEvidence(siteId, { now });
  const result = runRiskIntelligenceAgent(evidence, { now });

  const intelligence = await ProjectIntelligence.create({
    siteId,
    status: 'Completed',
    engineVersion: result.engineVersion,
    projectRiskScore: result.projectRiskScore,
    projectRiskLevel: result.projectRiskLevel,
    provisional: result.provisional,
    dataCompleteness: result.dataCompleteness,
    weights: result.weights,
    components: result.components,
    agents: result.agents,
    counts: result.counts,
    topRisks: result.topRisks,
    patterns: result.patterns,
    forecast: result.forecast,
    recommendations: result.recommendations,
    dataGaps: result.dataGaps,
    methodology: result.methodology,
    evidenceWindowDays: result.evidenceWindowDays,
    sourceAssessmentId: result.sourceAssessmentId,
    sourceInsuranceCaseId: result.sourceInsuranceCaseId,
    generatedBy: String(options.generatedBy || '').slice(0, 120),
    generatedAt: now,
  });

  const alerts = await refreshExecutiveAlerts(siteId, intelligence, { now });

  logger.info('Project intelligence completed', {
    siteId: String(siteId),
    intelligenceId: String(intelligence._id),
    projectRiskScore: intelligence.projectRiskScore,
    projectRiskLevel: intelligence.projectRiskLevel,
    dataCompleteness: intelligence.dataCompleteness,
    alerts: alerts.total,
  });

  return { intelligence, evidence, alerts };
}

export async function latestIntelligence(siteId) {
  return ProjectIntelligence.findOne({ siteId }).sort({ generatedAt: -1 }).lean();
}

export async function listIntelligenceHistory(siteId, limit = 20) {
  return ProjectIntelligence.find({ siteId })
    .sort({ generatedAt: -1 })
    .limit(Math.min(100, Math.max(1, Number(limit) || 20)))
    .lean();
}

export async function getIntelligenceRun(id) {
  const intelligence = await ProjectIntelligence.findById(id).lean();
  if (!intelligence) throw ApiError.notFound('Intelligence run not found');
  return intelligence;
}

export async function getIntelligenceOverview(siteId, options = {}) {
  const site = await Site.findById(siteId).lean();
  if (!site) throw ApiError.notFound('Site not found');

  const [intelligence, history, alerts, summary] = await Promise.all([
    latestIntelligence(siteId),
    listIntelligenceHistory(siteId, options.historyLimit || 12),
    listExecutiveAlerts(siteId, { status: 'Open', limit: options.alertLimit || 25 }),
    alertSummary(siteId),
  ]);

  return {
    site,
    intelligence,
    history,
    alerts: alerts.items,
    alertSummary: summary,
    hasIntelligence: Boolean(intelligence),
  };
}

export default {
  collectIntelligenceEvidence,
  runIntelligenceForSite,
  latestIntelligence,
  listIntelligenceHistory,
  getIntelligenceRun,
  getIntelligenceOverview,
};
