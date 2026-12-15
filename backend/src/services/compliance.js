import Site from '../models/Site.js';
import Hazard from '../models/Hazard.js';
import MonitoringImage from '../models/MonitoringImage.js';
import SafetyAssessment from '../models/SafetyAssessment.js';
import SafetyAlert from '../models/SafetyAlert.js';
import Incident from '../models/Incident.js';
import Inspection from '../models/Inspection.js';
import InsurancePolicy from '../models/InsurancePolicy.js';
import ComplianceAssessment from '../models/ComplianceAssessment.js';
import ComplianceCheck from '../models/ComplianceCheck.js';
import InsuranceCase from '../models/InsuranceCase.js';
import {
  runComplianceAgent,
  categoryBreakdown,
} from '../agents/complianceAgent.js';
import { runInsuranceAgent } from '../agents/insuranceAgent.js';
import {
  COMPLIANCE_CATEGORIES,
  EVIDENCE_WINDOW_DAYS,
  OPEN_HAZARD_STATUSES,
  OPEN_INCIDENT_STATUSES,
} from '../config/complianceRules.js';
import ApiError from '../utils/ApiError.js';
import {
  decoratePolicies,
  loadSitePolicies,
  orderPolicies,
  selectPrimaryPolicy,
} from './insurancePolicies.js';

const DAY_MS = 24 * 60 * 60 * 1000;

function daysAgo(now, days) {
  return new Date(now.getTime() - days * DAY_MS);
}

/**
 * Collect every record the two agents are allowed to use.
 *
 * The queries deliberately keep unresolved hazards/alerts even when they are
 * older than the evidence window: an open hazard is still an open hazard.
 * Resolved records are only loaded inside the window so stale history does not
 * keep inflating the current assessment.
 */
export async function collectProjectEvidence(siteId, options = {}) {
  const now = options.now ? new Date(options.now) : new Date();
  const windowDays = options.windowDays || EVIDENCE_WINDOW_DAYS;
  const since = daysAgo(now, windowDays);

  const [site, hazards, assessments, alerts, incidents, policyRecords, lastMedia, lastInspection] =
    await Promise.all([
      Site.findById(siteId).lean(),
      Hazard.find({
        siteId,
        $or: [{ status: { $in: OPEN_HAZARD_STATUSES } }, { detectedAt: { $gte: since } }],
      })
        .sort({ detectedAt: -1 })
        .limit(500)
        .lean(),
      SafetyAssessment.find({ siteId, createdAt: { $gte: since } })
        .sort({ createdAt: -1 })
        .limit(1000)
        .lean(),
      SafetyAlert.find({
        siteId,
        $or: [{ status: { $ne: 'Resolved' } }, { lastSeenAt: { $gte: since } }],
      })
        .sort({ lastSeenAt: -1 })
        .limit(500)
        .lean(),
      Incident.find({
        siteId,
        $or: [
          { status: { $in: OPEN_INCIDENT_STATUSES } },
          { occurredAt: { $gte: since } },
        ],
      })
        .sort({ occurredAt: -1 })
        .limit(500)
        .lean(),
      InsurancePolicy.find({ siteId }).sort({ validTo: -1, updatedAt: -1 }).limit(100).lean(),
      MonitoringImage.findOne({ siteId, status: 'Analyzed' })
        .sort({ analyzedAt: -1, createdAt: -1 })
        .select('analyzedAt createdAt')
        .lean(),
      Inspection.findOne({ siteId, completedAt: { $ne: null } })
        .sort({ completedAt: -1 })
        .select('completedAt title type inspector score')
        .lean(),
    ]);

  const policies = decoratePolicies(policyRecords, now);
  const policy = selectPrimaryPolicy(policies, now);

  return {
    site,
    hazards,
    assessments,
    alerts,
    incidents,
    policies,
    policy,
    lastMediaAt: lastMedia?.analyzedAt || lastMedia?.createdAt || null,
    lastInspection: lastInspection || null,
    lastInspectionAt: lastInspection?.completedAt || null,
    windowDays,
  };
}

