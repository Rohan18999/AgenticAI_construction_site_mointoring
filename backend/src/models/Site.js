import mongoose from 'mongoose';
import { PPE_ITEMS, DEFAULT_REQUIRED_PPE } from '../config/safetyRules.js';
import {
  NOTIFICATION_CHANNELS,
  CONTACT_ROLES,
  DEFAULT_CONTACT_SEVERITY,
} from '../config/notificationRules.js';

export const ZONE_KINDS = [
  'General',
  'Excavation',
  'Work at height',
  'Electrical',
  'Storage',
  'Access',
  'Machinery',
];

export const DEFAULT_ZONE = 'Site-wide';

const zoneSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    kind: { type: String, enum: ZONE_KINDS, default: 'General' },
    note: { type: String, trim: true, maxlength: 300, default: '' },
  },
  { _id: false },
);

const contactSchema = new mongoose.Schema(
  {
    name: { type: String, trim: true, maxlength: 120, default: '' },
    role: { type: String, enum: CONTACT_ROLES, default: 'Supervisor' },
    email: { type: String, trim: true, maxlength: 200, default: '' },
    phone: { type: String, trim: true, maxlength: 40, default: '' },
    channels: {
      type: [{ type: String, enum: NOTIFICATION_CHANNELS }],
      default: () => ['email'],
    },
    /** Lowest severity this person wants to be contacted about. */
    minSeverity: {
      type: String,
      enum: ['Low', 'Medium', 'High', 'Critical'],
      default: DEFAULT_CONTACT_SEVERITY,
    },
  },
  { _id: false },
);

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
    /** Spec column PROJECTS.start_date. */
    startDate: {
      type: Date,
      default: null,
    },
    /** Site areas used by the risk map and zone analytics. */
    zones: { type: [zoneSchema], default: () => [] },
    /** People who receive Module 8 notifications for this site. */
    notificationContacts: { type: [contactSchema], default: () => [] },
    /** Minutes before an unacknowledged alert is escalated. 0 uses the default. */
    escalationMinutes: { type: Number, default: null, min: 0, max: 10080 },
    /** PPE items enforced for this site's Safety Agent evaluations. */
    requiredPpe: {
      type: [{ type: String, enum: PPE_ITEMS }],
      default: () => [...DEFAULT_REQUIRED_PPE],
    },
  },
  { timestamps: true },
);

siteSchema.index({ name: 1 });

/** Zones always include the implicit site-wide area. */
siteSchema.methods.zoneNames = function zoneNames() {
  const names = (this.zones || []).map((zone) => zone.name).filter(Boolean);
  return names.length ? names : [DEFAULT_ZONE];
};

export const Site = mongoose.model('Site', siteSchema);
export default Site;
