/**
 * Insurance PDF upload/extraction tests with the AI service mocked.
 *
 * The real extraction contract is covered by the Python test suite; here we
 * verify persistence, review gating, duplicate prevention and cleanup.
 */
import 'dotenv/config';

process.env.NODE_ENV = 'test';

function testDatabaseUri(uri) {
  const match = uri.match(/^(mongodb(?:\+srv)?:\/\/[^/]+)(?:\/([^?]*))?(\?.*)?$/);
  if (!match) throw new Error('Unsupported MongoDB URI format');
  return `${match[1]}/construction_risk_insurance_test${match[3] || ''}`;
}

const baseUri = process.env.MONGODB_URI_TEST
  ? process.env.MONGODB_URI_TEST
  : process.env.MONGODB_URI
    ? testDatabaseUri(process.env.MONGODB_URI)
    : null;
if (!baseUri) throw new Error('Set MONGODB_URI before running insurance document tests.');

process.env.MONGODB_URI = baseUri;
const testDbName = new URL(process.env.MONGODB_URI).pathname.replace(/^\//, '');
if (!/test/i.test(testDbName)) {
  throw new Error('Refusing to run destructive tests against a non-test database.');
}

import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import mongoose from 'mongoose';

const uploadDir = await fs.mkdtemp(path.join(os.tmpdir(), 'insurance-docs-'));
process.env.UPLOAD_DIR = uploadDir;

const extractInsurancePdf = vi.fn();

vi.mock('../src/services/aiService.js', () => ({
  extractInsurancePdf: (...args) => extractInsurancePdf(...args),
}));

const { default: Site } = await import('../src/models/Site.js');
const { default: InsurancePolicy } = await import('../src/models/InsurancePolicy.js');
const { default: InsuranceDocument } = await import('../src/models/InsuranceDocument.js');
const documents = await import('../src/services/insuranceDocuments.js');

const PDF = Buffer.from(
  '%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n',
);

function extraction(policies) {
  return {
    document: {
      pageCount: 2,
      usedOcr: false,
      extractionMethod: 'text',
      policyCount: policies.length,
    },
    policies,
  };
}

const EXTRACTED = [
  {
    insurer: 'SafeBuild Insurance',
    policyName: "Contractor's All Risk Policy",
    policyNumber: 'CAR-001',
    policyType: "Contractor's All Risk",
    coverageLimit: 5_000_000,
    currency: 'INR',
    validFrom: '2026-01-01',
    validTo: '2027-01-01',
    insuredParty: 'Skyline Builders',
    projectDetails: 'Skyline Towers',
    coverageConditions: 'Accidental damage.',
    exclusions: 'War and nuclear risk.',
    otherInfo: '',
    sourcePages: [1],
    sourceText: 'Contractor policy text',
    fieldEvidence: [],
    missingFields: [],
    extractionNotes: [],
  },
  {
    insurer: 'SecureWork Assurance',
    policyName: 'Workmen Compensation Policy',
    policyNumber: 'WC-002',
    policyType: 'Workmen Compensation',
    coverageLimit: 1_000_000,
    currency: 'INR',
    validFrom: '2026-01-01',
    validTo: '2027-01-01',
    insuredParty: 'Skyline Builders',
    projectDetails: 'Skyline Towers',
    coverageConditions: '',
    exclusions: '',
    otherInfo: '',
    sourcePages: [2],
    sourceText: 'Workmen policy text',
    fieldEvidence: [],
    missingFields: ['Exclusions and limitations'],
    extractionNotes: [],
  },
];

function file(overrides = {}) {
  return {
    buffer: PDF,
    mimetype: 'application/pdf',
    originalname: 'policies.pdf',
    ...overrides,
  };
}

let site;

beforeAll(async () => {
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 8000 });
});

beforeEach(async () => {
  await Promise.all([
    InsurancePolicy.deleteMany({}),
    InsuranceDocument.deleteMany({}),
    Site.deleteMany({}),
  ]);
  extractInsurancePdf.mockReset();
  extractInsurancePdf.mockResolvedValue(extraction(EXTRACTED));
  site = await Site.create({ name: 'Insurance Test Site', location: 'Hyderabad' });
});

