import mongoose from 'mongoose';

/**
 * One compliance assessment run for a site.
 *
 * The run is the history record; individual findings live in
 * `compliance_checks` and are linked back through `assessmentId`.
 */
const complianceAssessmentSchema = new mongoose.Schema(
  {
    siteId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Site',
      required: true,
      index: true,
    },
    status: {
      type: String,
      enum: ['Completed', 'Failed'],
      default: 'Completed',
      index: true,
    },
    rulesVersion: { type: String, required: true, maxlength: 80 },
    /** Verified-requirement score (0–100); null when nothing could be verified. */
    complianceScore: { type: Number, default: null, min: 0, max: 100 },
    /** Share of applicable requirements backed by sufficient evidence. */
    auditReadiness: { type: Number, default: 0, min: 0, max: 100 },
    openViolations: { type: Number, default: 0, min: 0 },
    counts: {
      total: { type: Number, default: 0 },
      applicable: { type: Number, default: 0 },
      compliant: { type: Number, default: 0 },
      nonCompliant: { type: Number, default: 0 },
      pending: { type: Number, default: 0 },
      notApplicable: { type: Number, default: 0 },
    },
    weights: {
      applicable: { type: Number, default: 0 },
      verified: { type: Number, default: 0 },
      compliant: { type: Number, default: 0 },
      nonCompliant: { type: Number, default: 0 },
      pending: { type: Number, default: 0 },
    },
    evidenceWindowDays: { type: Number, default: 180 },
    dataGaps: { type: [String], default: [] },
    assessedBy: { type: String, default: '', trim: true, maxlength: 120 },
    assessedAt: { type: Date, default: Date.now, index: true },
    insuranceCaseId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'InsuranceCase',
      default: null,
    },
  },
  { timestamps: true, collection: 'compliance_assessments' },
);

complianceAssessmentSchema.index({ siteId: 1, assessedAt: -1 });

export const ComplianceAssessment = mongoose.model(
  'ComplianceAssessment',
  complianceAssessmentSchema,
);
export default ComplianceAssessment;
