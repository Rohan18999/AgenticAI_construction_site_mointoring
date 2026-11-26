import mongoose from 'mongoose';

const workerSchema = new mongoose.Schema(
  {
    siteId: { type: mongoose.Schema.Types.ObjectId, ref: 'Site', required: true, index: true },
    code: { type: String, trim: true, maxlength: 60, default: '' },
    name: { type: String, trim: true, maxlength: 120, default: '' },
    status: { type: String, enum: ['Active', 'Inactive'], default: 'Active', index: true },
  },
  { timestamps: true },
);

workerSchema.index(
  { siteId: 1, code: 1 },
  // MongoDB partial indexes do not support $ne; $gt on a string excludes ''.
  { unique: true, partialFilterExpression: { code: { $gt: '' } } },
);

export const Worker = mongoose.model('Worker', workerSchema);
export default Worker;