afterAll(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
  await fs.rm(uploadDir, { recursive: true, force: true });
});

describe('insurance document workflow', () => {
  test('stores an uploaded PDF and keeps extraction unverified', async () => {
    const document = await documents.createInsuranceDocument(site._id, file(), {
      uploadedBy: 'Supervisor',
    });

    expect(document.status).toBe('Requires Review');
    expect(document.pageCount).toBe(2);
    expect(document.policyCount).toBe(2);
    expect(document.storedPath).toBeUndefined();
    expect(document.sourceAvailable).toBe(true);

    const stored = await InsuranceDocument.findById(document._id).lean();
    expect(stored.storedPath).toMatch(/^insurance\//);
    await fs.access(path.join(uploadDir, stored.storedPath));

    // No policy exists until a reviewer confirms the extraction.
    expect(await InsurancePolicy.countDocuments({ siteId: site._id })).toBe(0);
  });

  test('confirms reviewed policies and rejects duplicate numbers', async () => {
    const document = await documents.createInsuranceDocument(site._id, file());

    const result = await documents.confirmInsuranceExtraction(document._id, site._id, {
      reviewedBy: 'Reviewer',
      policies: EXTRACTED.map((policy) => ({ ...policy })),
    });

    expect(result.policies).toHaveLength(2);
    expect(result.document.status).toBe('Confirmed');
    const stored = await InsurancePolicy.find({ siteId: site._id }).lean();
    expect(stored.every((policy) => policy.verificationStatus === 'Confirmed')).toBe(true);
    expect(stored.every((policy) => String(policy.sourceDocumentId) === String(document._id))).toBe(
      true,
    );

    const second = await documents.createInsuranceDocument(
      site._id,
      file({ buffer: Buffer.concat([PDF, Buffer.from('\n%second')]) }),
    );
    await expect(
      documents.confirmInsuranceExtraction(second._id, site._id, {
        policies: [{ ...EXTRACTED[0] }],
      }),
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  test('rejects a duplicate upload for the same site', async () => {
    await documents.createInsuranceDocument(site._id, file());
    await expect(documents.createInsuranceDocument(site._id, file())).rejects.toMatchObject({
      statusCode: 409,
    });
  });

  test('rejects content that is not a PDF even with a PDF filename', async () => {
    await expect(
      documents.createInsuranceDocument(
        site._id,
        file({ buffer: Buffer.from('plain text'), originalname: 'fake.pdf' }),
      ),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  test('discarding an extraction creates no policy', async () => {
    const document = await documents.createInsuranceDocument(site._id, file());
    const discarded = await documents.discardInsuranceDocument(document._id, site._id);

    expect(discarded.status).toBe('Discarded');
    expect(discarded.sourceAvailable).toBe(false);
    expect(await InsurancePolicy.countDocuments({ siteId: site._id })).toBe(0);
    await expect(
      documents.confirmInsuranceExtraction(document._id, site._id, { policies: [EXTRACTED[0]] }),
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  test('removing a document keeps policies but unlinks the source', async () => {
    const document = await documents.createInsuranceDocument(site._id, file());
    const result = await documents.confirmInsuranceExtraction(document._id, site._id, {
      policies: [{ ...EXTRACTED[0] }],
    });

    await documents.removeInsuranceDocument(document._id, site._id);

    expect(await InsuranceDocument.countDocuments({ siteId: site._id })).toBe(0);
    const policy = await InsurancePolicy.findById(result.policies[0]._id).lean();
    expect(policy).toBeTruthy();
    expect(policy.sourceDocumentId).toBeNull();
  });

  test('a failed extraction is recorded and can be retried', async () => {
    extractInsurancePdf.mockRejectedValueOnce(new Error('Password-protected PDFs are not supported.'));
    await expect(documents.createInsuranceDocument(site._id, file())).rejects.toThrow(
      /Password-protected/,
    );

    const failed = await InsuranceDocument.findOne({ siteId: site._id });
    expect(failed.status).toBe('Failed');
    expect(failed.error).toMatch(/Password-protected/);

    const retried = await documents.createInsuranceDocument(site._id, file());
    expect(retried.status).toBe('Requires Review');
    expect(await InsuranceDocument.countDocuments({ siteId: site._id })).toBe(1);
  });
});
