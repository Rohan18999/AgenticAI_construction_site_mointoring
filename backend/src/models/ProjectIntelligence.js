import mongoose from 'mongoose';

const componentSchema = new mongoose.Schema(
  {
    key: { type: String, required: true },
    label: { type: String, required: true },
    weight: { type: Number, required: true, min: 0, max: 100 },
    score: { type: Number, default: null, min: 0, max: 100 },
    available: { type: Boolean, default: false },
    weighted: { type: Number, default: 0 },
    detail: { type: String, default: '' },
  },
  { _id: false },
);

const agentSchema = new mongoose.Schema(
  {
    key: { type: String, required: true },
    label: { type: String, required: true },
    status: {
      type: String,
      enum: ['Operational', 'Stale', 'Awaiting data', 'Degraded'],
      default: 'Awaiting data',
    },
    lastActivityAt: { type: Date, default: null },
    metric: { type: String, default: '' },
    detail: { type: String, default: '' },
  },
  { _id: false },
);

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

const topRiskSchema = new mongoose.Schema(
  {
    key: { type: String, required: true },
    title: { type: String, required: true },
    category: { type: String, required: true },
    severity: {
      type: String,
      enum: ['Low', 'Medium', 'High', 'Critical'],
      default: 'Medium',
    },
    score: { type: Number, default: 0, min: 0, max: 100 },
    count: { type: Number, default: 1 },
    detail: { type: String, default: '' },
    source: { type: String, default: '' },
    evidence: { type: [evidenceSchema], default: [] },
  },
  { _id: false },
);

const patternSchema = new mongoose.Schema(
  {
    key: { type: String, required: true },
    title: { type: String, required: true },
    category: { type: String, required: true },
    occurrences: { type: Number, default: 0 },
    trend: {
      type: String,
      enum: ['increasing', 'decreasing', 'stable', 'insufficient_data'],
      default: 'insufficient_data',
    },
    severity: {
      type: String,
      enum: ['Low', 'Medium', 'High', 'Critical'],
      default: 'Medium',
    },
    detail: { type: String, default: '' },
    firstSeenAt: { type: Date, default: null },
    lastSeenAt: { type: Date, default: null },
    recentCount: { type: Number, default: 0 },
    previousCount: { type: Number, default: 0 },
    evidence: { type: [evidenceSchema], default: [] },
  },
  { _id: false },
);

const recommendationSchema = new mongoose.Schema(
  {
    key: { type: String, default: '', maxlength: 120 },
    priority: { type: String, enum: ['P1', 'P2', 'P3'], default: 'P3' },
    title: { type: String, required: true },
    action: { type: String, required: true },
    rationale: { type: String, default: '' },
    source: { type: String, default: '' },
    dueInDays: { type: Number, default: null },
    relatedRisks: { type: [String], default: [] },
  },
  { _id: false },
);

const forecastSchema = new mongoose.Schema(
  {
    horizonDays: { type: Number, default: 7 },
    incidentLikelihood: {
      type: String,
      enum: ['Low', 'Medium', 'High'],
      default: 'Low',
    },
    confidence: {
      type: String,
      enum: ['Low', 'Medium', 'High'],
      default: 'Low',
    },
    score: { type: Number, default: 0, min: 0, max: 100 },
    rationale: { type: String, default: '' },
    drivers: { type: [String], default: [] },
    disclaimer: { type: String, default: '' },
  },
  { _id: false },
);

const countsSchema = new mongoose.Schema(
  {
    hazards: {
      total: { type: Number, default: 0 },
      open: { type: Number, default: 0 },
      criticalHigh: { type: Number, default: 0 },
      byLevel: { type: mongoose.Schema.Types.Mixed, default: {} },
    },
    safety: {
      observations: { type: Number, default: 0 },
      compliant: { type: Number, default: 0 },
      nonCompliant: { type: Number, default: 0 },
      violations: { type: Number, default: 0 },
      repeatViolations: { type: Number, default: 0 },
      unverified: { type: Number, default: 0 },
      openAlerts: { type: Number, default: 0 },
      complianceRate: { type: Number, default: null },
    },
    compliance: {
      score: { type: Number, default: null },
      auditReadiness: { type: Number, default: 0 },
      openViolations: { type: Number, default: 0 },
      nonCompliant: { type: Number, default: 0 },
      pending: { type: Number, default: 0 },
    },
    insurance: {
      score: { type: Number, default: null },
      level: { type: String, default: null },
      claimRisk: { type: String, default: null },
      policyStatus: { type: String, default: '' },
    },
    incidents: {
      total: { type: Number, default: 0 },
      open: { type: Number, default: 0 },
      recent: { type: Number, default: 0 },
      highestSeverity: { type: String, default: 'Low' },
    },
    media: {
      analyzed: { type: Number, default: 0 },
      lastAnalyzedAt: { type: Date, default: null },
    },
  },
  { _id: false },
);

/**
 * One Construction Risk Intelligence Engine run for a site.
 *
 * The run is a snapshot. Reports and executive alerts reference it so the
 * dashboard can explain exactly which evidence produced a score.
 */
const projectIntelligenceSchema = new mongoose.Schema(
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
    engineVersion: { type: String, required: true, maxlength: 80 },
    projectRiskScore: { type: Number, default: null, min: 0, max: 100 },
    projectRiskLevel: {
      type: String,
      enum: ['Low', 'Medium', 'High', 'Critical', 'Unknown'],
      default: 'Unknown',
      index: true,
    },
    provisional: { type: Boolean, default: false },
    dataCompleteness: { type: Number, default: 0, min: 0, max: 100 },
    weights: { type: mongoose.Schema.Types.Mixed, default: {} },
    components: { type: [componentSchema], default: [] },
    agents: { type: [agentSchema], default: [] },
    counts: { type: countsSchema, default: () => ({}) },
    topRisks: { type: [topRiskSchema], default: [] },
    patterns: { type: [patternSchema], default: [] },
    forecast: { type: forecastSchema, default: () => ({}) },
    recommendations: { type: [recommendationSchema], default: [] },
    dataGaps: { type: [String], default: [] },
    methodology: { type: mongoose.Schema.Types.Mixed, default: {} },
    evidenceWindowDays: { type: Number, default: 30 },
    sourceAssessmentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ComplianceAssessment',
      default: null,
    },
    sourceInsuranceCaseId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'InsuranceCase',
      default: null,
    },
    generatedBy: { type: String, default: '', maxlength: 120 },
    generatedAt: { type: Date, default: Date.now, index: true },
  },
  { timestamps: true, collection: 'project_intelligence' },
);

projectIntelligenceSchema.index({ siteId: 1, generatedAt: -1 });
projectIntelligenceSchema.index({ siteId: 1, projectRiskLevel: 1 });

export const ProjectIntelligence = mongoose.model(
  'ProjectIntelligence',
  projectIntelligenceSchema,
);
export default ProjectIntelligence;
