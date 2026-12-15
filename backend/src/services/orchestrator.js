import crypto from 'node:crypto';
import Site from '../models/Site.js';
import WorkflowRun from '../models/WorkflowRun.js';
import ProjectReport from '../models/ProjectReport.js';
import ApiError from '../utils/ApiError.js';
import logger from '../utils/logger.js';
import { M4_ORCHESTRATION_VERSION } from '../config/m4Rules.js';
import { runAssessment } from './compliance.js';
import { collectIntelligenceEvidence, runIntelligenceForSite } from './intelligence.js';
import { generateReportsForSite } from './reporting.js';
import { syncMitigationTasks } from './mitigation.js';

const STEP_DEFINITIONS = [
  { key: 'collect', label: 'Collect M1–M3 evidence' },
  { key: 'compliance', label: 'Run Compliance + Insurance Agents' },
  { key: 'intelligence', label: 'Run Construction Risk Intelligence Engine' },
  { key: 'alerts', label: 'Refresh executive alerts' },
  { key: 'mitigation', label: 'Sync risk mitigation tasks' },
  { key: 'reports', label: 'Generate project reports' },
  { key: 'publish', label: 'Publish dashboard result' },
];

function newWorkflowSteps() {
  return STEP_DEFINITIONS.map((step) => ({
    ...step,
    status: 'Pending',
    detail: '',
    error: '',
    startedAt: null,
    finishedAt: null,
    durationMs: 0,
  }));
}

function idempotencyKeyFor(siteId, options = {}) {
  if (options.idempotencyKey) {
    // Scope caller-supplied keys to the site so one project cannot block a
    // workflow request for another project.
    return `${siteId}:${String(options.idempotencyKey).slice(0, 200)}`;
  }
  const random = crypto.randomBytes(6).toString('hex');
  return `${options.trigger || 'manual'}:${siteId}:${Date.now()}:${random}`;
}

async function markStep(workflow, key, values) {
  const step = workflow.steps.find((item) => item.key === key);
  if (!step) return;
  Object.assign(step, values);
  await workflow.save();
}

async function runStep(workflow, key, fn) {
  const startedAt = new Date();
  await markStep(workflow, key, { status: 'Running', startedAt });
  try {
    const result = await fn();
    const finishedAt = new Date();
    await markStep(workflow, key, {
      status: 'Completed',
      finishedAt,
      durationMs: finishedAt - startedAt,
      detail: result?.detail || '',
    });
    return { ok: true, result };
  } catch (error) {
    const finishedAt = new Date();
    await markStep(workflow, key, {
      status: 'Failed',
      finishedAt,
      durationMs: finishedAt - startedAt,
      error: String(error.message || error).slice(0, 2000),
      detail: 'Step failed; the workflow continued where safe.',
    });
    logger.warn('Workflow step failed', {
      workflowId: String(workflow._id),
      step: key,
      error: error.message,
    });
    return { ok: false, error };
  }
}

async function hydrateWorkflow(workflow) {
  if (!workflow) return null;
  const plain = workflow.toObject ? workflow.toObject() : workflow;
  const reports = plain.reportIds?.length
    ? await ProjectReport.find({ _id: { $in: plain.reportIds } })
        .select('reportType title generatedAt status')
        .lean()
    : [];
  return { ...plain, reports };
}

/**
 * Run the complete M4 workflow for one site.
 *
 * The orchestrator is a workflow service, not an AI agent. It coordinates the
 * existing M1–M3 agents, the Intelligence Engine, the Reporting Agent and the
 * alert publication step, and records every step for audit.
 */
