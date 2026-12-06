import mongoose from 'mongoose';

const factorSchema = new mongoose.Schema(
  {
    key: { type: String, required: true },
    label: { type: String, required: true },
    weight: { type: Number, required: true, min: 0, max: 100 },
    /** Factor score 0–100, where 100 is maximum exposure. */
    score: { type: Number, required: true, min: 0, max: 100 },
    weighted: { type: Number, required: true, min: 0, max: 100 },
    detail: { type: String, default: '' },
  },
  { _id: false },
);

const evidenceSchema = new mongoose.Schema(
  {
    type: { type: String, required: true },
    refId: { type: String, default: '' },
    label: { type: String, default: '' },
    detail: { type: String, default: '' },
    occurredAt: { type: Date, default: null },
    path: { type: String, default: '' },
  },
  { _id: false },
);

const insuranceCaseSchema = new mongoose.Schema(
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
    /** The policy record the Insurance Agent used for this run. */
    policyId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'InsurancePolicy',
      default: null,
      index: true,
    },
    status: {
      type: String,
      enum: ['Completed'],
      default: 'Completed',
      index: true,
    },
    /** 0–100 exposure score (higher means more exposure, never a premium). */
    riskScore: { type: Number, required: true, min: 0, max: 100 },
    riskLevel: {
      type: String,
      enum: ['Low', 'Medium', 'High'],
      required: true,
      index: true,
    },
    claimRisk: {
      type: String,
      enum: ['Low', 'Medium', 'High'],
      required: true,
    },
    claimRiskBasis: { type: String, default: '' },
    /** Highest incident/hazard severity informing the assessment. */
    severity: {
      type: String,
      enum: ['Low', 'Medium', 'High', 'Critical'],
      required: true,
    },
    factors: { type: [factorSchema], default: [] },
    exposureSummary: { type: String, default: '' },
    incidentSummary: {
      count: { type: Number, default: 0 },
      openCount: { type: Number, default: 0 },
      recentCount: { type: Number, default: 0 },
      highestSeverity: { type: String, default: 'Low' },
      bySeverity: {
        Low: { type: Number, default: 0 },
        Medium: { type: Number, default: 0 },
        High: { type: Number, default: 0 },
        Critical: { type: Number, default: 0 },
      },
    },
    complianceSummary: {
      score: { type: Number, default: null },
      auditReadiness: { type: Number, default: 0 },
      openViolations: { type: Number, default: 0 },
      nonCompliant: { type: Number, default: 0 },
      pending: { type: Number, default: 0 },
    },
    /** Only values actually recorded by a user; nothing is estimated. */
    coverage: {
      status: { type: String, default: 'Not on file' },
      policyId: { type: String, default: '' },
      insurer: { type: String, default: '' },
      policyNumber: { type: String, default: '' },
      coverageLimit: { type: Number, default: null },
      currency: { type: String, default: '' },
      validTo: { type: Date, default: null },
      /** Snapshot of every confirmed policy evaluated in this run. */
      policies: { type: [mongoose.Schema.Types.Mixed], default: [] },
      counts: {
        total: { type: Number, default: 0 },
        active: { type: Number, default: 0 },
        upcoming: { type: Number, default: 0 },
        expired: { type: Number, default: 0 },
        incomplete: { type: Number, default: 0 },
        unreviewed: { type: Number, default: 0 },
      },
    },
    recommendations: { type: [String], default: [] },
    documentation: { type: [evidenceSchema], default: [] },
    dataGaps: { type: [String], default: [] },
    methodology: { type: String, default: '' },
    assessedAt: { type: Date, default: Date.now, index: true },
  },
  { timestamps: true, collection: 'insurance_cases' },
);

insuranceCaseSchema.index({ siteId: 1, assessedAt: -1 });

export const InsuranceCase = mongoose.model('InsuranceCase', insuranceCaseSchema);
export default InsuranceCase;
