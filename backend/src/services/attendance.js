import mongoose from 'mongoose';
import Site from '../models/Site.js';
import Worker from '../models/Worker.js';
import Attendance, { shiftDateOf, ATTENDANCE_STATUSES } from '../models/Attendance.js';
import ApiError from '../utils/ApiError.js';

export const ATTENDANCE_RULES_VERSION = 'm8-attendance-v1';

function hoursBetween(checkInAt, checkOutAt) {
  if (!checkInAt || !checkOutAt) return 0;
  const hours = (new Date(checkOutAt) - new Date(checkInAt)) / 3_600_000;
  return hours > 0 ? Math.round(hours * 100) / 100 : 0;
}

function normaliseShiftDate(value) {
  if (!value) return shiftDateOf();
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw ApiError.badRequest('Invalid shiftDate');
  return shiftDateOf(date);
}

/**
 * Record a check-in (or a full shift) for one worker.
 *
 * Attendance is explicit: a person or an access-control export says the worker
 * attended. No detection is ever converted into attendance.
 */
export async function recordAttendance(siteId, payload = {}) {
  if (!mongoose.isValidObjectId(siteId)) throw ApiError.badRequest('Invalid siteId');
  const site = await Site.findById(siteId);
  if (!site) throw ApiError.notFound('Site not found');

  let worker = null;
  if (payload.workerId) {
    if (!mongoose.isValidObjectId(payload.workerId)) {
      throw ApiError.badRequest('Invalid workerId');
    }
    worker = await Worker.findOne({ _id: payload.workerId, siteId });
    if (!worker) throw ApiError.notFound('Worker not found for this site');
  } else if (String(payload.workerCode || '').trim()) {
    worker = await Worker.findOne({
      siteId,
      code: String(payload.workerCode).trim(),
    });
    if (!worker) throw ApiError.notFound('Worker not found for this site');
  }

  const shiftDate = normaliseShiftDate(payload.shiftDate);
  const status = ATTENDANCE_STATUSES.includes(payload.status)
    ? payload.status
    : payload.checkOutAt
      ? 'Checked Out'
      : 'Checked In';
  const checkInAt = payload.checkInAt ? new Date(payload.checkInAt) : status === 'Absent' ? null : new Date();
  const checkOutAt = payload.checkOutAt ? new Date(payload.checkOutAt) : null;

  const record = {
    siteId,
    workerId: worker?._id || null,
    workerCode: String(payload.workerCode || worker?.code || '').slice(0, 60),
    workerName: String(payload.workerName || worker?.name || '').slice(0, 120),
    shiftDate,
    checkInAt,
    checkOutAt,
    hours: hoursBetween(checkInAt, checkOutAt),
    status,
    zone: String(payload.zone || 'Site-wide').slice(0, 120),
    source: ['Manual', 'Access Control', 'Biometric', 'Import'].includes(payload.source)
      ? payload.source
      : 'Manual',
    recordedBy: String(payload.recordedBy || 'Supervisor').slice(0, 120),
    note: String(payload.note || '').slice(0, 500),
  };

  if (!record.workerId && !record.workerCode && !record.workerName) {
    throw ApiError.badRequest('A workerId, workerCode or workerName is required');
  }

  // One row per worker per shift keeps the daily roll-up unambiguous.
  if (record.workerId) {
    const existing = await Attendance.findOne({
      siteId,
      workerId: record.workerId,
      shiftDate,
    });
    if (existing) {
      Object.assign(existing, record);
      await existing.save();
      return existing;
    }
  }

  return Attendance.create(record);
}

export async function checkOutAttendance(siteId, attendanceId, payload = {}) {
  if (!mongoose.isValidObjectId(attendanceId)) throw ApiError.badRequest('Invalid attendance id');
  const record = await Attendance.findOne({ _id: attendanceId, siteId });
  if (!record) throw ApiError.notFound('Attendance record not found');
  if (record.status === 'Absent') throw ApiError.badRequest('An absent worker cannot check out');

  record.checkOutAt = payload.checkOutAt ? new Date(payload.checkOutAt) : new Date();
  record.status = 'Checked Out';
  record.hours = hoursBetween(record.checkInAt, record.checkOutAt);
  if (payload.note) record.note = String(payload.note).slice(0, 500);
  if (payload.recordedBy) record.recordedBy = String(payload.recordedBy).slice(0, 120);
  await record.save();
  return record;
}