export async function runProjectWorkflow(siteId, options = {}) {
  const now = options.now ? new Date(options.now) : new Date();
  const site = await Site.findById(siteId).lean();
  if (!site) throw ApiError.notFound('Site not found');

  const idempotencyKey = idempotencyKeyFor(siteId, options);
  const existing = await WorkflowRun.findOne({ idempotencyKey });
  if (existing) {
    return {
      workflow: await hydrateWorkflow(existing),
      duplicated: true,
      alreadyRunning: existing.status === 'Running',
    };
  }

  // A double-clicked manual run should not create two full workflows. Automatic
  // monitoring runs use their own idempotency key and are not blocked here.
  if (!options.idempotencyKey && (options.trigger || 'manual') === 'manual') {
    const recent = await WorkflowRun.findOne({
      siteId,
      trigger: 'manual',
      status: 'Running',
      startedAt: { $gte: new Date(now.getTime() - 60_000) },
    }).sort({ startedAt: -1 });
    if (recent) {
      return {
        workflow: await hydrateWorkflow(recent),
        duplicated: true,
        alreadyRunning: true,
      };
    }
  }

  const workflow = await WorkflowRun.create({
    siteId,
    trigger: options.trigger || 'manual',
    status: 'Running',
    idempotencyKey,
    requestedBy: String(options.requestedBy || '').slice(0, 120),
    orchestrationVersion: M4_ORCHESTRATION_VERSION,
    steps: newWorkflowSteps(),
    startedAt: now,
  });

  logger.info('Workflow started', {
    workflowId: String(workflow._id),
    siteId: String(siteId),
    trigger: workflow.trigger,
    requestedBy: workflow.requestedBy,
  });

  let intelligence = null;
  let reportResult = null;
  let alertResult = null;
  let evidenceSummary = '';
  let failedSteps = 0;

  const collect = await runStep(workflow, 'collect', async () => {
    const evidence = await collectIntelligenceEvidence(siteId, { now });
    evidenceSummary = `${evidence.hazards.length} hazard(s), ${evidence.assessments.length} observation(s), ${evidence.incidents.length} incident(s), ${evidence.policies.length} policy record(s), ${evidence.mediaCount} analysed media file(s).`;
    return { detail: evidenceSummary };
  });
  if (!collect.ok) failedSteps += 1;

  const compliance = await runStep(workflow, 'compliance', async () => {
    const result = await runAssessment(siteId, {
      now,
      assessedBy: options.requestedBy || 'Orchestrator',
    });
    return {
      detail: `${result.checks.length} requirement(s) evaluated; compliance score ${
        result.assessment.complianceScore == null
          ? 'not verifiable'
          : `${result.assessment.complianceScore}%`
      }; insurance risk ${result.insurance.riskScore}/100 (${result.insurance.riskLevel}).`,
    };
  });
  if (!compliance.ok) failedSteps += 1;

  const intelligenceStep = await runStep(workflow, 'intelligence', async () => {
    const result = await runIntelligenceForSite(siteId, {
      now,
      generatedBy: options.requestedBy || 'Orchestrator',
    });
    intelligence = result.intelligence;
    alertResult = result.alerts;
    return {
      detail: `Project risk ${result.intelligence.projectRiskScore ?? 'not scoreable'}/100 (${
        result.intelligence.projectRiskLevel
      }); ${result.intelligence.topRisks.length} top risk(s); ${result.intelligence.patterns.length} pattern(s); ${result.intelligence.recommendations.length} recommendation(s).`,
    };
  });
  if (!intelligenceStep.ok) failedSteps += 1;

  if (intelligence) {
    const alerts = await runStep(workflow, 'alerts', async () => ({
      detail: `${alertResult?.total || 0} alert condition(s): ${alertResult?.created || 0} created, ${alertResult?.updated || 0} updated, ${alertResult?.autoResolved || 0} auto-resolved.`,
    }));
    if (!alerts.ok) failedSteps += 1;

    const mitigation = await runStep(workflow, 'mitigation', async () => {
      const result = await syncMitigationTasks(siteId, intelligence, { now, site });
      return {
        detail: `${result.created} task(s) created, ${result.updated} refreshed; ${
          result.tasks.filter((task) => !['Closed', 'Cancelled'].includes(task.status)).length
        } task(s) open.`,
      };
    });
    if (!mitigation.ok) failedSteps += 1;

    const reports = await runStep(workflow, 'reports', async () => {
      if (options.generateReports === false) {
        return { detail: 'Report generation skipped for this run.' };
      }
      const result = await generateReportsForSite(siteId, {
        now,
        intelligenceId: intelligence._id,
        generatedBy: options.requestedBy || 'Orchestrator',
      });
      reportResult = result;
      return {
        detail: `${result.reports.length} report(s) generated: ${result.reports
          .map((report) => report.reportType)
          .join(', ')}.`,
      };
    });
    if (!reports.ok) failedSteps += 1;

    const publish = await runStep(workflow, 'publish', async () => ({
      detail: 'Intelligence, alerts and reports are available on the executive dashboard.',
    }));
    if (!publish.ok) failedSteps += 1;
  } else {
    await markStep(workflow, 'alerts', {
      status: 'Skipped',
      detail: 'Skipped because the intelligence step failed.',
    });
    await markStep(workflow, 'mitigation', {
      status: 'Skipped',
      detail: 'Skipped because the intelligence step failed.',
    });
    await markStep(workflow, 'reports', {
      status: 'Skipped',
      detail: 'Skipped because the intelligence step failed.',
    });
    await markStep(workflow, 'publish', {
      status: 'Skipped',
      detail: 'Skipped because the intelligence step failed.',
    });
  }

  const finishedAt = new Date();
  workflow.status = !intelligence
    ? 'Failed'
    : failedSteps > 0
      ? 'Partial'
      : 'Completed';
  workflow.finishedAt = finishedAt;
  workflow.durationMs = finishedAt - new Date(workflow.startedAt);
  workflow.intelligenceId = intelligence?._id || null;
  workflow.reportIds = reportResult?.reports?.map((report) => report._id) || [];
  workflow.alertCount = alertResult?.total || 0;
  workflow.summary =
    workflow.status === 'Completed'
      ? `Workflow completed: ${evidenceSummary} Project risk ${
          intelligence.projectRiskScore ?? 'not scoreable'
        }/100 (${intelligence.projectRiskLevel}); ${reportResult?.reports?.length || 0} report(s).`
      : workflow.status === 'Partial'
        ? `Workflow completed with ${failedSteps} failed step(s). Intelligence and available reports were still published.`
        : 'Workflow failed before the intelligence engine could publish a result.';
  workflow.error = workflow.steps
    .filter((step) => step.status === 'Failed')
    .map((step) => `${step.key}: ${step.error}`)
    .join(' | ')
    .slice(0, 4000);
  await workflow.save();

  logger.info('Workflow finished', {
    workflowId: String(workflow._id),
    siteId: String(siteId),
    status: workflow.status,
    durationMs: workflow.durationMs,
    failedSteps,
  });

  return {
    workflow: await hydrateWorkflow(workflow),
    intelligence: intelligence ? intelligence.toObject?.() || intelligence : null,
    reports: reportResult?.reports || [],
    alerts: alertResult,
    duplicated: false,
  };
}

