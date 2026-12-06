/**
 * API integration tests against a real, isolated MongoDB database.
 *
 * Uses MONGODB_URI_TEST when set, otherwise derives an isolated
 * `construction_risk_test` database from MONGODB_URI. The suite drops that
 * database, so it refuses to run against anything not named *test*.
 */
import 'dotenv/config';

process.env.NODE_ENV = 'test';

function testDatabaseUri(uri) {
  const match = uri.match(/^(mongodb(?:\+srv)?:\/\/[^/]+)(?:\/([^?]*))?(\?.*)?$/);
  if (!match) throw new Error(`Unsupported MongoDB URI format: ${uri.replace(/\/\/.*@/, '//***@')}`);
  return `${match[1]}/construction_risk_test${match[3] || ''}`;
}

const baseUri = process.env.MONGODB_URI_TEST
  ? process.env.MONGODB_URI_TEST
  : process.env.MONGODB_URI
    ? testDatabaseUri(process.env.MONGODB_URI)
    : null;
if (!baseUri) {
  throw new Error(
    'Set MONGODB_URI (backend/.env) or MONGODB_URI_TEST before running the integration tests.',
  );
}

process.env.MONGODB_URI = baseUri;
const testDbName = new URL(process.env.MONGODB_URI).pathname.replace(/^\//, '');
if (!/test/i.test(testDbName)) {
  throw new Error(
    `Refusing to run destructive integration tests against "${testDbName}"; ` +
      'the database name must contain "test".',
  );
}

process.env.CORS_ORIGIN = '*';
process.env.UPLOAD_RATE_MAX = '1000';

import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';

const { createApp } = await import('../src/app.js');
const { default: Site } = await import('../src/models/Site.js');
const { default: MonitoringImage } = await import('../src/models/MonitoringImage.js');
const { default: Hazard } = await import('../src/models/Hazard.js');
const { default: SafetyAssessment } = await import('../src/models/SafetyAssessment.js');
const { default: SafetyAlert } = await import('../src/models/SafetyAlert.js');
const { default: Worker } = await import('../src/models/Worker.js');
const { default: Incident } = await import('../src/models/Incident.js');
const { default: InsurancePolicy } = await import('../src/models/InsurancePolicy.js');
const { default: ComplianceAssessment } = await import('../src/models/ComplianceAssessment.js');
const { default: ComplianceCheck } = await import('../src/models/ComplianceCheck.js');
const { default: InsuranceCase } = await import('../src/models/InsuranceCase.js');

const app = createApp();
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);

async function makeSite(overrides = {}) {
  const response = await request(app)
    .post('/api/sites')
    .send({ name: 'Test Site', location: 'Hyderabad', ...overrides });
  return response.body;
}

async function makeHazard(siteId, imageId) {
  return Hazard.create({
    siteId,
    imageId,
    hazardType: 'Missing Helmet',
    category: 'ppe',
    className: 'no_helmet',
    detectionConfidence: 0.91,
    boundingBox: { x1: 1, y1: 2, x2: 30, y2: 40 },
    severity: 4,
    likelihood: 5,
    riskScore: 20,
    riskLevel: 'Critical',
    status: 'Open',
  });
}

async function makeImage(siteId, fileHash) {
  return MonitoringImage.create({
    siteId,
    fileHash,
    mimetype: 'image/png',
    size: 10,
    status: 'Analyzed',
  });
}

const vestViolation = {
  ppeType: 'vest',
  type: 'missing_vest',
  severity: 'High',
  baseSeverity: 'High',
  confidence: 0.9,
  repeatCount: 1,
  description: 'Safety Vest missing or not worn.',
};

async function makeAssessment({
  siteId,
  imageId,
  observationIndex = 0,
  workerId = null,
  workerCode = '',
  violation = vestViolation,
  verified = true,
  unknownItems = [],
} = {}) {
  return SafetyAssessment.create({
    siteId,
    imageId,
    workerId,
    workerCode,
    observationIndex,
    boundingBox: { x1: 10, y1: 10, x2: 90, y2: 200 },
    compliant: !violation,
    verified,
    rulesVersion: 'm2-safety-rules-v2',
    requiredPpe: ['helmet', 'vest', 'gloves', 'boots', 'goggles'],
    compliantItems: violation ? ['helmet'] : ['helmet', 'vest', 'gloves', 'boots', 'goggles'],
    missingItems: violation ? ['vest'] : [],
    unknownItems,
    violations: violation ? [violation] : [],
    severity: violation ? 'High' : 'Low',
    repeatCount: 1,
  });
}

beforeAll(async () => {
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 5000 });
  // Make sure the unique safety indexes exist before the duplicate tests run.
  await Promise.all([SafetyAssessment.init(), SafetyAlert.init(), Worker.init()]);
});

