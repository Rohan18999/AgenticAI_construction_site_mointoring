import mongoose from 'mongoose';
import { PPE_ITEMS, DEFAULT_REQUIRED_PPE } from '../config/safetyRules.js';

const siteSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Site name is required'],
      trim: true,
      maxlength: 120,
    },
    location: {
      type: String,
      trim: true,
      maxlength: 240,
      default: '',
    },
    description: {
      type: String,
      trim: true,
      maxlength: 1000,
      default: '',
    },
    status: {
      type: String,
      enum: ['Active', 'Inactive', 'Archived'],
      default: 'Active',
    },
    /** PPE items enforced for this site's Safety Agent evaluations. */
    requiredPpe: {
      type: [{ type: String, enum: PPE_ITEMS }],
      default: () => [...DEFAULT_REQUIRED_PPE],
    },
  },
  { timestamps: true },
);

siteSchema.index({ name: 1 });

export const Site = mongoose.model('Site', siteSchema);
export default Site;
