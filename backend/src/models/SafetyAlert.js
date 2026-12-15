import mongoose from 'mongoose';

const safetyAlertSchema = new mongoose.Schema(
  {
    siteId: { type: mongoose.Schema.Types.ObjectId, ref: 'Site', required: true, index: true },
    imageId: { type: mongoose.Schema.Types.ObjectId, ref: 'MonitoringImage', required: true, index: true },
    assessmentId: { type: mongoose.Schema.Types.ObjectId, ref: 'SafetyAssessment', required: true, index: true },
    workerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Worker', default: null, index: true },
    workerCode: { type: String, trim: true, maxlength: 60, default: '' },
    violationType: { type: String, required: true, index: true },
    ppeType: { type: String, required: true, index: true },
    severity: {
      type: String,
      enum: ['Low', 'Medium', 'High', 'Critical'],
      required: true,
      index: true,
    },
    title: { type: String, required: true },
    message: { type: String, required: true },
    /** Agent-provided corrective action shown with the alert. */
    recommendation: { type: String, default: '', maxlength: 600 },
    zone: { type: String, trim: true, maxlength: 120, default: 'Site-wide', index: true },
    status: {
      type: String,
      enum: ['Open', 'Acknowledged', 'Resolved'],
      default: 'Open',
      index: true,
    },
    /** One alert per observation/violation, so distinct workers are not collapsed. */
    dedupeKey: { type: String, required: true, unique: true },
    /** Number of times this same observation/violation has been seen. */
    occurrences: { type: Number, default: 1, min: 1 },
    firstSeenAt: { type: Date, default: Date.now },
    lastSeenAt: { type: Date, default: Date.now, index: true },
    acknowledgedAt: { type: Date, default: null },
    acknowledgedBy: { type: String, default: '' },
    resolvedAt: { type: Date, default: null },
    resolvedBy: { type: String, default: '' },
    /** Module 8 escalation bookkeeping. */
    escalationLevel: { type: Number, default: 0, min: 0, max: 5 },
    escalatedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

safetyAlertSchema.index({ siteId: 1, status: 1, createdAt: -1 });
safetyAlertSchema.index({ siteId: 1, violationType: 1, status: 1 });
safetyAlertSchema.index({ workerId: 1, createdAt: -1 });

export const SafetyAlert = mongoose.model('SafetyAlert', safetyAlertSchema);
export default SafetyAlert;
