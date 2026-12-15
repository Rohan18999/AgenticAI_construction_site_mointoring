import mongoose from 'mongoose';

const boundingBoxSchema = new mongoose.Schema(
  {
    x1: Number,
    y1: Number,
    x2: Number,
    y2: Number,
  },
  { _id: false },
);

const rationaleSchema = new mongoose.Schema(
  {
    rule: { type: String, default: '' },
    ruleVersion: { type: String, default: '' },
    baseSeverity: { type: Number, default: 0 },
    baseLikelihood: { type: Number, default: 0 },
    confidenceModifier: { type: Number, default: 0 },
    note: { type: String, default: '' },
    relatedDetection: { type: mongoose.Schema.Types.Mixed, default: null },
  },
  { _id: false },
);

const hazardSchema = new mongoose.Schema(
  {
    siteId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Site',
      required: true,
      index: true,
    },
    imageId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'MonitoringImage',
      required: true,
      index: true,
    },
    /** Site area the evidence belongs to (copied from the monitoring media). */
    zone: { type: String, trim: true, maxlength: 120, default: 'Site-wide', index: true },
    hazardType: { type: String, required: true },
    category: { type: String, required: true, index: true },
    description: { type: String, default: '' },
    recommendation: { type: String, default: '' },
    className: { type: String, default: '' },
    classId: { type: Number, default: null },
    detectionConfidence: { type: Number, min: 0, max: 1, required: true },
    boundingBox: { type: boundingBoxSchema, default: () => ({}) },
    severity: { type: Number, min: 1, max: 5, required: true },
    likelihood: { type: Number, min: 1, max: 5, required: true },
    riskScore: { type: Number, min: 1, max: 25, required: true, index: true },
    riskLevel: {
      type: String,
      enum: ['Low', 'Medium', 'High', 'Critical'],
      required: true,
      index: true,
    },
    rationale: { type: rationaleSchema, default: () => ({}) },
    /** Video evidence timing (absent for still images). */
    firstSeenSec: { type: Number, default: null },
    lastSeenSec: { type: Number, default: null },
    framesSeen: { type: Number, default: null },
    sampleFrames: { type: Number, default: null },
    modelVersion: { type: String, default: '' },
    status: {
      type: String,
      enum: ['Open', 'Acknowledged', 'In Progress', 'Resolved', 'Dismissed'],
      default: 'Open',
      index: true,
    },
    detectedAt: { type: Date, default: Date.now, index: true },
    reviewedAt: { type: Date, default: null },
    reviewedBy: { type: String, default: '' },
  },
  { timestamps: true },
);

hazardSchema.index({ siteId: 1, status: 1 });
hazardSchema.index({ riskLevel: 1, detectedAt: -1 });

export const Hazard = mongoose.model('Hazard', hazardSchema);
export default Hazard;
