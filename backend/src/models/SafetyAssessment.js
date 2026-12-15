import mongoose from 'mongoose';

const violationSchema = new mongoose.Schema(
  {
    ppeType: { type: String, required: true },
    type: { type: String, required: true },
    severity: { type: String, enum: ['Low', 'Medium', 'High', 'Critical'], required: true },
    /** Severity before repeat-offence escalation, kept for explainability. */
    baseSeverity: {
      type: String,
      enum: ['Low', 'Medium', 'High', 'Critical'],
      default: null,
    },
    confidence: { type: Number, min: 0, max: 1, required: true },
    /** How many times this worker has had this violation (1 on first sighting). */
    repeatCount: { type: Number, default: 1, min: 1 },
    description: { type: String, default: '' },
  },
  { _id: false },
);

const safetyAssessmentSchema = new mongoose.Schema(
  {
    siteId: { type: mongoose.Schema.Types.ObjectId, ref: 'Site', required: true, index: true },
    imageId: { type: mongoose.Schema.Types.ObjectId, ref: 'MonitoringImage', required: true, index: true },
    workerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Worker', default: null, index: true },
    zone: { type: String, trim: true, maxlength: 120, default: 'Site-wide', index: true },
    observationIndex: { type: Number, required: true, min: 0 },
    workerCode: { type: String, trim: true, maxlength: 60, default: '' },
    boundingBox: {
      x1: Number,
      y1: Number,
      x2: Number,
      y2: Number,
    },
    /** True when no explicit missing-PPE violation was observed and at least one required item was verified. */
    compliant: { type: Boolean, required: true, index: true },
    /** True when no required item was left unverified. */
    verified: { type: Boolean, default: false, index: true },
    rulesVersion: { type: String, default: '', maxlength: 80 },
    requiredPpe: { type: [String], default: [] },
    compliantItems: { type: [String], default: [] },
    /** Items backed by an explicit `no_*` detection. */
    missingItems: { type: [String], default: [] },
    /** Items that were neither confirmed nor contradicted in the image. */
    unknownItems: { type: [String], default: [] },
    violations: { type: [violationSchema], default: [] },
    /**
     * Unsafe worker behaviour derived from the same evidence. A flag is either
     * a confirmed violation or an explicitly unverified item; nothing is
     * inferred beyond what the detections support.
     */
    behaviorFlags: {
      type: [
        new mongoose.Schema(
          {
            key: { type: String, required: true },
            label: { type: String, required: true },
            severity: {
              type: String,
              enum: ['Low', 'Medium', 'High', 'Critical'],
              default: 'Medium',
            },
            detail: { type: String, default: '' },
          },
          { _id: false },
        ),
      ],
      default: [],
    },
    /** Safety Agent recommendation for this observation. */
    recommendation: { type: String, default: '', maxlength: 600 },
    severity: {
      type: String,
      enum: ['Low', 'Medium', 'High', 'Critical'],
      required: true,
      index: true,
    },
    repeatCount: { type: Number, default: 1, min: 1 },
  },
  { timestamps: true },
);

safetyAssessmentSchema.index({ siteId: 1, createdAt: -1 });
safetyAssessmentSchema.index({ workerId: 1, createdAt: -1 });
// Re-processing an image must never create duplicate observations.
safetyAssessmentSchema.index({ imageId: 1, observationIndex: 1 }, { unique: true });

export const SafetyAssessment = mongoose.model('SafetyAssessment', safetyAssessmentSchema);
export default SafetyAssessment;
