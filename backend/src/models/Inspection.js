import mongoose from 'mongoose';

export const INSPECTION_TYPES = ['Routine', 'Statutory', 'Insurance', 'Special'];
export const INSPECTION_STATUSES = ['Scheduled', 'Completed', 'Overdue', 'Cancelled'];

/**
 * An inspection requirement and its outcome.
 *
 * The Compliance Agent can use a completed inspection as evidence for the
 * current-inspection requirement, so this is a working register rather than a
 * decorative list.
 */
const inspectionSchema = new mongoose.Schema(
  {
    siteId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Site',
      required: true,
      index: true,
    },
    type: {
      type: String,
      enum: INSPECTION_TYPES,
      default: 'Routine',
      index: true,
    },
    title: { type: String, required: true, maxlength: 200 },
    /** The compliance requirement this inspection provides evidence for. */
    linkedRequirementKey: { type: String, default: '', maxlength: 120 },
    scheduledFor: { type: Date, required: true, index: true },
    completedAt: { type: Date, default: null, index: true },
    inspector: { type: String, trim: true, maxlength: 120, default: '' },
    zone: { type: String, trim: true, maxlength: 120, default: 'Site-wide' },
    status: {
      type: String,
      enum: INSPECTION_STATUSES,
      default: 'Scheduled',
      index: true,
    },
    findings: { type: String, default: '', maxlength: 4000 },
    correctiveAction: { type: String, default: '', maxlength: 4000 },
    /** 0–100 outcome score recorded by the inspector, when supplied. */
    score: { type: Number, default: null, min: 0, max: 100 },
    createdBy: { type: String, trim: true, maxlength: 120, default: '' },
  },
  { timestamps: true, collection: 'inspections' },
);

inspectionSchema.index({ siteId: 1, status: 1, scheduledFor: -1 });
inspectionSchema.index({ siteId: 1, completedAt: -1 });

/** Status derived from the schedule and completion timestamp. */
export function inspectionStatus(inspection, now = new Date()) {
  if (inspection.status === 'Cancelled') return 'Cancelled';
  if (inspection.completedAt) return 'Completed';
  if (inspection.scheduledFor && new Date(inspection.scheduledFor) < now) return 'Overdue';
  return 'Scheduled';
}

export const Inspection = mongoose.model('Inspection', inspectionSchema);
export default Inspection;
