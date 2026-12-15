import config from '../config/index.js';
import logger from '../utils/logger.js';
import Site from '../models/Site.js';
import { escalateUnacknowledged } from './notifications.js';
import { refreshOverdueInspections } from './inspections.js';
import { refreshOverdueTasks } from './mitigation.js';
import { scheduleProjectWorkflow } from './orchestrator.js';

/**
 * Periodic maintenance outside the request path.
 *
 * Every job here is a workflow task, not an analysis: it changes statuses and
 * dispatches notifications from records that already exist. Analysis still
 * happens on upload, on demand, or through the orchestration workflow.
 */
export async function runScheduledMaintenance(options = {}) {
  const now = options.now ? new Date(options.now) : new Date();
  const results = {};

  try {
    results.escalation = await escalateUnacknowledged({ now });
  } catch (error) {
    results.escalation = { error: error.message };
    logger.warn('Escalation sweep failed', { error: error.message });
  }

  try {
    results.inspections = await refreshOverdueInspections(now);
  } catch (error) {
    results.inspections = { error: error.message };
    logger.warn('Overdue inspection sweep failed', { error: error.message });
  }

  try {
    results.mitigation = await refreshOverdueTasks(now);
  } catch (error) {
    results.mitigation = { error: error.message };
    logger.warn('Overdue mitigation sweep failed', { error: error.message });
  }

  return results;
}

let maintenanceTimer = null;
let orchestrationTimer = null;
let running = false;

async function orchestrateActiveSites() {
  const sites = await Site.find({ status: 'Active' }).select('_id').lean();
  for (const site of sites) {
    // scheduleProjectWorkflow is fire-and-forget and already logs failures.
    scheduleProjectWorkflow(site._id, { trigger: 'schedule', requestedBy: 'Scheduler' });
  }
  return { sites: sites.length };
}

/** Start the background timers. Disabled in tests and when configured off. */
export function startScheduler() {
  if (config.env === 'test') {
    return { started: false, reason: 'test environment' };
  }
  const minutes = Number(config.m4.autoOrchestrateIntervalMin) || 0;
  if (minutes <= 0 && !config.notifications.enabled) {
    return { started: false, reason: 'nothing to schedule' };
  }

  // Maintenance runs every 5 minutes: escalation windows are measured in
  // minutes, so a longer sweep would delay an escalation notice.
  if (config.notifications.enabled || minutes > 0) {
    maintenanceTimer = setInterval(() => {
      if (running) return;
      running = true;
      runScheduledMaintenance()
        .catch((error) => logger.warn('Scheduled maintenance failed', { error: error.message }))
        .finally(() => {
          running = false;
        });
    }, 5 * 60_000);
    maintenanceTimer.unref?.();
  }

  if (minutes > 0 && config.m4.autoOrchestrate) {
    orchestrationTimer = setInterval(() => {
      orchestrateActiveSites().catch((error) =>
        logger.warn('Scheduled orchestration failed', { error: error.message }),
      );
    }, minutes * 60_000);
    orchestrationTimer.unref?.();
  }

  return {
    started: true,
    maintenanceEveryMin: 5,
    orchestrationEveryMin: minutes > 0 ? minutes : null,
  };
}

export function stopScheduler() {
  if (maintenanceTimer) clearInterval(maintenanceTimer);
  if (orchestrationTimer) clearInterval(orchestrationTimer);
  maintenanceTimer = null;
  orchestrationTimer = null;
}

export default { runScheduledMaintenance, startScheduler, stopScheduler };
