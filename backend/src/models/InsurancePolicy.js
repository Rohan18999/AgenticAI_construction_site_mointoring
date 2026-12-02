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
      unique: true,
      index: true,
    },
    insurer: { type: String, default: '', trim: true, maxlength: 160 },
    policyNumber: { type: String, default: '', trim: true, maxlength: 120 },
    /** Real coverage limit supplied by the user; null means "not recorded". */
    coverageLimit: { type: Number, default: null, min: 0 },
    currency: { type: String, default: '', trim: true, maxlength: 8 },
    validFrom: { type: Date, default: null },
    validTo: { type: Date, default: null },
    notes: { type: String, default: '', trim: true, maxlength: 2000 },
    updatedBy: { type: String, default: '', trim: true, maxlength: 120 },
  },
  { timestamps: true, collection: 'insurance_policies' },
);

export const InsurancePolicy = mongoose.model('InsurancePolicy', insurancePolicySchema);
export default InsurancePolicy;
