import mongoose from 'mongoose';
import InsuranceDocument from '../models/InsuranceDocument.js';
import InsurancePolicy from '../models/InsurancePolicy.js';
import config from '../config/index.js';
import ApiError from '../utils/ApiError.js';
import { extractInsurancePdf } from './aiService.js';
import {
  removeStoredFile,
  resolveStoredPath,
  saveBuffer,
  sha256,
} from './storage.js';

const PDF_MAGIC = '%PDF-';

const POLICY_TEXT_LIMITS = {
  insurer: 160,
  policyName: 160,
  policyNumber: 120,
  policyType: 120,
  insuredParty: 200,
  projectDetails: 500,
  coverageConditions: 4000,
  exclusions: 4000,
  otherInfo: 4000,
};

function cleanText(value, maxLength) {
  return String(value ?? '').trim().slice(0, maxLength);
}

function parseDate(value, label) {
  if (value === undefined || value === null || value === '') return null;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw ApiError.badRequest(`Invalid ${label}`);
  return date;
}

function policyNumberKey(value) {
  return String(value || '')
    .trim()
    .toUpperCase()
    .replace(/\s+/g, '');
}

/** Remove private storage details before a document leaves the API. */
export function publicDocument(document) {
  if (!document) return null;
  const plain =
    typeof document.toObject === 'function' ? document.toObject() : { ...document };
  const hasSource = Boolean(plain.storedPath);
  delete plain.storedPath;
  delete plain.__v;
  plain.sourceAvailable = hasSource && plain.status !== 'Discarded';
  plain.policyCount = Array.isArray(plain.policies) ? plain.policies.length : 0;
  return plain;
}

function validatePdf(file) {
  if (!file?.buffer?.length) {
    throw ApiError.badRequest('Upload a PDF document.');
  }
  if (file.buffer.length > config.upload.maxInsuranceBytes) {
    throw ApiError.badRequest(
      `The PDF is too large. Maximum is ${Math.round(
        config.upload.maxInsuranceBytes / 1024 / 1024,
      )} MB.`,
    );
  }
  const mimetype = String(file.mimetype || '').toLowerCase();
  if (mimetype && !['application/pdf', 'application/x-pdf', 'application/octet-stream'].includes(mimetype)) {
    throw ApiError.badRequest('Only PDF documents are supported.');
  }
  // Never trust the filename or the browser-supplied MIME type: inspect bytes.
  const head = file.buffer.subarray(0, 1024).toString('latin1');
  if (!head.includes(PDF_MAGIC)) {
    throw ApiError.badRequest('The uploaded file is not a valid PDF document.');
  }
}

function documentPayload(siteId, file, saved, hash) {
  return {
    siteId,
    originalName: cleanText(file.originalname, 255),
    storedPath: saved.relativePath,
    mimeType: 'application/pdf',
    sizeBytes: file.buffer.length,
    sha256: hash,
    status: 'Processing',
  };
}

export async function listInsuranceDocuments(siteId) {
  const documents = await InsuranceDocument.find({ siteId })
    .sort({ createdAt: -1 })
    .lean();
  return documents.map(publicDocument);
}

export async function getInsuranceDocument(id, siteId) {
  if (!mongoose.isValidObjectId(id)) throw ApiError.badRequest('Invalid document id');
  const query = { _id: id };
  if (siteId) query.siteId = siteId;
  const document = await InsuranceDocument.findOne(query).lean();
  if (!document) throw ApiError.notFound('Insurance document not found');
  return publicDocument(document);
}

/**
 * Store and extract a PDF. Extraction failures are recorded against the
 * document so the reviewer can see the status, but no policy record is created
 * and the error is still surfaced to the caller.
 */
export async function createInsuranceDocument(siteId, file, options = {}) {
  validatePdf(file);
  const hash = sha256(file.buffer);

  const existing = await InsuranceDocument.findOne({ siteId, sha256: hash });
  if (existing) {
    if (!['Failed', 'Discarded'].includes(existing.status)) {
      throw ApiError.conflict(
        'This PDF has already been uploaded for this site. Open the existing document to review it.',
      );
    }
    await removeStoredFile(existing.storedPath);
    await InsuranceDocument.deleteOne({ _id: existing._id });
  }

  const saved = await saveBuffer('insurance', file.buffer, 'application/pdf');
  const document = await InsuranceDocument.create({
    ...documentPayload(siteId, file, saved, hash),
    uploadedBy: cleanText(options.uploadedBy, 120),
  });

  try {
    const extraction = await extractInsurancePdf(file.buffer, file.originalname);
    document.status = 'Requires Review';
    document.pageCount = Number(extraction?.document?.pageCount) || 0;
    document.usedOcr = Boolean(extraction?.document?.usedOcr);
    document.extractionMethod = cleanText(extraction?.document?.extractionMethod, 20);
    document.policies = Array.isArray(extraction?.policies) ? extraction.policies : [];
    document.error = '';
    await document.save();
    return publicDocument(document);
  } catch (error) {
    document.status = 'Failed';
    document.error = cleanText(error.message, 500);
    await document.save();
    throw error;
  }
}

