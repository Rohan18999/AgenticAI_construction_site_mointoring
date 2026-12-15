import mongoose from 'mongoose';

const evidenceSchema = new mongoose.Schema(
  {
    type: { type: String, default: '' },
    refId: { type: String, default: '' },
    label: { type: String, default: '' },
    detail: { type: String, default: '' },
    occurredAt: { type: Date, default: null },
    path: { type: String, default: '' },
  },
  { _id: false },
);

/**
 * A project-level alert produced by the Intelligence Engine.
 *
 * It is deliberately separate from M2 `SafetyAlert` (a PPE observation alert).
 * Executive alerts represent consolidated conditions: project risk, recurring
 * patterns, forecast warnings, compliance exposure and coverage gaps.
 */
const executiveAlertSchema = new mongoose.Schema(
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
      required: true,
      index: true,
    },
    dedupeKey: { type: String, required: true, unique: true },
    source: {
      type: String,
      enum: ['intelligence', 'safety', 'compliance', 'insurance', 'hazard'],
      default: 'intelligence',
      index: true,
    },
    category: { type: String, default: 'project', index: true },
    severity: {
      type: String,
      enum: ['Low', 'Medium', 'High', 'Critical'],
      required: true,
      index: true,
    },
    priority: { type: String, enum: ['P1', 'P2', 'P3'], default: 'P3' },
    title: { type: String, required: true, maxlength: 240 },
    message: { type: String, required: true, maxlength: 2000 },
    recommendation: { type: String, default: '', maxlength: 2000 },
    status: {
      type: String,
      enum: ['Open', 'Acknowledged', 'Resolved'],
      default: 'Open',
      index: true,
    },
    occurrences: { type: Number, default: 1, min: 1 },
    firstSeenAt: { type: Date, default: Date.now },
    lastSeenAt: { type: Date, default: Date.now, index: true },
    acknowledgedAt: { type: Date, default: null },
    acknowledgedBy: { type: String, default: '' },
    resolvedAt: { type: Date, default: null },
    resolvedBy: { type: String, default: '' },
    /** System-generated alerts are auto-resolved when the condition clears. */
    autoResolve: { type: Boolean, default: true },
    evidence: { type: [evidenceSchema], default: [] },
    /** Module 8 escalation bookkeeping. */
    escalationLevel: { type: Number, default: 0, min: 0, max: 5 },
    escalatedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'executive_alerts' },
);

executiveAlertSchema.index({ siteId: 1, status: 1, severity: 1 });
executiveAlertSchema.index({ siteId: 1, category: 1, status: 1 });

export const ExecutiveAlert = mongoose.model('ExecutiveAlert', executiveAlertSchema);
export default ExecutiveAlert;
