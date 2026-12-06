import mongoose from 'mongoose';

/**
 * Policy metadata entered by a user.
 *
 * The platform never invents cover, limits or premiums. `coverageLimit` is
 * optional and is only stored when a person supplies the real figure from the
 * policy document.
 */
const insurancePolicySchema = new mongoose.Schema(
  {
    siteId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Site',
      required: true,
    },
    insurer: { type: String, default: '', trim: true, maxlength: 160 },
    policyName: { type: String, default: '', trim: true, maxlength: 160 },
    policyNumber: { type: String, default: '', trim: true, maxlength: 120 },
    policyType: { type: String, default: '', trim: true, maxlength: 120 },
    /** Real coverage limit supplied by the user; null means "not recorded". */
    coverageLimit: { type: Number, default: null, min: 0 },
    currency: { type: String, default: '', trim: true, maxlength: 8 },
    validFrom: { type: Date, default: null },
    validTo: { type: Date, default: null },
    insuredParty: { type: String, default: '', trim: true, maxlength: 200 },
    projectDetails: { type: String, default: '', trim: true, maxlength: 500 },
    coverageConditions: { type: String, default: '', trim: true, maxlength: 4000 },
    exclusions: { type: String, default: '', trim: true, maxlength: 4000 },
    otherInfo: { type: String, default: '', trim: true, maxlength: 4000 },
    notes: { type: String, default: '', trim: true, maxlength: 2000 },
    /** Confirmed records are the only ones the Insurance Agent may use. */
    verificationStatus: {
      type: String,
      enum: ['Confirmed', 'Requires Review'],
      default: 'Confirmed',
      index: true,
    },
    sourceDocumentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'InsuranceDocument',
      default: null,
      index: true,
    },
    sourcePages: { type: [Number], default: [] },
    extractionMethod: { type: String, default: '' },
    updatedBy: { type: String, default: '', trim: true, maxlength: 120 },
  },
  { timestamps: true, collection: 'insurance_policies' },
);

/**
 * A site can hold several policies (for example, a lapsed contractor policy and
 * its renewal). The compound index keeps the per-site list and the expiry-based
 * ordering cheap without enforcing uniqueness.
 */
insurancePolicySchema.index({ siteId: 1, validTo: -1, updatedAt: -1 });

export const InsurancePolicy = mongoose.model('InsurancePolicy', insurancePolicySchema);
export default InsurancePolicy;
