import mongoose from 'mongoose';

const workflowStepSchema = new mongoose.Schema(
  {
    key: { type: String, required: true },
    label: { type: String, required: true },
    status: {
      type: String,
      enum: ['Pending', 'Running', 'Completed', 'Skipped', 'Failed'],
      default: 'Pending',
    },
    detail: { type: String, default: '' },
    error: { type: String, default: '' },
    startedAt: { type: Date, default: null },
    finishedAt: { type: Date, default: null },
    durationMs: { type: Number, default: 0 },
  },
  { _id: false },
);

/**
 * One orchestration run. The orchestrator is a workflow service, not a sixth
 * AI agent: it coordinates the existing M1–M3 agents, the Intelligence Engine,
 * the Reporting Agent and alert publication.
 */
const workflowRunSchema = new mongoose.Schema(
  {
    siteId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Site',
      required: true,
      index: true,
    },
    trigger: {
      type: String,
      enum: ['manual', 'monitoring', 'compliance', 'schedule'],
      default: 'manual',
      index: true,
    },
    status: {
      type: String,
      enum: ['Running', 'Completed', 'Partial', 'Failed'],
      default: 'Running',
      index: true,
    },
    idempotencyKey: { type: String, required: true, unique: true },
    requestedBy: { type: String, default: '', maxlength: 120 },
    orchestrationVersion: { type: String, required: true, maxlength: 80 },
    steps: { type: [workflowStepSchema], default: [] },
    intelligenceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ProjectIntelligence',
      default: null,
      index: true,
    },
    reportIds: {
      type: [{ type: mongoose.Schema.Types.ObjectId, ref: 'ProjectReport' }],
      default: [],
    },
    alertCount: { type: Number, default: 0 },
    summary: { type: String, default: '', maxlength: 2000 },
    error: { type: String, default: '', maxlength: 4000 },
    startedAt: { type: Date, default: Date.now, index: true },
    finishedAt: { type: Date, default: null },
    durationMs: { type: Number, default: 0 },
  },
  { timestamps: true, collection: 'workflow_runs' },
);

workflowRunSchema.index({ siteId: 1, startedAt: -1 });
workflowRunSchema.index({ siteId: 1, status: 1 });

export const WorkflowRun = mongoose.model('WorkflowRun', workflowRunSchema);
export default WorkflowRun;