async function resolutionMap(siteId) {
  const resolved = await ComplianceCheck.find({
    siteId,
    violationStatus: 'Resolved',
    violationFingerprint: { $ne: '' },
  })
    .sort({ resolvedAt: -1 })
    .limit(1000)
    .lean();

  const map = new Map();
  resolved.forEach((check) => {
    if (!map.has(check.violationFingerprint)) map.set(check.violationFingerprint, check);
  });
  return map;
}

/**
 * Run both agents and persist the run, its findings and the insurance case.
 *
 * Compliance runs first: the Insurance Agent consumes its findings, which is
 * the M3 connection between the two modules.
 */
export async function runAssessment(siteId, options = {}) {
  const now = options.now ? new Date(options.now) : new Date();
  const evidence = await collectProjectEvidence(siteId, { now });
  if (!evidence.site) throw ApiError.notFound('Site not found');

  const compliance = runComplianceAgent(evidence, { now });
  const priorResolutions = await resolutionMap(siteId);

  const assessment = await ComplianceAssessment.create({
    siteId,
    status: 'Completed',
    rulesVersion: compliance.summary.rulesVersion,
    complianceScore: compliance.summary.complianceScore,
    auditReadiness: compliance.summary.auditReadiness,
    openViolations: compliance.summary.openViolations,
    counts: compliance.summary.counts,
    weights: compliance.summary.weights,
    evidenceWindowDays: compliance.summary.evidenceWindowDays,
    dataGaps: compliance.summary.dataGaps,
    assessedBy: String(options.assessedBy || '').slice(0, 120),
    assessedAt: now,
  });

  const checkDocs = compliance.checks.map((check) => {
    const resolved =
      check.status === 'Non-compliant'
        ? priorResolutions.get(check.violationFingerprint)
        : null;
    return {
      ...check,
      assessmentId: assessment._id,
      siteId,
      violationStatus:
        check.status === 'Non-compliant' ? (resolved ? 'Resolved' : 'Open') : 'None',
      resolvedAt: resolved ? resolved.resolvedAt : null,
      resolvedBy: resolved ? resolved.resolvedBy : '',
      resolutionNote: resolved ? resolved.resolutionNote : '',
    };
  });

  const checks = await ComplianceCheck.insertMany(checkDocs);
  const openViolations = checks.filter(
    (check) => check.violationStatus === 'Open',
  ).length;

  const insurance = runInsuranceAgent(
    evidence,
    { summary: { ...compliance.summary, openViolations }, checks },
    { now },
  );
  const insuranceCase = await InsuranceCase.create({
    ...insurance,
    assessmentId: assessment._id,
    siteId,
    policyId: evidence.policy?._id || null,
    assessedAt: now,
  });

  assessment.openViolations = openViolations;
  assessment.insuranceCaseId = insuranceCase._id;
  await assessment.save();

  return {
    site: evidence.site,
    assessment,
    checks,
    insurance: insuranceCase,
    categories: categoryBreakdown(checks),
    evidenceWindowDays: evidence.windowDays,
  };
}

export async function latestAssessment(siteId) {
  return ComplianceAssessment.findOne({ siteId }).sort({ assessedAt: -1 }).lean();
}