function buildPolicyFromReview(siteId, document, input, index) {
  if (!input || typeof input !== 'object') {
    throw ApiError.badRequest(`Policy ${index + 1} is missing its reviewed fields.`);
  }
  const policy = {
    siteId,
    verificationStatus: 'Confirmed',
    sourceDocumentId: document._id,
    sourcePages: Array.isArray(input.sourcePages)
      ? input.sourcePages
          .map((page) => Number(page))
          .filter((page) => Number.isInteger(page) && page > 0)
          .slice(0, 50)
      : [],
    extractionMethod: cleanText(document.extractionMethod, 20),
    updatedBy: cleanText(input.updatedBy || document.reviewedBy || 'Supervisor', 120),
  };

  Object.entries(POLICY_TEXT_LIMITS).forEach(([field, maxLength]) => {
    policy[field] = cleanText(input[field], maxLength);
  });

  if (!policy.insurer && !policy.policyName && !policy.policyNumber) {
    throw ApiError.badRequest(
      `Policy ${index + 1} needs at least an insurer, policy name or policy number before it can be confirmed.`,
    );
  }

  if (
    input.coverageLimit === undefined ||
    input.coverageLimit === null ||
    input.coverageLimit === ''
  ) {
    policy.coverageLimit = null;
  } else {
    const amount = Number(input.coverageLimit);
    if (!Number.isFinite(amount) || amount < 0) {
      throw ApiError.badRequest(`Policy ${index + 1}: coverageLimit must be a non-negative number`);
    }
    policy.coverageLimit = amount;
  }

  policy.currency = cleanText(input.currency, 8);
  policy.validFrom = parseDate(input.validFrom, `policy ${index + 1} validFrom`);
  policy.validTo = parseDate(input.validTo, `policy ${index + 1} validTo`);
  if (policy.validFrom && policy.validTo && policy.validTo < policy.validFrom) {
    throw ApiError.badRequest(`Policy ${index + 1}: validTo cannot be before validFrom`);
  }
  policy.notes = cleanText(input.notes, 2000);
  return policy;
}

/**
 * Turn reviewed extraction candidates into confirmed policy records.
 *
 * Only this endpoint creates policies from an upload; the raw extraction is
 * never treated as verified evidence.
 */
export async function confirmInsuranceExtraction(id, siteId, payload = {}) {
  if (!mongoose.isValidObjectId(id)) throw ApiError.badRequest('Invalid document id');
  const document = await InsuranceDocument.findOne({ _id: id, siteId });
  if (!document) throw ApiError.notFound('Insurance document not found');
  if (document.status !== 'Requires Review') {
    throw ApiError.badRequest(
      `Only a document requiring review can be confirmed (current status: ${document.status}).`,
    );
  }

  const reviewedBy = cleanText(payload.reviewedBy || 'Supervisor', 120);
  document.reviewedBy = reviewedBy;
  document.reviewedAt = new Date();

  const inputs = Array.isArray(payload.policies)
    ? payload.policies
    : document.policies.map((policy) => policy.toObject());
  if (!inputs.length) {
    throw ApiError.badRequest('Select at least one extracted policy to confirm.');
  }

  const candidates = inputs.map((input, index) =>
    buildPolicyFromReview(siteId, document, input, index),
  );

  // Reject duplicates both against stored records and within this confirmation.
  const seen = new Set();
  for (const candidate of candidates) {
    const key = policyNumberKey(candidate.policyNumber);
    if (!key) continue;
    if (seen.has(key)) {
      throw ApiError.conflict(`Policy number ${candidate.policyNumber} appears twice in this review.`);
    }
    seen.add(key);
    const duplicate = await InsurancePolicy.findOne({
      siteId,
      policyNumber: {
        $regex: `^\\s*${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`,
        $options: 'i',
      },
    })
      .select('_id policyNumber')
      .lean();
    if (duplicate) {
      throw ApiError.conflict(
        `Policy number ${candidate.policyNumber} is already recorded for this site.`,
      );
    }
  }

  const policies = await InsurancePolicy.insertMany(candidates);
  document.status = 'Confirmed';
  document.confirmedPolicyIds = policies.map((policy) => policy._id);
  document.error = '';
  await document.save();

  return { document: publicDocument(document), policies };
}

export async function discardInsuranceDocument(id, siteId, options = {}) {
  if (!mongoose.isValidObjectId(id)) throw ApiError.badRequest('Invalid document id');
  const document = await InsuranceDocument.findOne({ _id: id, siteId });
  if (!document) throw ApiError.notFound('Insurance document not found');
  if (document.status === 'Confirmed') {
    throw ApiError.badRequest(
      'This document has confirmed policies. Remove the policies first if the document should be discarded.',
    );
  }
  document.status = 'Discarded';
  document.reviewedBy = cleanText(options.reviewedBy || 'Supervisor', 120);
  document.reviewedAt = new Date();
  await document.save();
  return publicDocument(document);
}

export async function removeInsuranceDocument(id, siteId) {
  if (!mongoose.isValidObjectId(id)) throw ApiError.badRequest('Invalid document id');
  const document = await InsuranceDocument.findOne({ _id: id, siteId });
  if (!document) throw ApiError.notFound('Insurance document not found');

  await InsurancePolicy.updateMany(
    { sourceDocumentId: document._id },
    { $set: { sourceDocumentId: null, sourcePages: [] } },
  );
  await removeStoredFile(document.storedPath);
  await InsuranceDocument.deleteOne({ _id: document._id });
  return { removed: true };
}

/** Resolve a stored PDF for an authorised, site-scoped download. */
export async function resolveInsuranceSourceFile(id, siteId) {
  if (!mongoose.isValidObjectId(id)) throw ApiError.badRequest('Invalid document id');
  const document = await InsuranceDocument.findOne({ _id: id, siteId }).lean();
  if (!document || document.status === 'Discarded') {
    throw ApiError.notFound('Source document not found');
  }
  const absolutePath = resolveStoredPath(document.storedPath);
  return {
    absolutePath,
    filename: document.originalName || 'insurance-policy.pdf',
    document,
  };
}

export default {
  listInsuranceDocuments,
  getInsuranceDocument,
  createInsuranceDocument,
  confirmInsuranceExtraction,
  discardInsuranceDocument,
  removeInsuranceDocument,
  resolveInsuranceSourceFile,
  publicDocument,
};
