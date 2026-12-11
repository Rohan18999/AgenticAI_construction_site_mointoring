import mongoose from 'mongoose';
import Site from '../models/Site.js';
import MonitoringImage from '../models/MonitoringImage.js';
import Hazard from '../models/Hazard.js';
import SafetyAssessment from '../models/SafetyAssessment.js';
import SafetyAlert from '../models/SafetyAlert.js';
import Incident from '../models/Incident.js';
import ComplianceAssessment from '../models/ComplianceAssessment.js';
import ComplianceCheck from '../models/ComplianceCheck.js';
import InsuranceCase from '../models/InsuranceCase.js';
import ProjectIntelligence from '../models/ProjectIntelligence.js';
import ProjectReport from '../models/ProjectReport.js';
import WorkflowRun from '../models/WorkflowRun.js';
import ExecutiveAlert from '../models/ExecutiveAlert.js';
import ApiError from '../utils/ApiError.js';
import { getHealth as getAiHealth } from './aiService.js';
import {
  M4_ENGINE_VERSION,
  M4_ORCHESTRATION_VERSION,
  M4_REPORT_VERSION,
} from '../config/m4Rules.js';
import { latestIntelligence, listIntelligenceHistory } from './intelligence.js';
import { latestReportsByType } from './reporting.js';
import { alertSummary, listExecutiveAlerts } from './executiveAlerts.js';
import { latestWorkflow } from './orchestrator.js';

function daysSince(value) {
  if (!value) return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return Math.floor((Date.now() - date.getTime()) / (24 * 60 * 60 * 1000));
}

function activityStatus(lastActivityAt, hasData) {
  if (!hasData) return 'Awaiting data';
  const age = daysSince(lastActivityAt);
  return age != null && age > 7 ? 'Stale' : 'Operational';
}

function buildAgentList(intelligence, latest, counts) {
  const agents = intelligence?.agents?.length
    ? intelligence.agents.map((agent) => ({
        key: agent.key,
        label: agent.label,
        status: agent.status,
        lastActivityAt: agent.lastActivityAt,
        metric: agent.metric,
        detail: agent.detail,
      }))
    : [
        {
          key: 'siteRisk',
          label: 'Site Risk Agent',
          status: activityStatus(counts.media.lastAnalyzedAt, counts.hazards.total > 0 || counts.media.analyzed > 0),
          lastActivityAt: counts.media.lastAnalyzedAt,
          metric: `${counts.hazards.open} open hazard(s)`,
          detail: 'Hazard findings from the M1 register.',
        },
        {
          key: 'safety',
          label: 'Safety Agent',
          status: activityStatus(counts.safety.lastObservationAt, counts.safety.observations > 0),
          lastActivityAt: counts.safety.lastObservationAt,
          metric: `${counts.safety.observations} observation(s)`,
          detail: 'Worker PPE assessments from M2.',
        },
        {
          key: 'compliance',
          label: 'Compliance Agent',
          status: activityStatus(counts.compliance.lastAssessedAt, counts.compliance.hasAssessment),
          lastActivityAt: counts.compliance.lastAssessedAt,
          metric: counts.compliance.hasAssessment
            ? `${counts.compliance.score == null ? 'Not verifiable' : `${counts.compliance.score}%`}`
            : 'Not assessed',
          detail: 'Evidence-based requirement evaluation.',
        },
        {
          key: 'insurance',
          label: 'Insurance Agent',
          status: activityStatus(counts.insurance.lastAssessedAt, counts.insurance.hasAssessment),
          lastActivityAt: counts.insurance.lastAssessedAt,
          metric: counts.insurance.hasAssessment
            ? `${counts.insurance.score}/100`
            : 'Not assessed',
          detail: 'Explainable insurance exposure model.',
        },
      ];

  agents.push({
    key: 'reporting',
    label: 'Reporting Agent',
    status: activityStatus(latest.reports[0]?.generatedAt, Boolean(latest.reports[0])),
    lastActivityAt: latest.reports[0]?.generatedAt || null,
    metric: `${latest.reports.filter(Boolean).length}/4 report types`,
    detail: 'Daily, executive, audit and project-health reports.',
  });

  agents.push({
    key: 'orchestration',
    label: 'Orchestration',
    status: latest.workflow
      ? latest.workflow.status === 'Failed'
        ? 'Degraded'
        : latest.workflow.status === 'Partial'
          ? 'Stale'
          : 'Operational'
      : 'Awaiting data',
    lastActivityAt: latest.workflow?.finishedAt || latest.workflow?.startedAt || null,
    metric: latest.workflow
      ? `${latest.workflow.status} · ${latest.workflow.steps.filter((step) => step.status === 'Completed').length}/${latest.workflow.steps.length} steps`
      : 'No workflow yet',
    detail: 'Coordinates M1–M3, the Intelligence Engine and Reporting Agent.',
  });

  return agents;
}