export async function getOverview(siteId) {
  const site = await Site.findById(siteId).lean();
  if (!site) throw ApiError.notFound('Site not found');

  const assessment = await latestAssessment(siteId);
  if (!assessment) {
    const [policies, incidents] = await Promise.all([
      loadSitePolicies(siteId),
      Incident.find({ siteId }).sort({ occurredAt: -1 }).limit(20).lean(),
    ]);
    const policy = selectPrimaryPolicy(policies);
    return {
      site,
      assessment: null,
      checks: [],
      categories: COMPLIANCE_CATEGORIES.map((category) => ({
        key: category.key,
        label: category.label,
        total: 0,
        applicable: 0,
        compliant: 0,
        nonCompliant: 0,
        pending: 0,
        notApplicable: 0,
        score: null,
        auditReadiness: 0,
      })),
      insurance: null,
      policy,
      policies: orderPolicies(policies, policy?._id),
      primaryPolicyId: policy?._id || null,
      incidents,
      kpis: {
        complianceScore: null,
        openViolations: 0,
        insuranceRiskScore: null,
        insuranceRiskLevel: null,
        auditReadiness: 0,
        hasAssessment: false,
      },
      lastAssessedAt: null,
    };
  }

  const [checks, insurance, policies, incidents] = await Promise.all([
    ComplianceCheck.find({ assessmentId: assessment._id })
      .sort({ category: 1, weight: -1, requirementName: 1 })
      .lean(),
    InsuranceCase.findOne({ assessmentId: assessment._id }).lean(),
    loadSitePolicies(siteId),
    Incident.find({ siteId }).sort({ occurredAt: -1 }).limit(20).lean(),
  ]);

  const policy = selectPrimaryPolicy(policies);

  const openViolations = checks.filter(
    (check) => check.violationStatus === 'Open',
  ).length;

  return {
    site,
    assessment,
    checks,
    categories: categoryBreakdown(checks),
    insurance,
    policy,
    policies: orderPolicies(policies, policy?._id),
    primaryPolicyId: policy?._id || null,
    incidents,
    kpis: {
      complianceScore: assessment.complianceScore,
      openViolations,
      insuranceRiskScore: insurance?.riskScore ?? null,
      insuranceRiskLevel: insurance?.riskLevel ?? null,
      auditReadiness: assessment.auditReadiness,
      hasAssessment: true,
    },
    lastAssessedAt: assessment.assessedAt,
  };
}

export async function listChecks(siteId, filters = {}) {
  let assessmentId = filters.assessmentId;
  if (!assessmentId) {
    const assessment = await latestAssessment(siteId);
    if (!assessment) return { items: [], total: 0, page: 1, limit: 0, pages: 1 };
    assessmentId = assessment._id;
  }

  const query = { siteId, assessmentId };
  if (filters.status) query.status = filters.status;
  if (filters.category) query.category = filters.category;
  if (filters.violationStatus) query.violationStatus = filters.violationStatus;

  const page = Math.max(1, Number.parseInt(filters.page, 10) || 1);
  const limit = Math.min(200, Math.max(1, Number.parseInt(filters.limit, 10) || 100));

  const [items, total] = await Promise.all([
    ComplianceCheck.find(query)
      .sort({ category: 1, weight: -1, requirementName: 1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    ComplianceCheck.countDocuments(query),
  ]);

  return { items, total, page, limit, pages: Math.ceil(total / limit) || 1 };
}

export async function resolveCheck(checkId, options = {}) {
  const check = await ComplianceCheck.findById(checkId);
  if (!check) throw ApiError.notFound('Compliance check not found');
  if (check.status !== 'Non-compliant') {
    throw ApiError.badRequest('Only a non-compliant check can be resolved');
  }

  check.violationStatus = 'Resolved';
  check.resolvedAt = new Date();
  check.resolvedBy = String(options.resolvedBy || 'Supervisor').slice(0, 120);
  check.resolutionNote = String(options.note || '').slice(0, 1000);
  await check.save();

  const openViolations = await ComplianceCheck.countDocuments({
    assessmentId: check.assessmentId,
    violationStatus: 'Open',
  });
  await ComplianceAssessment.updateOne(
    { _id: check.assessmentId },
    { openViolations },
  );

  return { check, openViolations };
}

export async function getHistory(siteId, limit = 20) {
  const assessments = await ComplianceAssessment.find({ siteId })
    .sort({ assessedAt: -1 })
    .limit(Math.min(100, Math.max(1, Number(limit) || 20)))
    .lean();

  const insuranceCases = await InsuranceCase.find({
    assessmentId: { $in: assessments.map((assessment) => assessment._id) },
  }).lean();
  const insuranceMap = new Map(
    insuranceCases.map((item) => [String(item.assessmentId), item]),
  );

  return assessments.map((assessment) => ({
    ...assessment,
    insurance: insuranceMap.get(String(assessment._id)) || null,
  }));
}

export default {
  collectProjectEvidence,
  runAssessment,
  latestAssessment,
  getOverview,
  listChecks,
  resolveCheck,
  getHistory,
};
