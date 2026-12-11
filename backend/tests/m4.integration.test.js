/**
 * Milestone 4 API integration tests.
 *
 * Uses a dedicated isolated database so it can run alongside the M1–M3 suite.
 */
import 'dotenv/config';

process.env.NODE_ENV = 'test';
process.env.CORS_ORIGIN = '*';
process.env.UPLOAD_RATE_MAX = '1000';
process.env.WORKFLOW_RATE_MAX = '1000';

function testDatabaseUri(uri) {
  const match = uri.match(/^(mongodb(?:\+srv)?:\/\/[^/]+)(?:\/([^?]*))?(\?.*)?$/);
  if (!match) {
    throw new Error(`Unsupported MongoDB URI format: ${uri.replace(/\/\/.*@/, '//***@')}`);
  }
  return `${match[1]}/construction_risk_m4_test${match[3] || ''}`;
}

const baseUri = process.env.MONGODB_URI_TEST
  ? testDatabaseUri(process.env.MONGODB_URI_TEST)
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

import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import request from 'supertest';
import mongoose from 'mongoose';

const { createApp } = await import('../src/app.js');
const { default: Site } = await import('../src/models/Site.js');
const { default: MonitoringImage } = await import('../src/models/MonitoringImage.js');
const { default: Hazard } = await import('../src/models/Hazard.js');
const { default: SafetyAssessment } = await import('../src/models/SafetyAssessment.js');
const { default: SafetyAlert } = await import('../src/models/SafetyAlert.js');
const { default: Incident } = await import('../src/models/Incident.js');
const { default: InsurancePolicy } = await import('../src/models/InsurancePolicy.js');
const { default: ComplianceAssessment } = await import('../src/models/ComplianceAssessment.js');
const { default: ComplianceCheck } = await import('../src/models/ComplianceCheck.js');
const { default: InsuranceCase } = await import('../src/models/InsuranceCase.js');
const { default: ProjectIntelligence } = await import('../src/models/ProjectIntelligence.js');
const { default: ProjectReport } = await import('../src/models/ProjectReport.js');
const { default: ExecutiveAlert } = await import('../src/models/ExecutiveAlert.js');
const { default: WorkflowRun } = await import('../src/models/WorkflowRun.js');

const app = createApp();

async function makeSite(overrides = {}) {
  const response = await request(app)
    .post('/api/sites')
    .send({ name: 'Project Alpha', location: 'Hyderabad', ...overrides });
  return response.body;
}

async function seedM3Evidence(siteId) {
  const image = await MonitoringImage.create({
    siteId,
    fileHash: `hash-${Date.now()}-${Math.random()}`,
    mimetype: 'image/png',
    size: 10,
    status: 'Analyzed',
    analyzedAt: new Date(),
  });

  const hazard = await Hazard.create({
    siteId,
    imageId: image._id,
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
    detectedAt: new Date(),
  });

  const assessment = await SafetyAssessment.create({
    siteId,
    imageId: image._id,
    observationIndex: 0,
    compliant: false,
    verified: true,
    rulesVersion: 'm2-safety-rules-v2',
    requiredPpe: ['helmet', 'vest', 'gloves', 'boots', 'goggles'],
    compliantItems: ['vest'],
    missingItems: ['helmet'],
    unknownItems: [],
    violations: [
      {
        ppeType: 'helmet',
        type: 'missing_helmet',
        severity: 'Critical',
        baseSeverity: 'High',
        confidence: 0.92,
        repeatCount: 2,
        description: 'Helmet missing.',
      },
    ],
    severity: 'Critical',
    repeatCount: 2,
  });

  await SafetyAlert.create({
    siteId,
    imageId: image._id,
    assessmentId: assessment._id,
    violationType: 'missing_helmet',
    ppeType: 'helmet',
    severity: 'Critical',
    title: 'helmet safety violation',
    message: 'Helmet missing or not worn.',
    dedupeKey: `m4-alert-${siteId}`,
    status: 'Open',
    occurrences: 2,
    firstSeenAt: new Date(),
    lastSeenAt: new Date(),
  });

  await Incident.create({
    siteId,
    incidentType: 'Near miss',
    severity: 'High',
    description: 'Material fell near a walkway.',
    occurredAt: new Date(),
    status: 'Open',
    reportedBy: 'Supervisor',
  });

  await InsurancePolicy.create({
    siteId,
    insurer: 'SafeBuild Insurance',
    policyName: "Contractor's All Risk",
    policyNumber: 'POL-M4-1',
    coverageLimit: 5000000,
    currency: 'INR',
    validFrom: new Date('2026-01-01'),
    validTo: new Date('2027-12-31'),
    verificationStatus: 'Confirmed',
  });

  return { image, hazard, assessment };
}