function buildModules(intelligence, counts, reports) {
  return [
    {
      key: 'risk',
      label: 'Construction Risk Dashboard',
      path: '/hazards',
      status: counts.hazards.criticalHigh > 0 ? 'Attention' : 'Operational',
      metric: `${counts.hazards.open} open hazard(s)`,
      detail: 'Hazard register, S×L scores and site-condition findings.',
    },
    {
      key: 'safety',
      label: 'Safety Dashboard',
      path: '/safety',
      status: counts.safety.openAlerts > 0 ? 'Attention' : 'Operational',
      metric: `${counts.safety.observations} observation(s)`,
      detail: 'PPE compliance, worker history and safety alerts.',
    },
    {
      key: 'compliance',
      label: 'Compliance Dashboard',
      path: '/compliance',
      status: counts.compliance.openViolations > 0 ? 'Attention' : 'Operational',
      metric: counts.compliance.hasAssessment
        ? `${counts.compliance.score == null ? 'Not verifiable' : `${counts.compliance.score}%`}`
        : 'Not assessed',
      detail: 'Regulatory findings, evidence and corrective actions.',
    },
    {
      key: 'insurance',
      label: 'Insurance Dashboard',
      path: '/compliance',
      status: counts.insurance.riskLevel === 'High' ? 'Attention' : 'Operational',
      metric: counts.insurance.hasAssessment
        ? `${counts.insurance.score}/100`
        : 'Not assessed',
      detail: 'Exposure factors, claim risk and policy status.',
    },
    {
      key: 'executive',
      label: 'Executive Project Dashboard',
      path: '/executive',
      status: intelligence ? 'Operational' : 'Awaiting data',
      metric: intelligence
        ? `${intelligence.projectRiskScore ?? '—'}/100`
        : 'No intelligence run',
      detail: 'Consolidated project risk, agent status and actions.',
    },
    {
      key: 'reports',
      label: 'Reports',
      path: '/reports',
      status: reports.filter(Boolean).length ? 'Operational' : 'Awaiting data',
      metric: `${reports.filter(Boolean).length}/4 report types`,
      detail: 'Daily, executive, audit and project-health reports.',
    },
  ];
}

function buildActivity({ hazards, alerts, checks, incidents, reports, workflows }) {
  const items = [];
  hazards.slice(0, 5).forEach((hazard) => {
    items.push({
      type: 'hazard',
      title: hazard.hazardType || hazard.className || 'Hazard detected',
      detail: `${hazard.riskLevel} · S${hazard.severity} × L${hazard.likelihood} = ${hazard.riskScore}`,
      status: hazard.status,
      at: hazard.detectedAt || hazard.createdAt,
      path: `/hazards/${hazard._id}`,
    });
  });
  alerts.slice(0, 5).forEach((alert) => {
    items.push({
      type: 'safety_alert',
      title: alert.title || 'PPE alert',
      detail: `${alert.severity} · ${alert.occurrences || 1} occurrence(s)`,
      status: alert.status,
      at: alert.lastSeenAt || alert.createdAt,
      path: '/safety',
    });
  });
  checks.slice(0, 5).forEach((check) => {
    items.push({
      type: 'compliance',
      title: check.requirementName,
      detail: `${check.category} · ${check.status}`,
      status: check.violationStatus || check.status,
      at: check.assessedAt || check.createdAt,
      path: '/compliance',
    });
  });
  incidents.slice(0, 5).forEach((incident) => {
    items.push({
      type: 'incident',
      title: incident.incidentType,
      detail: `${incident.severity} · ${incident.status}`,
      status: incident.status,
      at: incident.occurredAt || incident.createdAt,
      path: '/compliance',
    });
  });
  reports.filter(Boolean).slice(0, 4).forEach((report) => {
    items.push({
      type: 'report',
      title: report.title,
      detail: `${report.reportType} report generated`,
      status: report.status,
      at: report.generatedAt,
      path: '/reports',
    });
  });
  workflows.slice(0, 3).forEach((workflow) => {
    items.push({
      type: 'workflow',
      title: `Orchestration ${workflow.status.toLowerCase()}`,
      detail: workflow.summary || `${workflow.steps.length} coordinated steps`,
      status: workflow.status,
      at: workflow.finishedAt || workflow.startedAt,
      path: '/executive',
    });
  });

  return items
    .filter((item) => item.at)
    .sort((a, b) => new Date(b.at) - new Date(a.at))
    .slice(0, 14);
}

/**
 * Consolidated executive overview. It works even before the first intelligence
 * run by falling back to the underlying M1–M3 counts.
 */
