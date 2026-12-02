import mongoose from 'mongoose';

const evidenceSchema = new mongoose.Schema(
  {
    /** hazard | safety_alert | safety_assessment | incident | policy | monitoring */
    type: { type: String, required: true },
    refId: { type: String, default: '' },
    label: { type: String, default: '' },
    detail: { type: String, default: '' },
    occurredAt: { type: Date, default: null },
    /** Frontend route that lets a reviewer inspect the source record. */
    path: { type: String, default: '' },
  },
  { _id: false },
);

/**
 * A single requirement finding produced by the Compliance Agent.
 *
 * `status` is the compliance result; `violationStatus` tracks the human
 * corrective-action workflow independently so a resolved violation is not
 * forgotten when the site is re-assessed.
 */
const complianceCheckSchema = new mongoose.Schema(
  {
    assessmentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ComplianceAssessment',
      required: true,
      index: true,
    },
    siteId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Site',
      required: true,
      index: true,
    },
    requirementKey: { type: String, required: true, maxlength: 80 },
    requirementName: { type: String, required: true, maxlength: 200 },
    category: {
      type: String,
      enum: ['safety', 'building', 'environmental', 'insurance'],
      required: true,
      index: true,
    },
    regulation: { type: String, default: '', maxlength: 240 },
    requirement: { type: String, default: '', maxlength: 1000 },
    evidenceNeeded: { type: String, default: '', maxlength: 1000 },
    status: {
      type: String,
      enum: ['Compliant', 'Non-compliant', 'Pending', 'Not applicable'],
      required: true,
      index: true,
    },
    /** record | monitoring | none — how the result was reached. */
    evidenceBasis: {
      type: String,
      enum: ['record', 'monitoring', 'none'],
      default: 'none',
    },
    weight: { type: Number, default: 1, min: 1, max: 5 },
    evidence: { type: [evidenceSchema], default: [] },
    /** Short, human-readable explanation of the result. */
    finding: { type: String, default: '', maxlength: 2000 },
    violation: { type: String, default: '', maxlength: 2000 },
    recommendation: { type: String, default: '', maxlength: 2000 },
    violationStatus: {
      type: String,
      enum: ['Open', 'Resolved', 'None'],
      default: 'None',
      index: true,
    },
    /** Stable signature so a resolution survives re-assessment. */
    violationFingerprint: { type: String, default: '' },
    resolvedAt: { type: Date, default: null },
    resolvedBy: { type: String, default: '' },
    resolutionNote: { type: String, default: '', maxlength: 1000 },
    assessedAt: { type: Date, default: Date.now, index: true },
  },
  { timestamps: true, collection: 'compliance_checks' },
);

complianceCheckSchema.index({ assessmentId: 1, requirementKey: 1 }, { unique: true });
complianceCheckSchema.index({ siteId: 1, status: 1, violationStatus: 1 });

export const ComplianceCheck = mongoose.model('ComplianceCheck', complianceCheckSchema);
export default ComplianceCheck;