beforeAll(async () => {
  await mongoose.connect(process.env.MONGODB_URI, { serverSelectionTimeoutMS: 8000 });
  await Promise.all([
    Site.init(),
    MonitoringImage.init(),
    Hazard.init(),
    SafetyAssessment.init(),
    SafetyAlert.init(),
    Incident.init(),
    InsurancePolicy.init(),
    ComplianceAssessment.init(),
    ComplianceCheck.init(),
    InsuranceCase.init(),
    ProjectIntelligence.init(),
    ProjectReport.init(),
    ExecutiveAlert.init(),
    WorkflowRun.init(),
  ]);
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
    Incident.deleteMany({}),
    InsurancePolicy.deleteMany({}),
    ComplianceAssessment.deleteMany({}),
    ComplianceCheck.deleteMany({}),
    InsuranceCase.deleteMany({}),
    ProjectIntelligence.deleteMany({}),
    ProjectReport.deleteMany({}),
    ExecutiveAlert.deleteMany({}),
    WorkflowRun.deleteMany({}),
  ]);
});

describe('M4 end-to-end orchestration', () => {
  test('runs M3, intelligence, alerts and reporting in one workflow', async () => {
    const site = await makeSite();
    await seedM3Evidence(site._id);

    const response = await request(app)
      .post('/api/executive/orchestrate')
      .send({ siteId: site._id, requestedBy: 'M4 Test Supervisor' });

    expect(response.status).toBe(201);
    const { workflow, intelligence, reports, alerts } = response.body;
    expect(workflow.status).toBe('Completed');
    expect(workflow.steps).toHaveLength(6);
    expect(workflow.steps.every((step) => step.status === 'Completed')).toBe(true);
    expect(workflow.durationMs).toBeGreaterThanOrEqual(0);
    expect(workflow.requestedBy).toBe('M4 Test Supervisor');

    expect(intelligence.projectRiskScore).toBeGreaterThanOrEqual(0);
    expect(intelligence.projectRiskScore).toBeLessThanOrEqual(100);
    expect(intelligence.components).toHaveLength(4);
    expect(intelligence.topRisks.length).toBeGreaterThan(0);
    expect(intelligence.recommendations.length).toBeGreaterThan(0);
    expect(intelligence.forecast.horizonDays).toBe(7);

    expect(reports).toHaveLength(4);
    expect(reports.map((report) => report.reportType).sort()).toEqual([
      'audit',
      'daily',
      'executive',
      'health',
    ]);
    expect(alerts.total).toBeGreaterThan(0);

    expect(await ComplianceAssessment.countDocuments({ siteId: site._id })).toBe(1);
    expect(await ComplianceCheck.countDocuments({ siteId: site._id })).toBe(19);
    expect(await InsuranceCase.countDocuments({ siteId: site._id })).toBe(1);
    expect(await ProjectIntelligence.countDocuments({ siteId: site._id })).toBe(1);
    expect(await ProjectReport.countDocuments({ siteId: site._id })).toBe(4);
    expect(await ExecutiveAlert.countDocuments({ siteId: site._id })).toBeGreaterThan(0);
    expect(await WorkflowRun.countDocuments({ siteId: site._id })).toBe(1);
  });

  test('is idempotent for the same idempotency key', async () => {
    const site = await makeSite();
    await seedM3Evidence(site._id);

    const first = await request(app)
      .post('/api/executive/orchestrate')
      .send({ siteId: site._id, idempotencyKey: 'm4-idem-1' });
    expect(first.status).toBe(201);

    const second = await request(app)
      .post('/api/executive/orchestrate')
      .send({ siteId: site._id, idempotencyKey: 'm4-idem-1' });
    expect(second.status).toBe(200);
    expect(second.body.duplicated).toBe(true);
    expect(second.body.workflow._id).toBe(first.body.workflow._id);
    expect(await WorkflowRun.countDocuments({ siteId: site._id })).toBe(1);
    expect(await ProjectReport.countDocuments({ siteId: site._id })).toBe(4);
  });

  test('auto-resolves a cleared project alert instead of leaving it open', async () => {
    const { refreshExecutiveAlerts } = await import('../src/services/executiveAlerts.js');
    const site = await makeSite();
    const base = {
      projectRiskLevel: 'Low',
      projectRiskScore: 20,
      dataCompleteness: 100,
      recommendations: [],
      topRisks: [],
      patterns: [],
      forecast: { incidentLikelihood: 'Low' },
      counts: { insurance: { score: null } },
    };

    const withViolation = await refreshExecutiveAlerts(site._id, {
      ...base,
      _id: new mongoose.Types.ObjectId(),
      counts: { compliance: { openViolations: 2, score: 50 }, insurance: { score: null } },
    });
    expect(withViolation.created).toBe(1);

    const cleared = await refreshExecutiveAlerts(site._id, {
      ...base,
      _id: new mongoose.Types.ObjectId(),
      counts: { compliance: { openViolations: 0, score: 100 }, insurance: { score: null } },
    });
    expect(cleared.autoResolved).toBe(1);

    const alert = await ExecutiveAlert.findOne({ siteId: site._id });
    expect(alert.status).toBe('Resolved');
    expect(alert.resolvedBy).toBe('System');
  });

  test('exposes the consolidated executive overview and agent status', async () => {
    const site = await makeSite();
    await seedM3Evidence(site._id);
    await request(app)
      .post('/api/executive/orchestrate')
      .send({ siteId: site._id });

    const response = await request(app).get(
      `/api/executive/overview?siteId=${site._id}`,
    );
    expect(response.status).toBe(200);
    const body = response.body;
    expect(body.hasIntelligence).toBe(true);
    expect(body.kpis.projectRiskScore).toBeGreaterThanOrEqual(0);
    expect(body.kpis.openHazards).toBeGreaterThan(0);
    expect(body.kpis.complianceScore).not.toBeUndefined();
    expect(body.agents.map((agent) => agent.key)).toEqual(
      expect.arrayContaining([
        'siteRisk',
        'safety',
        'compliance',
        'insurance',
        'reporting',
        'orchestration',
      ]),
    );
    expect(body.modules.map((module) => module.key)).toEqual(
      expect.arrayContaining(['risk', 'safety', 'compliance', 'insurance', 'executive']),
    );
    expect(body.reports.filter(Boolean)).toHaveLength(4);
    expect(body.latestWorkflow.status).toBe('Completed');
    expect(body.recommendations.length).toBeGreaterThan(0);
    expect(body.activity.length).toBeGreaterThan(0);
  });

  test('produces intelligence, alerts and downloadable reports', async () => {
    const site = await makeSite();
    await seedM3Evidence(site._id);
    await request(app)
      .post('/api/executive/orchestrate')
      .send({ siteId: site._id });

    const intelligenceOverview = await request(app).get(
      `/api/intelligence/overview?siteId=${site._id}`,
    );
    expect(intelligenceOverview.status).toBe(200);
    expect(intelligenceOverview.body.intelligence.projectRiskScore).toBeGreaterThanOrEqual(0);
    expect(intelligenceOverview.body.history).toHaveLength(1);

    const list = await request(app).get(`/api/reports?siteId=${site._id}`);
    expect(list.status).toBe(200);
    expect(list.body.total).toBe(4);

    const latest = await request(app).get(`/api/reports/latest?siteId=${site._id}`);
    expect(latest.status).toBe(200);
    expect(latest.body.reports.filter(Boolean)).toHaveLength(4);

    const reportId = list.body.items[0]._id;
    const detail = await request(app).get(`/api/reports/${reportId}`);
    expect(detail.status).toBe(200);
    expect(detail.body.report.sections.length).toBeGreaterThan(0);
    expect(detail.body.site._id).toBe(site._id);

    const pdf = await request(app).get(`/api/reports/${reportId}/pdf`);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toMatch(/application\/pdf/);
    expect(pdf.headers['content-disposition']).toMatch(/filename=".*\.pdf"/);
    expect(pdf.body.slice(0, 5).toString()).toBe('%PDF-');
    expect(pdf.body.length).toBeGreaterThan(3000);

    const alerts = await request(app).get(`/api/executive/alerts?siteId=${site._id}`);
    expect(alerts.status).toBe(200);
    expect(alerts.body.total).toBeGreaterThan(0);
    const alertId = alerts.body.items[0]._id;

    const acknowledged = await request(app)
      .patch(`/api/executive/alerts/${alertId}/status`)
      .send({ status: 'Acknowledged', reviewedBy: 'M4 Test Supervisor' });
    expect(acknowledged.status).toBe(200);
    expect(acknowledged.body.status).toBe('Acknowledged');
    expect(acknowledged.body.acknowledgedAt).toBeTruthy();

    const resolved = await request(app)
      .patch(`/api/executive/alerts/${alertId}/status`)
      .send({ status: 'Resolved', reviewedBy: 'M4 Test Supervisor' });
    expect(resolved.body.status).toBe('Resolved');
    expect(resolved.body.resolvedAt).toBeTruthy();
  });

  test('supports direct intelligence and report generation endpoints', async () => {
    const site = await makeSite();
    await seedM3Evidence(site._id);

    const intelligence = await request(app)
      .post('/api/intelligence/assess')
      .send({ siteId: site._id, generatedBy: 'M4 Test' });
    expect(intelligence.status).toBe(201);
    expect(intelligence.body.intelligence.projectRiskScore).toBeGreaterThanOrEqual(0);
    expect(intelligence.body.alerts.total).toBeGreaterThan(0);

    const reports = await request(app)
      .post('/api/reports/generate')
      .send({ siteId: site._id, reportTypes: ['executive'], generatedBy: 'M4 Test' });
    expect(reports.status).toBe(201);
    expect(reports.body.reports).toHaveLength(1);
    expect(reports.body.reports[0].reportType).toBe('executive');
  });

  test('reports deployment status with M4 components', async () => {
    const response = await request(app).get('/api/executive/deployment');
    expect([200, 503]).toContain(response.status);
    expect(response.body.versions.engine).toBe('m4-intelligence-v1');
    expect(response.body.checks.map((check) => check.key)).toEqual(
      expect.arrayContaining(['database', 'intelligence', 'reporting', 'orchestration']),
    );
    expect(response.body.counts).toHaveProperty('intelligenceRuns');
  });

  test('validates identifiers and rejects unknown report types', async () => {
    const noSite = await request(app).post('/api/executive/orchestrate').send({});
    expect(noSite.status).toBe(400);

    const badSite = await request(app)
      .get('/api/executive/overview?siteId=nope');
    expect(badSite.status).toBe(400);

    const missingSite = await request(app).get(
      `/api/executive/overview?siteId=${new mongoose.Types.ObjectId()}`,
    );
    expect(missingSite.status).toBe(404);

    const site = await makeSite();
    const badType = await request(app)
      .get(`/api/reports?siteId=${site._id}&reportType=unknown`);
    expect(badType.status).toBe(400);
  });

  test('site deletion cascades through every M4 collection', async () => {
    const site = await makeSite();
    await seedM3Evidence(site._id);
    await request(app)
      .post('/api/executive/orchestrate')
      .send({ siteId: site._id });

    expect(await ProjectIntelligence.countDocuments({ siteId: site._id })).toBe(1);
    expect(await ProjectReport.countDocuments({ siteId: site._id })).toBe(4);
    expect(await ExecutiveAlert.countDocuments({ siteId: site._id })).toBeGreaterThan(0);
    expect(await WorkflowRun.countDocuments({ siteId: site._id })).toBe(1);

    const deleted = await request(app).delete(`/api/sites/${site._id}`);
    expect(deleted.status).toBe(200);

    expect(await ProjectIntelligence.countDocuments({ siteId: site._id })).toBe(0);
    expect(await ProjectReport.countDocuments({ siteId: site._id })).toBe(0);
    expect(await ExecutiveAlert.countDocuments({ siteId: site._id })).toBe(0);
    expect(await WorkflowRun.countDocuments({ siteId: site._id })).toBe(0);
  });
});