export async function getExecutiveOverview(siteId) {
  const site = await Site.findById(siteId).lean();
  if (!site) throw ApiError.notFound('Site not found');

  const [
    intelligence,
    reports,
    workflow,
    alertsResult,
    summary,
    history,
    hazardRows,
    hazardLevelRows,
    latestSafety,
    openSafetyAlertCount,
    latestCompliance,
    latestInsurance,
    incidents,
    safetyAlerts,
    complianceChecks,
    mediaCount,
    lastMedia,
    incidentCounts,
    workflowHistory,
  ] = await Promise.all([
    latestIntelligence(siteId),
    latestReportsByType(siteId),
    latestWorkflow(siteId),
    listExecutiveAlerts(siteId, { status: 'Open', limit: 25 }),
    alertSummary(siteId),
    listIntelligenceHistory(siteId, 12),
    Hazard.find({ siteId }).sort({ detectedAt: -1 }).limit(10).lean(),
    Hazard.aggregate([
      { $match: { siteId: new mongoose.Types.ObjectId(String(siteId)) } },
      {
        $group: {
          _id: '$riskLevel',
          total: { $sum: 1 },
          open: {
            $sum: {
              $cond: [
                { $in: ['$status', ['Open', 'Acknowledged', 'In Progress']] },
                1,
                0,
              ],
            },
          },
        },
      },
    ]),
    SafetyAssessment.findOne({ siteId }).sort({ createdAt: -1 }).lean(),
    SafetyAlert.countDocuments({ siteId, status: { $ne: 'Resolved' } }),
    ComplianceAssessment.findOne({ siteId }).sort({ assessedAt: -1 }).lean(),
    InsuranceCase.findOne({ siteId }).sort({ assessedAt: -1 }).lean(),
    Incident.find({ siteId }).sort({ occurredAt: -1 }).limit(10).lean(),
    SafetyAlert.find({ siteId, status: { $ne: 'Resolved' } }).sort({ lastSeenAt: -1 }).limit(10).lean(),
    ComplianceCheck.find({ siteId }).sort({ assessedAt: -1 }).limit(10).lean(),
    MonitoringImage.countDocuments({ siteId, status: 'Analyzed' }),
    MonitoringImage.findOne({ siteId, status: 'Analyzed' }).sort({ analyzedAt: -1 }).lean(),
    Incident.aggregate([
      { $match: { siteId: new mongoose.Types.ObjectId(String(siteId)) } },
      { $group: { _id: '$status', count: { $sum: 1 } } },
    ]),
    WorkflowRun.find({ siteId }).sort({ startedAt: -1 }).limit(6).lean(),
  ]);

  const hazardLevels = { Low: 0, Medium: 0, High: 0, Critical: 0 };
  let hazardTotal = 0;
  let openHazardTotal = 0;
  let openCriticalHigh = 0;
  hazardLevelRows.forEach((row) => {
    if (hazardLevels[row._id] != null) hazardLevels[row._id] = row.total;
    hazardTotal += row.total;
    openHazardTotal += row.open;
    if (row._id === 'Critical' || row._id === 'High') openCriticalHigh += row.open;
  });

  const incidentCountMap = Object.fromEntries(
    incidentCounts.map((row) => [row._id, row.count]),
  );
  const closedIncidents = incidentCountMap.Closed || 0;

  const counts = {
    hazards: {
      total: hazardTotal,
      open: openHazardTotal,
      criticalHigh: openCriticalHigh,
      byLevel: hazardLevels,
    },
    safety: {
      observations: latestSafety ? await SafetyAssessment.countDocuments({ siteId }) : 0,
      openAlerts: openSafetyAlertCount,
      lastObservationAt: latestSafety?.createdAt || null,
    },
    compliance: {
      hasAssessment: Boolean(latestCompliance),
      score: latestCompliance?.complianceScore ?? null,
      openViolations: latestCompliance?.openViolations ?? 0,
      auditReadiness: latestCompliance?.auditReadiness ?? 0,
      lastAssessedAt: latestCompliance?.assessedAt || null,
    },
    insurance: {
      hasAssessment: Boolean(latestInsurance),
      score: latestInsurance?.riskScore ?? null,
      riskLevel: latestInsurance?.riskLevel ?? null,
      claimRisk: latestInsurance?.claimRisk ?? null,
      lastAssessedAt: latestInsurance?.assessedAt || null,
    },
    incidents: {
      total: Object.values(incidentCountMap).reduce((sum, value) => sum + value, 0),
      open: incidentCountMap.Open || 0,
      underReview: incidentCountMap['Under Review'] || 0,
      closed: closedIncidents,
    },
    media: {
      analyzed: mediaCount,
      lastAnalyzedAt: lastMedia?.analyzedAt || lastMedia?.createdAt || null,
    },
  };

  const agents = buildAgentList(intelligence, { reports, workflow }, counts);
  const modules = buildModules(intelligence, counts, reports);
  const riskHistory = history
    .slice()
    .reverse()
    .map((run) => ({
      id: run._id,
      score: run.projectRiskScore,
      level: run.projectRiskLevel,
      completeness: run.dataCompleteness,
      generatedAt: run.generatedAt,
    }));

  return {
    site,
    hasIntelligence: Boolean(intelligence),
    intelligence,
    riskHistory,
    alerts: alertsResult.items,
    alertSummary: summary,
    reports,
    latestWorkflow: workflow,
    workflows: workflowHistory,
    agents,
    modules,
    activity: buildActivity({
      hazards: hazardRows,
      alerts: safetyAlerts,
      checks: complianceChecks,
      incidents,
      reports,
      workflows: workflowHistory,
    }),
    kpis: {
      projectRiskScore: intelligence?.projectRiskScore ?? null,
      projectRiskLevel: intelligence?.projectRiskLevel ?? null,
      provisional: intelligence?.provisional ?? true,
      dataCompleteness: intelligence?.dataCompleteness ?? 0,
      openAlerts: summary.open,
      openExecutiveAlerts: summary.open,
      openSafetyAlerts: counts.safety.openAlerts,
      openHazards: intelligence?.counts?.hazards?.open ?? counts.hazards.open,
      criticalHighHazards:
        intelligence?.counts?.hazards?.criticalHigh ?? counts.hazards.criticalHigh,
      complianceScore: intelligence?.counts?.compliance?.score ?? counts.compliance.score,
      openViolations:
        intelligence?.counts?.compliance?.openViolations ?? counts.compliance.openViolations,
      insuranceRiskScore:
        intelligence?.counts?.insurance?.score ?? counts.insurance.score,
      insuranceRiskLevel:
        intelligence?.counts?.insurance?.level ?? counts.insurance.riskLevel,
      resolvedIncidents: counts.incidents.closed,
      openIncidents: counts.incidents.open,
      observations: intelligence?.counts?.safety?.observations ?? counts.safety.observations,
      lastIntelligenceAt: intelligence?.generatedAt || null,
    },
    recommendations: intelligence?.recommendations || [],
    topRisks: intelligence?.topRisks || [],
    patterns: intelligence?.patterns || [],
    forecast: intelligence?.forecast || null,
    dataGaps: intelligence?.dataGaps || [],
  };
}

