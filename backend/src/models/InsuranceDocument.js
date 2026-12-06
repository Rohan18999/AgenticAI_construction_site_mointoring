import mongoose from 'mongoose';

const extractedPolicySchema = new mongoose.Schema(
  {
    insurer: { type: String, default: '' },
    policyName: { type: String, default: '' },
    policyNumber: { type: String, default: '' },
    policyType: { type: String, default: '' },
    coverageLimit: { type: Number, default: null },
    currency: { type: String, default: '' },
    validFrom: { type: String, default: '' },
    validTo: { type: String, default: '' },
    insuredParty: { type: String, default: '' },
    projectDetails: { type: String, default: '' },
    coverageConditions: { type: String, default: '' },
    exclusions: { type: String, default: '' },
    otherInfo: { type: String, default: '' },
    sourcePages: { type: [Number], default: [] },
    sourceText: { type: String, default: '' },
    fieldEvidence: { type: [mongoose.Schema.Types.Mixed], default: [] },
    missingFields: { type: [String], default: [] },
    extractionNotes: { type: [String], default: [] },
  },
  { _id: false },
);

/**
 * An uploaded insurance PDF and its unreviewed extraction result.
 *
 * A document only becomes usable evidence after a reviewer confirms one or
 * more extracted policies; nothing here is consumed by the Insurance Agent
 * until then.
 */
const insuranceDocumentSchema = new mongoose.Schema(
  {
    siteId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Site',
      required: true,
      index: true,
    },
    originalName: { type: String, default: '', trim: true, maxlength: 255 },
    storedPath: { type: String, required: true },
    mimeType: { type: String, default: 'application/pdf' },
    sizeBytes: { type: Number, required: true, min: 0 },
    sha256: { type: String, required: true, index: true },
    status: {
      type: String,
      enum: ['Processing', 'Requires Review', 'Confirmed', 'Discarded', 'Failed'],
      default: 'Processing',
      index: true,
    },
    pageCount: { type: Number, default: 0 },
    usedOcr: { type: Boolean, default: false },
    extractionMethod: { type: String, default: '' },
    policies: { type: [extractedPolicySchema], default: [] },
    confirmedPolicyIds: {
      type: [mongoose.Schema.Types.ObjectId],
      ref: 'InsurancePolicy',
      default: [],
    },
    error: { type: String, default: '' },
    uploadedBy: { type: String, default: '', trim: true, maxlength: 120 },
    reviewedBy: { type: String, default: '', trim: true, maxlength: 120 },
    reviewedAt: { type: Date, default: null },
  },
  { timestamps: true, collection: 'insurance_documents' },
);

// The same PDF should not be stored twice for the same site.
insuranceDocumentSchema.index({ siteId: 1, sha256: 1 }, { unique: true });
insuranceDocumentSchema.index({ siteId: 1, createdAt: -1 });

export const InsuranceDocument = mongoose.model(
  'InsuranceDocument',
  insuranceDocumentSchema,
);
export default InsuranceDocument;
