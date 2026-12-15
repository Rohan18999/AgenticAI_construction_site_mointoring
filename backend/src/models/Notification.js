import mongoose from 'mongoose';
import { NOTIFICATION_CHANNELS, NOTIFICATION_STATUSES } from '../config/notificationRules.js';

/**
 * One outbound notification attempt.
 *
 * A row is written before the transport is called, so a failed send is still
 * auditable. `Skipped` records a channel that had no configuration or no
 * eligible recipient; it is never reported as delivered.
 */
const notificationSchema = new mongoose.Schema(
  {
    siteId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Site',
      default: null,
      index: true,
    },
    channel: {
      type: String,
      enum: NOTIFICATION_CHANNELS,
      required: true,
      index: true,
    },
    category: { type: String, required: true, index: true },
    severity: {
      type: String,
      enum: ['Low', 'Medium', 'High', 'Critical'],
      default: 'Medium',
      index: true,
    },
    recipient: { type: String, default: '', maxlength: 240 },
    recipientName: { type: String, default: '', maxlength: 120 },
    subject: { type: String, required: true, maxlength: 400 },
    message: { type: String, required: true, maxlength: 4000 },
    status: {
      type: String,
      enum: NOTIFICATION_STATUSES,
      default: 'Pending',
      index: true,
    },
    escalationLevel: { type: Number, default: 0, min: 0, max: 5 },
    sourceType: { type: String, default: '', maxlength: 60 },
    sourceId: { type: String, default: '', maxlength: 120 },
    link: { type: String, default: '', maxlength: 400 },
    /** Why the attempt was skipped or how it failed. */
    detail: { type: String, default: '', maxlength: 2000 },
    providerMessageId: { type: String, default: '', maxlength: 200 },
    /** Present once the transport has been attempted. */
    sentAt: { type: Date, default: null },
    /** One attempt per source, channel, recipient and escalation level. */
    dedupeKey: { type: String, default: null, unique: true, sparse: true },
  },
  {
    timestamps: true,
    collection: 'notifications',
  },
);

notificationSchema.index({ siteId: 1, createdAt: -1 });
notificationSchema.index({ siteId: 1, status: 1, createdAt: -1 });
notificationSchema.index({ category: 1, createdAt: -1 });

export const Notification = mongoose.model('Notification', notificationSchema);
export default Notification;