/**
 * Fire-and-forget orchestration for automatic triggers. Errors are logged and
 * never propagated into the upload request that triggered them.
 */
export function scheduleProjectWorkflow(siteId, options = {}) {
  setImmediate(async () => {
    try {
      await runProjectWorkflow(siteId, options);
    } catch (error) {
      logger.error('Scheduled workflow failed', {
        siteId: String(siteId),
        trigger: options.trigger,
        error: error.message,
      });
    }
  });
}

export async function listWorkflows(siteId, options = {}) {
  const query = { siteId };
  if (options.status) query.status = options.status;
  const limit = Math.min(100, Math.max(1, Number(options.limit) || 20));
  const page = Math.max(1, Number(options.page) || 1);
  const [items, total] = await Promise.all([
    WorkflowRun.find(query)
      .sort({ startedAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    WorkflowRun.countDocuments(query),
  ]);
  return { items, total, page, limit, pages: Math.ceil(total / limit) || 1 };
}

export async function getWorkflow(id) {
  const workflow = await WorkflowRun.findById(id);
  if (!workflow) throw ApiError.notFound('Workflow run not found');
  return hydrateWorkflow(workflow);
}

export async function latestWorkflow(siteId) {
  const workflow = await WorkflowRun.findOne({ siteId }).sort({ startedAt: -1 });
  return workflow ? hydrateWorkflow(workflow) : null;
}

export default {
  runProjectWorkflow,
  scheduleProjectWorkflow,
  listWorkflows,
  getWorkflow,
  latestWorkflow,
};
