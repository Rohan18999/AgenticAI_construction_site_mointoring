import mongoose from 'mongoose';

export const ATTENDANCE_STATUSES = ['Checked In', 'Checked Out', 'Absent'];

/**
 * A worker attendance record.
 *
 * Attendance is recorded by a person or an external access-control export. It
 * is never inferred from a detection: a bounding box proves a worker was in
 * one image, not that they attended the shift.
 */
const attendanceSchema = new mongoose.Schema(
  {
    siteId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Site',
      required: true,
      index: true,
    },
    workerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Worker',
      default: null,
      index: true,
    },
    workerCode: { type: String, trim: true, maxlength: 60, default: '' },
    workerName: { type: String, trim: true, maxlength: 120, default: '' },
    /** Shift date in ISO form (YYYY-MM-DD), used for daily roll-ups. */
    shiftDate: { type: String, required: true, index: true },
    checkInAt: { type: Date, default: null },
    checkOutAt: { type: Date, default: null },
    /** Hours worked, computed on write from the check-in/out pair. */
    hours: { type: Number, default: 0, min: 0 },
    status: {
      type: String,
      enum: ATTENDANCE_STATUSES,
      default: 'Checked In',
      index: true,
    },
    zone: { type: String, trim: true, maxlength: 120, default: 'Site-wide' },
    source: {
      type: String,
      enum: ['Manual', 'Access Control', 'Biometric', 'Import'],
      default: 'Manual',
    },
    recordedBy: { type: String, trim: true, maxlength: 120, default: '' },
    note: { type: String, trim: true, maxlength: 500, default: '' },
  },
  { timestamps: true, collection: 'attendance_records' },
);

attendanceSchema.index({ siteId: 1, shiftDate: -1 });
attendanceSchema.index({ siteId: 1, workerId: 1, shiftDate: 1 });
attendanceSchema.index({ siteId: 1, status: 1 });

export function shiftDateOf(date = new Date()) {
  return new Date(date).toISOString().slice(0, 10);
}

export const Attendance = mongoose.model('Attendance', attendanceSchema);
export default Attendance;