export async function getDeploymentStatus() {
  const ai = await getAiHealth();
  const [
    sites,
    workflows,
    completedWorkflows,
    intelligenceRuns,
    reports,
    openAlerts,
  ] = await Promise.all([
    Site.countDocuments(),
    WorkflowRun.countDocuments(),
    WorkflowRun.countDocuments({ status: 'Completed' }),
    ProjectIntelligence.countDocuments(),
    ProjectReport.countDocuments(),
    ExecutiveAlert.countDocuments({ status: { $ne: 'Resolved' } }),
  ]);

  const databaseConnected = mongoose.connection.readyState === 1;
  const checks = [
    {
      key: 'database',
      label: 'MongoDB',
      status: databaseConnected ? 'Operational' : 'Degraded',
      detail: databaseConnected ? 'Connected' : 'Disconnected',
    },
    {
      key: 'aiService',
      label: 'Perception service',
      status: ai.status === 'ok' ? 'Operational' : 'Degraded',
      detail: ai.loaded ? 'YOLO checkpoints loaded' : ai.error || 'Model not loaded',
    },
    {
      key: 'intelligence',
      label: 'Risk Intelligence Engine',
      status: 'Operational',
      detail: M4_ENGINE_VERSION,
    },
    {
      key: 'reporting',
      label: 'Reporting Agent',
      status: 'Operational',
      detail: M4_REPORT_VERSION,
    },
    {
      key: 'orchestration',
      label: 'Orchestration',
      status: 'Operational',
      detail: M4_ORCHESTRATION_VERSION,
    },
  ];

  return {
    status: checks.every((check) => check.status === 'Operational') ? 'ok' : 'degraded',
    checks,
    versions: {
      engine: M4_ENGINE_VERSION,
      reporting: M4_REPORT_VERSION,
      orchestration: M4_ORCHESTRATION_VERSION,
    },
    counts: {
      sites,
      workflows,
      completedWorkflows,
      intelligenceRuns,
      reports,
      openAlerts,
    },
    aiService: ai,
    uptimeSeconds: Math.round(process.uptime()),
  };
}

export default { getExecutiveOverview, getDeploymentStatus };