afterAll(async () => {
  await mongoose.connection.dropDatabase();
  await mongoose.disconnect();
});

beforeEach(async () => {
  await Promise.all([
    Site.deleteMany({}),
    MonitoringImage.deleteMany({}),
    Hazard.deleteMany({}),
    SafetyAssessment.deleteMany({}),
    SafetyAlert.deleteMany({}),
    Worker.deleteMany({}),
    Incident.deleteMany({}),
    InsurancePolicy.deleteMany({}),
    ComplianceAssessment.deleteMany({}),
    ComplianceCheck.deleteMany({}),
    InsuranceCase.deleteMany({}),
  ]);
});

describe('sites API', () => {
  test('creates, lists and reads a site with an embedded hazard summary', async () => {
    const created = await makeSite({ name: 'Skyline Residential Towers' });
    expect(created._id).toBeTruthy();
    expect(created.name).toBe('Skyline Residential Towers');

    const list = await request(app).get('/api/sites');
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(1);
    expect(list.body[0].hazardCount).toBe(0);

    const detail = await request(app).get(`/api/sites/${created._id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.hazardSummary).toMatchObject({
      images: 0,
      totalHazards: 0,
      openHazards: 0,
      criticalHigh: 0,
    });
  });

  test('rejects a site with no name and 404s an unknown site', async () => {
    const bad = await request(app).post('/api/sites').send({ location: 'Nowhere' });
    expect(bad.status).toBe(400);

    const missing = await request(app).get(`/api/sites/${new mongoose.Types.ObjectId()}`);
    expect(missing.status).toBe(404);
  });
});

describe('monitoring upload validation', () => {
  test('missing file and invalid mime type are both rejected with 400', async () => {
    const site = await makeSite();

    const noFile = await request(app)
      .post('/api/monitoring/upload')
      .field('siteId', site._id);
    expect(noFile.status).toBe(400);

    const badMime = await request(app)
      .post('/api/monitoring/upload')
      .field('siteId', site._id)
      .attach('image', Buffer.from('hello'), { filename: 'a.txt', contentType: 'text/plain' });
    expect(badMime.status).toBe(400);
  });

  test('an unknown siteId returns 404 before any AI call', async () => {
    const response = await request(app)
      .post('/api/monitoring/upload')
      .field('siteId', new mongoose.Types.ObjectId().toString())
      .attach('image', PNG, { filename: 'a.png', contentType: 'image/png' });
    expect(response.status).toBe(404);
  });
});

describe('hazard review workflow', () => {
  test('PATCH /hazards/:id/status stamps reviewer and reviewedAt', async () => {
    const site = await makeSite();
    const image = await MonitoringImage.create({
      siteId: site._id,
      fileHash: 'hash-1',
      mimetype: 'image/png',
      size: 10,
      status: 'Analyzed',
    });
    const hazard = await makeHazard(site._id, image._id);

    const response = await request(app)
      .patch(`/api/hazards/${hazard._id}/status`)
      .send({ status: 'Resolved', reviewedBy: 'Rohan' });

    expect(response.status).toBe(200);
    expect(response.body.status).toBe('Resolved');
    expect(response.body.reviewedBy).toBe('Rohan');
    expect(response.body.reviewedAt).toBeTruthy();

    const invalid = await request(app)
      .patch(`/api/hazards/${hazard._id}/status`)
      .send({ status: 'Banana' });
    expect(invalid.status).toBe(400);
  });

  test('hazard filters and detail endpoints return the expected shapes', async () => {
    const site = await makeSite();
    const image = await MonitoringImage.create({
      siteId: site._id,
      fileHash: 'hash-2',
      mimetype: 'image/png',
      size: 10,
      status: 'Analyzed',
    });
    await makeHazard(site._id, image._id);

    const filtered = await request(app).get('/api/hazards?riskLevel=Critical&status=Open');
    expect(filtered.status).toBe(200);
    expect(filtered.body.total).toBe(1);
    expect(filtered.body.items[0].siteId.name).toBe('Test Site');

    const detail = await request(app).get(`/api/hazards/${filtered.body.items[0]._id}`);
    expect(detail.status).toBe(200);
    expect(detail.body.rationale).toBeDefined();
    expect(detail.body.imageId._id).toBe(String(image._id));
  });
});

describe('dashboard aggregations', () => {
  test('overview, distribution and trends compute from MongoDB pipelines', async () => {
    const site = await makeSite();
    const image = await MonitoringImage.create({
      siteId: site._id,
      fileHash: 'hash-3',
      mimetype: 'image/png',
      size: 10,
      status: 'Analyzed',
    });
    await makeHazard(site._id, image._id);

    const overview = await request(app).get('/api/dashboard/overview');
    expect(overview.status).toBe(200);
    expect(overview.body).toMatchObject({
      sites: 1,
      analyzedImages: 1,
      totalHazards: 1,
      openHazards: 1,
      critical: 1,
      high: 0,
      criticalHigh: 1,
    });

    const distribution = await request(app).get('/api/dashboard/risk-distribution');
    expect(distribution.status).toBe(200);
    expect(distribution.body.find((row) => row.level === 'Critical').count).toBe(1);

    const trends = await request(app).get('/api/dashboard/hazard-trends');
    expect(trends.status).toBe(200);
    expect(trends.body).toHaveLength(30);
    expect(trends.body.at(-1).critical).toBe(1);

    const categories = await request(app).get('/api/dashboard/category-distribution');
    expect(categories.status).toBe(200);
    expect(categories.body).toEqual([{ category: 'ppe', count: 1 }]);

    const summary = await request(app).get(`/api/dashboard/site-summary?siteId=${site._id}`);
    expect(summary.status).toBe(200);
    expect(summary.body.byRiskLevel.Critical).toBe(1);
    expect(summary.body.site.name).toBe('Test Site');
  });
});

describe('safety intelligence API', () => {
  test('worker creation validates the site and returns an empty safety history', async () => {
    const orphan = await request(app)
      .post('/api/safety/workers')
      .send({ siteId: new mongoose.Types.ObjectId(), code: 'W-1' });
    expect(orphan.status).toBe(404);

    const site = await makeSite();
    const created = await request(app)
      .post('/api/safety/workers')
      .send({ siteId: site._id, code: 'W-1', name: 'Ravi' });
    expect(created.status).toBe(201);

    const list = await request(app).get(`/api/safety/workers?siteId=${site._id}`);
    expect(list.status).toBe(200);
    expect(list.body[0].safetyHistory).toMatchObject({
      observations: 0,
      violations: 0,
      repeatViolations: 0,
      attention: false,
    });

    const noIdentity = await request(app)
      .post('/api/safety/workers')
      .send({ siteId: site._id, code: '  ', name: '  ' });
    expect(noIdentity.status).toBe(400);
  });

  test('assignment builds worker history and escalates repeated violations', async () => {
    const site = await makeSite();
    const image = await makeImage(site._id, 'safety-hash-1');
    const workerResponse = await request(app)
      .post('/api/safety/workers')
      .send({ siteId: site._id, code: 'W-REPEAT', name: 'Repeat Worker' });
    const worker = workerResponse.body;

    const assessments = [];
    for (let index = 0; index < 3; index += 1) {
      assessments.push(
        await makeAssessment({
          siteId: site._id,
          imageId: image._id,
          observationIndex: index,
        }),
      );
    }

    await SafetyAlert.create({
      siteId: site._id,
      imageId: image._id,
      assessmentId: assessments[0]._id,
      violationType: 'missing_vest',
      ppeType: 'vest',
      severity: 'High',
      title: 'vest safety violation',
      message: 'Safety Vest missing.',
      dedupeKey: `${site._id}:${assessments[0]._id}:missing_vest`,
      status: 'Open',
    });

    const first = await request(app)
      .patch(`/api/safety/assessments/${assessments[0]._id}/worker`)
      .send({ workerId: worker._id });
    expect(first.status).toBe(200);
    expect(first.body.assessment.workerId._id).toBe(String(worker._id));
    expect(first.body.assessment.repeatCount).toBe(1);
    expect(first.body.alerts[0].workerId).toBe(String(worker._id));

    const second = await request(app)
      .patch(`/api/safety/assessments/${assessments[1]._id}/worker`)
      .send({ workerId: worker._id });
    expect(second.body.assessment.violations[0].repeatCount).toBe(2);
    expect(second.body.assessment.severity).toBe('High');

    const third = await request(app)
      .patch(`/api/safety/assessments/${assessments[2]._id}/worker`)
      .send({ workerId: worker._id });
    expect(third.body.assessment.violations[0].repeatCount).toBe(3);
    // High escalates to Critical at the third occurrence.
    expect(third.body.assessment.violations[0].severity).toBe('Critical');
    expect(third.body.assessment.severity).toBe('Critical');

    const repeatAlert = await SafetyAlert.findOne({ violationType: 'repeat_missing_vest' });
    expect(repeatAlert).toBeTruthy();
    expect(repeatAlert.severity).toBe('Critical');

    const workers = await request(app).get(`/api/safety/workers?siteId=${site._id}`);
    expect(workers.body[0].safetyHistory).toMatchObject({
      observations: 3,
      violations: 3,
      repeatViolations: 2,
      attention: true,
    });

    const repeated = await request(app).get(
      `/api/safety/assessments?workerId=${worker._id}&repeated=true`,
    );
    expect(repeated.body.total).toBe(2);
  });

  test('a worker cannot be assigned across sites', async () => {
    const siteA = await makeSite({ name: 'Site A' });
    const siteB = await makeSite({ name: 'Site B' });
    const image = await makeImage(siteA._id, 'safety-hash-2');
    const assessment = await makeAssessment({ siteId: siteA._id, imageId: image._id });
    const worker = await request(app)
      .post('/api/safety/workers')
      .send({ siteId: siteB._id, code: 'W-B' });

    const response = await request(app)
      .patch(`/api/safety/assessments/${assessment._id}/worker`)
      .send({ workerId: worker.body._id });
    expect(response.status).toBe(400);
  });

  test('alert dedupe keys are unique and status transitions are stamped', async () => {
    const site = await makeSite();
    const image = await makeImage(site._id, 'safety-hash-3');
    const assessment = await makeAssessment({ siteId: site._id, imageId: image._id });
    const payload = {
      siteId: site._id,
      imageId: image._id,
      assessmentId: assessment._id,
      violationType: 'missing_vest',
      ppeType: 'vest',
      severity: 'High',
      title: 'vest safety violation',
      message: 'Safety Vest missing.',
      dedupeKey: `${site._id}:${assessment._id}:missing_vest`,
      status: 'Open',
    };
    const alert = await SafetyAlert.create(payload);
    await expect(SafetyAlert.create(payload)).rejects.toMatchObject({ code: 11000 });

    const acknowledged = await request(app)
      .patch(`/api/safety/alerts/${alert._id}/status`)
      .send({ status: 'Acknowledged', reviewedBy: 'Supervisor' });
    expect(acknowledged.status).toBe(200);
    expect(acknowledged.body.acknowledgedBy).toBe('Supervisor');
    expect(acknowledged.body.acknowledgedAt).toBeTruthy();

    const resolved = await request(app)
      .patch(`/api/safety/alerts/${alert._id}/status`)
      .send({ status: 'Resolved', reviewedBy: 'Supervisor' });
    expect(resolved.body.status).toBe('Resolved');
    expect(resolved.body.resolvedAt).toBeTruthy();

    const invalid = await request(app)
      .patch(`/api/safety/alerts/${alert._id}/status`)
      .send({ status: 'Banana' });
    expect(invalid.status).toBe(400);
  });

  test('safety analytics are computed from persisted assessments', async () => {
    const site = await makeSite();
    const image = await makeImage(site._id, 'safety-hash-4');
    await makeAssessment({ siteId: site._id, imageId: image._id, observationIndex: 0 });
    await makeAssessment({
      siteId: site._id,
      imageId: image._id,
      observationIndex: 1,
      violation: null,
    });
    await SafetyAlert.create({
      siteId: site._id,
      imageId: image._id,
      assessmentId: (await SafetyAssessment.findOne({ observationIndex: 0 }))._id,
      violationType: 'missing_vest',
      ppeType: 'vest',
      severity: 'High',
      title: 'vest safety violation',
      message: 'Safety Vest missing.',
      dedupeKey: 'analytics-alert',
      status: 'Open',
    });

    const overview = await request(app).get('/api/dashboard/safety-overview');
    expect(overview.status).toBe(200);
    expect(overview.body).toMatchObject({
      totalWorkers: 2,
      compliantWorkers: 1,
      nonCompliantWorkers: 1,
      violationWorkers: 1,
      complianceRate: 50,
      violations: 1,
      openAlerts: 1,
      criticalOpenAlerts: 0,
    });
    expect(overview.body.violationBreakdown).toEqual([{ ppeType: 'vest', count: 1 }]);
    expect(overview.body.alertsBySeverity.High).toBe(1);

    const daily = await request(app).get('/api/dashboard/safety-trends');
    expect(daily.body).toHaveLength(30);
    const today = new Date().toISOString().slice(0, 10);
    const todayRow = daily.body.find((row) => row.date === today);
    expect(todayRow).toMatchObject({ observations: 2, violations: 1, complianceRate: 50 });

    const weekly = await request(app).get('/api/dashboard/safety-trends?granularity=week&weeks=12');
    expect(weekly.body).toHaveLength(12);
    expect(weekly.body.every((row) => row.label.includes('-W'))).toBe(true);
    const thisWeek = weekly.body.at(-1);
    expect(thisWeek.observations).toBe(2);
  });

  test('assessment filters narrow by verification and severity', async () => {
    const site = await makeSite();
    const image = await makeImage(site._id, 'safety-hash-5');
    await makeAssessment({ siteId: site._id, imageId: image._id, observationIndex: 0 });
    await makeAssessment({
      siteId: site._id,
      imageId: image._id,
      observationIndex: 1,
      violation: null,
    });
    await makeAssessment({
      siteId: site._id,
      imageId: image._id,
      observationIndex: 2,
      violation: null,
      verified: false,
      unknownItems: ['gloves'],
    });

    const violations = await request(app).get('/api/safety/assessments?severity=High');
    expect(violations.body.total).toBe(1);

    const unverified = await request(app).get('/api/safety/assessments?verified=false');
    expect(unverified.body.total).toBe(1);

    const compliant = await request(app).get('/api/safety/assessments?compliant=true');
    expect(compliant.body.total).toBe(2);

    const analytics = await request(app).get('/api/dashboard/safety-overview');
    expect(analytics.body).toMatchObject({
      observations: 3,
      compliantWorkers: 2,
      unverifiedWorkers: 1,
      verifiedWorkers: 2,
      verifiedCoverage: 66.67,
      complianceRate: 66.67,
      verifiedComplianceRate: 50,
    });
  });
});

describe('compliance & insurance API', () => {
  async function seedComplianceSite() {
    const site = await makeSite({ name: 'Compliance Site' });
    const image = await makeImage(site._id, `compliance-${site._id}`);
    await makeHazard(site._id, image._id);
    const assessment = await makeAssessment({ siteId: site._id, imageId: image._id });
    await SafetyAlert.create({
      siteId: site._id,
      imageId: image._id,
      assessmentId: assessment._id,
      violationType: 'missing_vest',
      ppeType: 'vest',
      severity: 'High',
      title: 'vest safety violation',
      message: 'Safety Vest missing.',
      dedupeKey: `compliance-alert-${site._id}`,
      status: 'Open',
    });
    const incident = await request(app)
      .post('/api/compliance/incidents')
      .send({
        siteId: site._id,
        incidentType: 'Fall from height',
        severity: 'Critical',
        occurredAt: new Date().toISOString(),
        reportedBy: 'Supervisor',
        description: 'Worker slipped from a ladder; no injury recorded.',
      });
    expect(incident.status).toBe(201);
    return { site, image, assessment, incident: incident.body };
  }

  test('runs both agents, persists findings, and exposes the dashboard data', async () => {
    const { site } = await seedComplianceSite();

    const response = await request(app)
      .post('/api/compliance/assess')
      .send({ siteId: site._id, assessedBy: 'Tester' });

    expect(response.status).toBe(201);
    expect(response.body.checks).toHaveLength(19);
    expect(response.body.assessment.assessedBy).toBe('Tester');
    expect(response.body.assessment.complianceScore).toBeGreaterThanOrEqual(0);
    expect(response.body.assessment.openViolations).toBeGreaterThan(0);
    expect(response.body.insurance.riskScore).toBeGreaterThanOrEqual(0);
    expect(response.body.insurance.riskScore).toBeLessThanOrEqual(100);
    expect(response.body.insurance.factors).toHaveLength(5);

    const head = response.body.checks.find(
      (check) => check.requirementKey === 'high_visibility',
    );
    expect(head.status).toBe('Non-compliant');
    expect(head.violationStatus).toBe('Open');
    expect(head.evidence.some((item) => item.type === 'safety_alert')).toBe(true);
    expect(head.evidence.some((item) => item.type === 'safety_assessment')).toBe(true);

    const overview = await request(app).get(`/api/compliance/overview?siteId=${site._id}`);
    expect(overview.status).toBe(200);
    expect(overview.body.categories).toHaveLength(4);
    expect(overview.body.kpis.hasAssessment).toBe(true);
    expect(overview.body.kpis.openViolations).toBe(
      response.body.assessment.openViolations,
    );
    expect(overview.body.insurance._id).toBe(String(response.body.insurance._id));

    const filtered = await request(app).get(
      `/api/compliance/checks?siteId=${site._id}&status=Non-compliant`,
    );
    expect(filtered.status).toBe(200);
    expect(filtered.body.total).toBeGreaterThan(0);
    expect(filtered.body.items.every((check) => check.status === 'Non-compliant')).toBe(true);

    const requirements = await request(app).get('/api/compliance/requirements');
    expect(requirements.status).toBe(200);
    expect(requirements.body.rules).toHaveLength(19);
    expect(requirements.body.categories).toHaveLength(4);

    const stored = await request(app).get(
      `/api/compliance/assessments/${response.body.assessment._id}`,
    );
    expect(stored.status).toBe(200);
    expect(stored.body.checks).toHaveLength(19);
    expect(stored.body.insurance._id).toBe(String(response.body.insurance._id));

    const resolveTarget = response.body.checks.find(
      (check) => check.status === 'Non-compliant' && check.violationStatus === 'Open',
    );
    const resolved = await request(app)
      .patch(`/api/compliance/checks/${resolveTarget._id}/resolve`)
      .send({ resolvedBy: 'Tester', note: 'Corrective action recorded' });
    expect(resolved.status).toBe(200);
    expect(resolved.body.check.violationStatus).toBe('Resolved');
    expect(resolved.body.openViolations).toBe(
      response.body.assessment.openViolations - 1,
    );

    const compliantCheck = response.body.checks.find((check) => check.status === 'Compliant');
    const invalidResolve = await request(app)
      .patch(`/api/compliance/checks/${compliantCheck._id}/resolve`)
      .send({ resolvedBy: 'Tester' });
    expect(invalidResolve.status).toBe(400);

    // A re-assessment keeps a resolution when the evidence is unchanged.
    const second = await request(app)
      .post('/api/compliance/assess')
      .send({ siteId: site._id, assessedBy: 'Tester' });
    expect(second.status).toBe(201);
    const carried = second.body.checks.find(
      (check) => check.requirementKey === resolveTarget.requirementKey,
    );
    expect(carried.violationFingerprint).toBe(resolveTarget.violationFingerprint);
    expect(carried.violationStatus).toBe('Resolved');

    const history = await request(app).get(`/api/compliance/history?siteId=${site._id}`);
    expect(history.status).toBe(200);
    expect(history.body).toHaveLength(2);
    expect(history.body[0].insurance).toBeTruthy();

    const insurance = await request(app).get(
      `/api/compliance/insurance?siteId=${site._id}`,
    );
    expect(insurance.status).toBe(200);
    expect(insurance.body.riskLevel).toMatch(/Low|Medium|High/);
    expect(insurance.body.methodology).toMatch(/does not estimate/i);

    const report = await request(app)
      .get(`/api/compliance/report?siteId=${site._id}`)
      .buffer(true)
      .parse((response, callback) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      });
    expect(report.status).toBe(200);
    expect(report.headers['content-type']).toMatch(/application\/pdf/);
    expect(report.headers['content-disposition']).toMatch(
      /attachment; filename="compliance-report-.+-\d{4}-\d{2}-\d{2}\.pdf"/,
    );
    expect(Buffer.isBuffer(report.body)).toBe(true);
    expect(report.body.subarray(0, 5).toString()).toBe('%PDF-');
    expect(report.body.length).toBeGreaterThan(4000);

    const jsonReport = await request(app).get(
      `/api/compliance/report?siteId=${site._id}&format=json`,
    );
    expect(jsonReport.status).toBe(200);
    expect(jsonReport.body.assessment._id).toBe(String(second.body.assessment._id));

    const badFormat = await request(app).get(
      `/api/compliance/report?siteId=${site._id}&format=markdown`,
    );
    expect(badFormat.status).toBe(400);
  });

  test('incidents are validated, listed and closable', async () => {
    const site = await makeSite();

    const missingType = await request(app)
      .post('/api/compliance/incidents')
      .send({ siteId: site._id });
    expect(missingType.status).toBe(400);

    const badSeverity = await request(app)
      .post('/api/compliance/incidents')
      .send({ siteId: site._id, incidentType: 'Near miss', severity: 'Extreme' });
    expect(badSeverity.status).toBe(400);

    const created = await request(app)
      .post('/api/compliance/incidents')
      .send({
        siteId: site._id,
        incidentType: 'Near miss',
        severity: 'High',
        occurredAt: '2026-11-01',
        reportedBy: 'Supervisor',
        description: 'Material fell near a walkway.',
      });
    expect(created.status).toBe(201);
    expect(created.body.status).toBe('Open');

    const list = await request(app).get(`/api/compliance/incidents?siteId=${site._id}`);
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(1);

    const closed = await request(app)
      .patch(`/api/compliance/incidents/${created.body._id}`)
      .send({ status: 'Closed', closedBy: 'Supervisor' });
    expect(closed.status).toBe(200);
    expect(closed.body.status).toBe('Closed');
    expect(closed.body.closedAt).toBeTruthy();

    const invalidStatus = await request(app)
      .patch(`/api/compliance/incidents/${created.body._id}`)
      .send({ status: 'Banana' });
    expect(invalidStatus.status).toBe(400);
  });

  test('policy records are user-supplied and never estimated', async () => {
    const site = await makeSite();

    const invalid = await request(app)
      .put('/api/compliance/policy')
      .send({ siteId: site._id, coverageLimit: -1 });
    expect(invalid.status).toBe(400);

    const saved = await request(app)
      .put('/api/compliance/policy')
      .send({
        siteId: site._id,
        insurer: 'SafeBuild Insurance',
        policyNumber: 'POL-1',
        coverageLimit: 5000000,
        currency: 'INR',
        validFrom: '2026-01-01',
        validTo: '2027-01-01',
        notes: 'Contractor all-risk policy.',
      });
    expect(saved.status).toBe(200);
    expect(saved.body.coverageLimit).toBe(5000000);

    const fetched = await request(app).get(`/api/compliance/policy?siteId=${site._id}`);
    expect(fetched.status).toBe(200);
    expect(fetched.body.insurer).toBe('SafeBuild Insurance');

    const updated = await request(app)
      .put('/api/compliance/policy')
      .send({ siteId: site._id, insurer: 'SafeBuild Insurance', coverageLimit: 6000000 });
    expect(updated.status).toBe(200);
    expect(updated.body.coverageLimit).toBe(6000000);

    // A second upsert must not create a duplicate policy.
    expect(await InsurancePolicy.countDocuments({ siteId: site._id })).toBe(1);
  });

  test('supports adding and updating multiple policies for a site', async () => {
    const site = await makeSite();
    const first = await request(app)
      .post('/api/compliance/policies')
      .send({
        siteId: site._id,
        insurer: 'Current Insurer',
        policyNumber: 'POL-CURRENT',
        validTo: '2027-01-01',
      });
    const second = await request(app)
      .post('/api/compliance/policies')
      .send({
        siteId: site._id,
        insurer: 'Renewal Insurer',
        policyNumber: 'POL-RENEWAL',
        validTo: '2030-01-01',
      });

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(await InsurancePolicy.countDocuments({ siteId: site._id })).toBe(2);

    const updated = await request(app)
      .patch(`/api/compliance/policies/${second.body._id}`)
      .send({ siteId: site._id, insurer: 'Updated Renewal Insurer' });
    expect(updated.status).toBe(200);
    expect(updated.body.insurer).toBe('Updated Renewal Insurer');
    expect(updated.body.policyNumber).toBe('POL-RENEWAL');

    const listed = await request(app).get(
      `/api/compliance/policies?siteId=${site._id}`,
    );
    expect(listed.status).toBe(200);
    expect(listed.body).toHaveLength(2);

    const overview = await request(app).get(
      `/api/compliance/overview?siteId=${site._id}`,
    );
    expect(overview.status).toBe(200);
    expect(overview.body.policies).toHaveLength(2);
    expect(overview.body.primaryPolicyId).toBe(second.body._id);
  });

  test('policy routes validate dates, prevent duplicates and support deletion', async () => {
    const site = await makeSite();

    const badDates = await request(app)
      .post('/api/compliance/policies')
      .send({
        siteId: site._id,
        insurer: 'Date Check Insurance',
        policyNumber: 'DATE-1',
        validFrom: '2027-01-01',
        validTo: '2026-01-01',
      });
    expect(badDates.status).toBe(400);

    const created = await request(app)
      .post('/api/compliance/policies')
      .send({
        siteId: site._id,
        insurer: 'Duplicate Check Insurance',
        policyNumber: 'DUP-1',
        validFrom: '2026-01-01',
        validTo: '2027-01-01',
      });
    expect(created.status).toBe(201);

    const duplicate = await request(app)
      .post('/api/compliance/policies')
      .send({
        siteId: site._id,
        insurer: 'Another Insurer',
        policyNumber: 'dup-1',
        validTo: '2028-01-01',
      });
    expect(duplicate.status).toBe(409);

    const badPatch = await request(app)
      .patch(`/api/compliance/policies/${created.body._id}`)
      .send({ siteId: site._id, validTo: '2025-01-01' });
    expect(badPatch.status).toBe(400);

    const removed = await request(app)
      .delete(`/api/compliance/policies/${created.body._id}`)
      .query({ siteId: site._id });
    expect(removed.status).toBe(200);
    expect(await InsurancePolicy.countDocuments({ siteId: site._id })).toBe(0);
  });

  test('insurance document endpoints scope access to the site and validate PDFs', async () => {
    const site = await makeSite();

    const listed = await request(app).get(`/api/compliance/documents?siteId=${site._id}`);
    expect(listed.status).toBe(200);
    expect(listed.body).toEqual([]);

    const fake = await request(app)
      .post('/api/compliance/documents')
      .field('siteId', site._id)
      .attach('document', Buffer.from('not a pdf'), {
        filename: 'fake.pdf',
        contentType: 'application/pdf',
      });
    expect(fake.status).toBe(400);

    const unknown = await request(app)
      .get(`/api/compliance/documents/${new mongoose.Types.ObjectId()}?siteId=${site._id}`);
    expect(unknown.status).toBe(404);

    const noSite = await request(app).get('/api/compliance/documents');
    expect(noSite.status).toBe(400);
  });

  test('assessment snapshot records the selected policy and every confirmed policy', async () => {
    const site = await makeSite();
    const active = await request(app)
      .post('/api/compliance/policies')
      .send({
        siteId: site._id,
        insurer: 'Active Insurer',
        policyNumber: 'ACTIVE-1',
        validFrom: '2020-01-01',
        validTo: '2099-01-01',
      });
    await request(app)
      .post('/api/compliance/policies')
      .send({
        siteId: site._id,
        insurer: 'Expired Insurer',
        policyNumber: 'EXPIRED-1',
        validFrom: '2018-01-01',
        validTo: '2019-01-01',
      });

    const assessed = await request(app)
      .post('/api/compliance/assess')
      .send({ siteId: site._id });
    expect(assessed.status).toBe(201);

    const overview = await request(app).get(
      `/api/compliance/overview?siteId=${site._id}`,
    );
    expect(overview.status).toBe(200);
    expect(String(overview.body.insurance.policyId)).toBe(String(active.body._id));
    expect(overview.body.insurance.coverage.policies).toHaveLength(2);
    expect(overview.body.insurance.coverage.counts).toMatchObject({
      total: 2,
      active: 1,
      expired: 1,
    });
    expect(overview.body.primaryPolicyId).toBe(active.body._id);
  });

  test('assessment endpoints validate site and assessment identifiers', async () => {
    const site = await makeSite();

    const noSite = await request(app).post('/api/compliance/assess').send({});
    expect(noSite.status).toBe(400);

    const unknownSite = await request(app)
      .post('/api/compliance/assess')
      .send({ siteId: new mongoose.Types.ObjectId() });
    expect(unknownSite.status).toBe(404);

    const badOverview = await request(app).get('/api/compliance/overview?siteId=nope');
    expect(badOverview.status).toBe(400);

    const noReport = await request(app).get(`/api/compliance/report?siteId=${site._id}`);
    expect(noReport.status).toBe(400);

    const badAssessment = await request(app).get(
      `/api/compliance/checks?siteId=${site._id}&assessmentId=nope`,
    );
    expect(badAssessment.status).toBe(400);
  });
});

describe('cascade delete', () => {
  test('deleting a site removes its images, hazards and safety data', async () => {
    const site = await makeSite();
    const image = await MonitoringImage.create({
      siteId: site._id,
      fileHash: 'hash-4',
      mimetype: 'image/png',
      size: 10,
      status: 'Analyzed',
    });
    await makeHazard(site._id, image._id);
    await makeAssessment({ siteId: site._id, imageId: image._id });
    await Worker.create({ siteId: site._id, code: 'W-DELETE' });
    await SafetyAlert.create({
      siteId: site._id,
      imageId: image._id,
      assessmentId: (await SafetyAssessment.findOne({ siteId: site._id }))._id,
      violationType: 'missing_vest',
      ppeType: 'vest',
      severity: 'High',
      title: 'vest safety violation',
      message: 'Safety Vest missing.',
      dedupeKey: 'cascade-alert',
      status: 'Open',
    });
    await request(app)
      .post('/api/compliance/incidents')
      .send({
        siteId: site._id,
        incidentType: 'Near miss',
        severity: 'Medium',
        reportedBy: 'Supervisor',
        description: 'Material fell near a walkway.',
      });
    await request(app)
      .put('/api/compliance/policy')
      .send({ siteId: site._id, insurer: 'SafeBuild Insurance', coverageLimit: 1000000 });
    await request(app).post('/api/compliance/assess').send({ siteId: site._id });

    const response = await request(app).delete(`/api/sites/${site._id}`);
    expect(response.status).toBe(200);
    expect(response.body.deleted).toBe(true);

    expect(await Site.countDocuments()).toBe(0);
    expect(await MonitoringImage.countDocuments()).toBe(0);
    expect(await Hazard.countDocuments()).toBe(0);
    expect(await SafetyAssessment.countDocuments()).toBe(0);
    expect(await SafetyAlert.countDocuments()).toBe(0);
    expect(await Worker.countDocuments()).toBe(0);
    expect(await Incident.countDocuments()).toBe(0);
    expect(await InsurancePolicy.countDocuments()).toBe(0);
    expect(await ComplianceAssessment.countDocuments()).toBe(0);
    expect(await ComplianceCheck.countDocuments()).toBe(0);
    expect(await InsuranceCase.countDocuments()).toBe(0);
  });
});
