import mongoose from 'mongoose';

const detectionSchema = new mongoose.Schema(
  {
    classId: { type: Number, required: true },
    className: { type: String, required: true },
    confidence: { type: Number, required: true, min: 0, max: 1 },
    boundingBox: {
      x1: { type: Number, required: true },
      y1: { type: Number, required: true },
      x2: { type: Number, required: true },
      y2: { type: Number, required: true },
    },
  },
  { _id: false },
);

const monitoringImageSchema = new mongoose.Schema(
  {
    siteId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: 'Site',
      required: true,
      index: true,
    },
    fileHash: { type: String, required: true },
    originalFilename: { type: String, default: '' },
    mimetype: { type: String, required: true },
    size: { type: Number, required: true },
    originalPath: { type: String, default: '' },
    annotatedPath: { type: String, default: '' },
    width: { type: Number, default: 0 },
    height: { type: Number, default: 0 },
    status: {
      type: String,
      enum: ['Uploaded', 'Analyzing', 'Analyzed', 'Failed'],
      default: 'Uploaded',
      index: true,
    },
    detections: { type: [detectionSchema], default: [] },
    hazardCount: { type: Number, default: 0 },
    modelVersion: { type: String, default: '' },
    inferenceMs: { type: Number, default: 0 },
    error: { type: String, default: '' },
    analyzedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

monitoringImageSchema.index({ siteId: 1, fileHash: 1 }, { unique: true });
monitoringImageSchema.index({ createdAt: -1 });

export const MonitoringImage = mongoose.model('MonitoringImage', monitoringImageSchema);
export default MonitoringImage;
