import mongoose from 'mongoose';

export const MITIGATION_STATUSES = [
  'Open',
  'In Progress',
  'Blocked',
  'Closed',
  'Cancelled',
];

const activitySchema = new mongoose.Schema(
  {
    at: { type: Date, default: Date.now },
    by: { type: String, default: '' },
    action: { type: String, default: '' },
    note: { type: String, default: '', maxlength: 2000 },
  },
  { _id: false },
);

/**
 * A risk mitigation workflow item.
 *
 * The Intelligence Engine already produces ranked recommendations; this record
 * is the workflow around one of them: who owns it, when it is due, what state
 * it is in and what evidence closed it. Recommendations stay immutable
 * snapshots of a run; tasks are the mutable, auditable action.
 */
const mitigationTaskSchema = new mongoose.Schema(
  {
    siteId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Site',
      required: true,
      index: true,
    },
    intelligenceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ProjectIntelligence',
      default: null,
      index: true,
    },
    /** Stable recommendation key, so a re-run refreshes instead of duplicating. */
    key: { type: String, required: true, maxlength: 120 },
    priority: { type: String, enum: ['P1', 'P2', 'P3'], default: 'P3', index: true },
    title: { type: String, required: true, maxlength: 240 },
    action: { type: String, default: '', maxlength: 2000 },
    rationale: { type: String, default: '', maxlength: 2000 },
    source: { type: String, default: '', maxlength: 120 },
    relatedRisks: { type: [String], default: [] },
    owner: { type: String, default: '', maxlength: 120 },
    ownerEmail: { type: String, default: '', maxlength: 200 },
    dueAt: { type: Date, default: null, index: true },
    status: {
      type: String,
      enum: MITIGATION_STATUSES,
      default: 'Open',
      index: true,
    },
    closureNote: { type: String, default: '', maxlength: 2000 },
    closedBy: { type: String, default: '' },
    closedAt: { type: Date, default: null },
    /** True once the task was notified, so a re-run does not resend it. */
    notifiedAt: { type: Date, default: null },
    /** Set when an open task passes its due date. */
    overdueAt: { type: Date, default: null },
    activity: { type: [activitySchema], default: [] },
  },
  { timestamps: true, collection: 'mitigation_tasks' },
);

// One task per recommendation key per site. The key, not the title, is stable,
// so changing a count in the recommendation text never spawns a second task.
mitigationTaskSchema.index({ siteId: 1, key: 1 }, { unique: true });
mitigationTaskSchema.index({ siteId: 1, status: 1, dueAt: 1 });

export const MitigationTask = mongoose.model('MitigationTask', mitigationTaskSchema);
export default MitigationTask;
