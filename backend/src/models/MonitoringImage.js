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
    // Present only for aggregated video tracks.
    firstSeenSec: { type: Number, default: null },
    lastSeenSec: { type: Number, default: null },
    framesSeen: { type: Number, default: null },
    sampleFrames: { type: Number, default: null },
  },
  { _id: false },
);

const videoFrameSchema = new mongoose.Schema(
  {
    index: { type: Number, required: true },
    timestampSec: { type: Number, required: true },
    detections: { type: [detectionSchema], default: [] },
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
    mediaType: {
      type: String,
      enum: ['image', 'video'],
      default: 'image',
      index: true,
    },
    /** Source of record: an operator upload or a CCTV/NVR snapshot. */
    sourceType: {
      type: String,
      enum: ['Upload', 'CCTV'],
      default: 'Upload',
      index: true,
    },
    /** Camera or device name for CCTV snapshots. */
    camera: { type: String, trim: true, maxlength: 120, default: '' },
    /** Site area the media belongs to, used by the zone risk map. */
    zone: { type: String, trim: true, maxlength: 120, default: 'Site-wide', index: true },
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
    /** Per-frame detections for video evidence timelines (capped sample). */
    videoFrames: { type: [videoFrameSchema], default: [] },
    durationSec: { type: Number, default: 0 },
    fps: { type: Number, default: 0 },
    frameCount: { type: Number, default: 0 },
    sampledFrames: { type: Number, default: 0 },
    evidenceFrameIndex: { type: Number, default: null },
    evidenceTimestampSec: { type: Number, default: null },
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
monitoringImageSchema.index({ siteId: 1, mediaType: 1, createdAt: -1 });

export const MonitoringImage = mongoose.model('MonitoringImage', monitoringImageSchema);
export default MonitoringImage;