export async function listAttendance(siteId, filters = {}) {
  if (!mongoose.isValidObjectId(siteId)) throw ApiError.badRequest('Invalid siteId');
  const query = { siteId };
  if (filters.date) query.shiftDate = normaliseShiftDate(filters.date);
  if (filters.workerId) query.workerId = filters.workerId;
  if (filters.status) query.status = filters.status;

  const page = Math.max(1, Number.parseInt(filters.page, 10) || 1);
  const limit = Math.min(200, Math.max(1, Number.parseInt(filters.limit, 10) || 50));
  const [items, total] = await Promise.all([
    Attendance.find(query)
      .populate('workerId', 'name code status')
      .sort({ shiftDate: -1, checkInAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Attendance.countDocuments(query),
  ]);
  return { items, total, page, limit, pages: Math.ceil(total / limit) || 1 };
}

/**
 * Attendance analytics for the safety dashboard.
 *
 * `attendanceRate` compares workers present today with the active worker
 * register. It is `null` when the register is empty, because a rate with no
 * denominator would be misleading.
 */
export async function attendanceSummary(siteId, options = {}) {
  if (!mongoose.isValidObjectId(siteId)) throw ApiError.badRequest('Invalid siteId');
  const days = Math.min(90, Math.max(1, Number(options.days) || 14));
  const today = shiftDateOf();
  const since = shiftDateOf(new Date(Date.now() - (days - 1) * 86_400_000));

  const [activeWorkers, todayRows, rows] = await Promise.all([
    Worker.countDocuments({ siteId, status: 'Active' }),
    Attendance.find({ siteId, shiftDate: today }).select('status hours').lean(),
    Attendance.find({ siteId, shiftDate: { $gte: since } })
      .select('shiftDate status hours zone')
      .lean(),
  ]);

  const presentToday = todayRows.filter((row) => row.status !== 'Absent').length;
  const checkedInNow = todayRows.filter((row) => row.status === 'Checked In').length;
  const absentToday = todayRows.filter((row) => row.status === 'Absent').length;
  const hoursToday =
    Math.round(todayRows.reduce((sum, row) => sum + (row.hours || 0), 0) * 100) / 100;

  const byDate = new Map();
  rows.forEach((row) => {
    const entry = byDate.get(row.shiftDate) || { present: 0, absent: 0, hours: 0 };
    if (row.status === 'Absent') entry.absent += 1;
    else entry.present += 1;
    entry.hours += row.hours || 0;
    byDate.set(row.shiftDate, entry);
  });

  const series = [];
  for (let index = 0; index < days; index += 1) {
    const date = shiftDateOf(new Date(Date.now() - (days - 1 - index) * 86_400_000));
    const entry = byDate.get(date);
    series.push({
      date,
      present: entry?.present || 0,
      absent: entry?.absent || 0,
      hours: entry ? Math.round(entry.hours * 100) / 100 : 0,
    });
  }

  const byZone = new Map();
  rows.forEach((row) => {
    if (row.status === 'Absent') return;
    const entry = byZone.get(row.zone) || { zone: row.zone, present: 0, hours: 0 };
    entry.present += 1;
    entry.hours += row.hours || 0;
    byZone.set(row.zone, entry);
  });

  return {
    rulesVersion: ATTENDANCE_RULES_VERSION,
    date: today,
    activeWorkers,
    presentToday,
    absentToday,
    checkedInNow,
    hoursToday,
    attendanceRate: activeWorkers
      ? Math.round((presentToday / activeWorkers) * 10000) / 100
      : null,
    todayRows: todayRows.length,
    series,
    byZone: [...byZone.values()]
      .map((entry) => ({
        ...entry,
        hours: Math.round(entry.hours * 100) / 100,
      }))
      .sort((a, b) => b.present - a.present),
  };
}

export async function deleteAttendanceForSite(siteId) {
  await Attendance.deleteMany({ siteId });
}

export default {
  ATTENDANCE_RULES_VERSION,
  recordAttendance,
  checkOutAttendance,
  listAttendance,
  attendanceSummary,
  deleteAttendanceForSite,
};
