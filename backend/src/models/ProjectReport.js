import mongoose from 'mongoose';
import { REPORT_TYPE_KEYS } from '../config/m4Rules.js';

const reportItemSchema = new mongoose.Schema(
  {
    label: { type: String, default: '' },
    detail: { type: String, default: '' },
    value: { type: mongoose.Schema.Types.Mixed, default: null },
    status: { type: String, default: '' },
    refId: { type: String, default: '' },
    path: { type: String, default: '' },
  },
  { _id: false },
);

const reportSectionSchema = new mongoose.Schema(
  {
    key: { type: String, required: true },
    title: { type: String, required: true },
    body: { type: String, default: '' },
    items: { type: [reportItemSchema], default: [] },
    bullets: { type: [String], default: [] },
    data: { type: mongoose.Schema.Types.Mixed, default: null },
  },
  { _id: false },
);

/**
 * A stored Reporting Agent output.
 *
 * The four report types share one schema so the dashboard, the PDF renderer
 * and the audit trail all consume the same document.
 */
const projectReportSchema = new mongoose.Schema(
  {
    siteId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Site',
      required: true,
      index: true,
    },
    intelligenceId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'ProjectIntelligence',
      required: true,
      index: true,
    },
    reportType: {
      type: String,
      enum: REPORT_TYPE_KEYS,
      required: true,
      index: true,
    },
    title: { type: String, required: true, maxlength: 240 },
    status: {
      type: String,
      enum: ['Ready', 'Failed'],
      default: 'Ready',
      index: true,
    },
    periodFrom: { type: Date, default: null },
    periodTo: { type: Date, default: null },
    summary: { type: String, default: '', maxlength: 5000 },
    sections: { type: [reportSectionSchema], default: [] },
    metrics: { type: mongoose.Schema.Types.Mixed, default: {} },
    reportVersion: { type: String, required: true, maxlength: 80 },
    generatedBy: { type: String, default: '', maxlength: 120 },
    generatedAt: { type: Date, default: Date.now, index: true },
  },
  { timestamps: true, collection: 'project_reports' },
);

projectReportSchema.index({ siteId: 1, reportType: 1, generatedAt: -1 });
projectReportSchema.index({ siteId: 1, generatedAt: -1 });

export const ProjectReport = mongoose.model('ProjectReport', projectReportSchema);
export default ProjectReport;
