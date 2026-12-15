import mongoose from 'mongoose';

/**
 * A recorded safety incident.
 *
 * Milestones 1–2 produce *detections* and *observations*; they do not record
 * incidents. The Compliance and Insurance Agents need incident severity and
 * frequency, so M3 adds this minimal register. An incident is entered by a
 * person and is never inferred from a detection.
 */
const incidentSchema = new mongoose.Schema(
  {
    siteId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Site',
      required: true,
      index: true,
    },
    incidentType: { type: String, required: true, trim: true, maxlength: 120 },
    severity: {
      type: String,
      enum: ['Low', 'Medium', 'High', 'Critical'],
      required: true,
      index: true,
    },
    description: { type: String, default: '', trim: true, maxlength: 2000 },
    occurredAt: { type: Date, required: true, default: Date.now, index: true },
    status: {
      type: String,
      enum: ['Open', 'Under Review', 'Closed'],
      default: 'Open',
      index: true,
    },
    reportedBy: { type: String, default: '', trim: true, maxlength: 120 },
    zone: { type: String, trim: true, maxlength: 120, default: 'Site-wide', index: true },
    /** Escalation level dispatched for this incident (Module 8). */
    escalationLevel: { type: Number, default: 0, min: 0, max: 5 },
    closedAt: { type: Date, default: null },
    closedBy: { type: String, default: '' },
  },
  { timestamps: true, collection: 'safety_incidents' },
);

incidentSchema.index({ siteId: 1, occurredAt: -1 });
incidentSchema.index({ siteId: 1, status: 1 });

export const Incident = mongoose.model('Incident', incidentSchema);
export default Incident;
