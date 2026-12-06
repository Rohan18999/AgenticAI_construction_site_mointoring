import { describe, expect, test } from 'vitest';
import { runInsuranceAgent, INSURANCE_METHODOLOGY } from '../src/agents/insuranceAgent.js';

const NOW = new Date('2026-12-02T10:00:00.000Z');
const site = { _id: 'site-1', name: 'Test Site' };

function hazard(overrides = {}) {
  return {
    _id: overrides._id || 'hazard-1',
    hazardType: 'Exposed Electrical Wiring',
    category: 'electrical',
    className: 'exposed_wires',
    detectionConfidence: 0.91,
    riskLevel: 'Critical',
    status: 'Open',
    detectedAt: '2026-12-01T09:00:00.000Z',
    ...overrides,
  };
}

function incident(overrides = {}) {
  return {
    _id: overrides._id || 'incident-1',
    incidentType: 'Fall from height',
    severity: 'Critical',
    status: 'Open',
    description: 'Worker fell from a ladder.',
    reportedBy: 'Supervisor',
    occurredAt: '2026-12-01T08:00:00.000Z',
    ...overrides,
  };
}

function assessment(overrides = {}) {
  return {
    _id: overrides._id || 'assessment-1',
    compliant: false,
    severity: 'High',
    missingItems: ['vest'],
    violations: [
      { ppeType: 'vest', type: 'missing_vest', severity: 'High', repeatCount: 2 },
    ],
    createdAt: '2026-12-01T09:00:00.000Z',
    ...overrides,
  };
}

function complianceSummary({ nonCompliant = 4, pending = 2, compliant = 2, applicable = 8 } = {}) {
  return {
    summary: {
      complianceScore: 33.3,
      auditReadiness: 75,
      counts: { nonCompliant, pending, compliant, applicable },
      weights: {
        applicable,
        verified: nonCompliant + compliant,
        compliant,
        nonCompliant,
        pending,
      },
    },
    checks: [],
  };
}

describe('insurance agent', () => {
  test('high-risk evidence produces a high, explainable exposure score', () => {
    const result = runInsuranceAgent(
      {
        site,
        hazards: [
          hazard(),
          hazard({ _id: 'hazard-2', riskLevel: 'High' }),
          hazard({ _id: 'hazard-3', riskLevel: 'Medium', className: 'debris' }),
        ],
        assessments: [assessment(), assessment({ _id: 'assessment-2' })],
        alerts: [
          {
            _id: 'alert-1',
            ppeType: 'vest',
            title: 'vest safety violation',
            severity: 'High',
            status: 'Open',
          },
        ],
        incidents: [incident(), incident({ _id: 'incident-2', severity: 'High' })],
        policy: {
          _id: 'policy-1',
          insurer: 'SafeBuild Insurance',
          policyNumber: 'POL-1',
          validFrom: '2024-01-01T00:00:00.000Z',
          validTo: '2025-01-01T00:00:00.000Z',
        },
      },
      complianceSummary(),
      { now: NOW },
    );

    expect(result.riskScore).toBeGreaterThanOrEqual(70);
    expect(result.riskLevel).toBe('High');
    expect(result.claimRisk).toBe('High');
    expect(result.severity).toBe('Critical');
    expect(result.factors).toHaveLength(5);
    expect(result.factors.reduce((sum, factor) => sum + factor.weight, 0)).toBe(100);
    expect(result.factors.reduce((sum, factor) => sum + factor.weighted, 0)).toBeCloseTo(
      result.riskScore,
      0,
    );
    expect(result.recommendations.join(' ')).toMatch(/High\/Critical hazard/i);
    expect(result.recommendations.join(' ')).toMatch(/incident/i);
    expect(result.coverage.status).toBe('Expired');
    expect(result.methodology).toBe(INSURANCE_METHODOLOGY);
    // No invented monetary value: the policy did not record a limit.
    expect(result.coverage.coverageLimit).toBeNull();
  });

  test('a clean site with a current policy scores low', () => {
    const result = runInsuranceAgent(
      {
        site,
        hazards: [],
        assessments: [],
        alerts: [],
        incidents: [],
        policy: {
          _id: 'policy-1',
          insurer: 'SafeBuild Insurance',
          policyNumber: 'POL-1',
          validFrom: '2026-01-01T00:00:00.000Z',
          validTo: '2027-01-01T00:00:00.000Z',
        },
      },
      { summary: { complianceScore: null, auditReadiness: 0, counts: { applicable: 0 }, weights: { applicable: 0, verified: 0, compliant: 0, nonCompliant: 0, pending: 0 } }, checks: [] },
      { now: NOW },
    );

    expect(result.riskScore).toBe(0);
    expect(result.riskLevel).toBe('Low');
    expect(result.claimRisk).toBe('Low');
    expect(result.coverage.status).toBe('Current');
    expect(result.dataGaps.length).toBeGreaterThan(0);
    expect(result.recommendations.join(' ')).toMatch(/maintain/i);
  });

  test('a missing policy is flagged as an evidence gap, never assumed', () => {
    const result = runInsuranceAgent(
      {
        site,
        hazards: [hazard({ riskLevel: 'High' })],
        assessments: [assessment({ compliant: true, violations: [] })],
        alerts: [],
        incidents: [],
        policy: null,
      },
      complianceSummary({ nonCompliant: 1, pending: 1, compliant: 1, applicable: 3 }),
      { now: NOW },
    );

    expect(result.coverage.status).toBe('Not on file');
    expect(result.coverage.coverageLimit).toBeNull();
    expect(result.factors.find((factor) => factor.key === 'coverage').score).toBe(35);
    expect(result.recommendations.join(' ')).toMatch(/policy details/i);
    expect(result.dataGaps.join(' ')).toMatch(/policy/i);
  });

  test('incident summary counts severity and recency', () => {
    const result = runInsuranceAgent(
      {
        site,
        hazards: [],
        assessments: [],
        alerts: [],
        incidents: [
          incident({ severity: 'Low', status: 'Closed', occurredAt: '2025-01-01T00:00:00.000Z' }),
          incident({ _id: 'incident-2', severity: 'High' }),
          incident({ _id: 'incident-3', severity: 'High' }),
        ],
        policy: null,
      },
      complianceSummary({ nonCompliant: 0, pending: 0, compliant: 0, applicable: 0 }),
      { now: NOW },
    );

    expect(result.incidentSummary).toMatchObject({
      count: 3,
      openCount: 2,
      recentCount: 2,
      highestSeverity: 'High',
    });
    expect(result.incidentSummary.bySeverity.High).toBe(2);
    expect(result.incidentSummary.bySeverity.Low).toBe(1);
    expect(result.documentation.some((item) => item.type === 'incident')).toBe(true);
  });

  test('evaluates every confirmed policy and flags expired records', () => {
    const result = runInsuranceAgent(
      {
        site,
        hazards: [],
        assessments: [],
        alerts: [],
        incidents: [],
        policies: [
          {
            _id: 'policy-active',
            insurer: 'Current Insurer',
            policyNumber: 'POL-ACTIVE',
            policyType: 'Contractor All Risk',
            validFrom: '2026-01-01T00:00:00.000Z',
            validTo: '2027-01-01T00:00:00.000Z',
            verificationStatus: 'Confirmed',
          },
          {
            _id: 'policy-expired',
            insurer: 'Old Insurer',
            policyNumber: 'POL-OLD',
            validFrom: '2024-01-01T00:00:00.000Z',
            validTo: '2025-01-01T00:00:00.000Z',
            verificationStatus: 'Confirmed',
          },
          {
            _id: 'policy-upcoming',
            insurer: 'Renewal Insurer',
            policyNumber: 'POL-NEW',
            validFrom: '2027-02-01T00:00:00.000Z',
            validTo: '2028-02-01T00:00:00.000Z',
            verificationStatus: 'Confirmed',
          },
        ],
        policy: null,
      },
      complianceSummary({ nonCompliant: 0, pending: 0, compliant: 0, applicable: 0 }),
      { now: NOW },
    );

    expect(result.coverage.status).toBe('Current');
    expect(result.coverage.counts).toMatchObject({
      total: 3,
      active: 1,
      upcoming: 1,
      expired: 1,
      incomplete: 0,
      unreviewed: 0,
    });
    expect(result.coverage.policies).toHaveLength(3);
    expect(result.coverage.policies.map((policy) => policy.status)).toEqual([
      'Active',
      'Expired',
      'Upcoming',
    ]);
    expect(result.recommendations.join(' ')).toMatch(/expired policy record/i);
    expect(result.dataGaps.join(' ')).toMatch(/expired/i);
  });

  test('treats the stated expiry day as still active', () => {
    const result = runInsuranceAgent(
      {
        site,
        hazards: [],
        assessments: [],
        alerts: [],
        incidents: [],
        policies: [
          {
            _id: 'policy-last-day',
            insurer: 'Expiry Day Insurance',
            policyNumber: 'POL-TODAY',
            validFrom: '2026-01-01T00:00:00.000Z',
            validTo: '2026-12-02T00:00:00.000Z',
            verificationStatus: 'Confirmed',
          },
        ],
        policy: null,
      },
      complianceSummary({ nonCompliant: 0, pending: 0, compliant: 0, applicable: 0 }),
      { now: NOW },
    );

    expect(result.coverage.status).toBe('Current');
    expect(result.coverage.counts.active).toBe(1);
    expect(result.coverage.counts.expired).toBe(0);
    expect(result.coverage.policies[0].status).toBe('Active');
  });

  test('unreviewed extraction is never counted as verified cover', () => {
    const result = runInsuranceAgent(
      {
        site,
        hazards: [],
        assessments: [],
        alerts: [],
        incidents: [],
        policies: [
          {
            _id: 'policy-pending',
            insurer: 'Awaiting Review Insurance',
            policyNumber: 'POL-PENDING',
            validTo: '2030-01-01T00:00:00.000Z',
            verificationStatus: 'Requires Review',
          },
        ],
        policy: null,
      },
      complianceSummary({ nonCompliant: 0, pending: 0, compliant: 0, applicable: 0 }),
      { now: NOW },
    );

    expect(result.coverage.status).toBe('Not on file');
    expect(result.coverage.counts.total).toBe(0);
    expect(result.coverage.counts.unreviewed).toBe(1);
    expect(result.coverage.policies).toHaveLength(0);
    expect(result.dataGaps.join(' ')).toMatch(/awaiting review/i);
    expect(result.recommendations.join(' ')).toMatch(/not counted as verified cover/i);
  });

  test('scores stay inside 0–100 for extreme input', () => {
    const manyHazards = Array.from({ length: 30 }, (_, index) =>
      hazard({ _id: `hazard-${index}`, riskLevel: 'Critical' }),
    );
    const manyIncidents = Array.from({ length: 30 }, (_, index) =>
      incident({ _id: `incident-${index}`, severity: 'Critical' }),
    );

    const result = runInsuranceAgent(
      {
        site,
        hazards: manyHazards,
        assessments: Array.from({ length: 20 }, (_, index) =>
          assessment({ _id: `assessment-${index}` }),
        ),
        alerts: [],
        incidents: manyIncidents,
        policy: null,
      },
      complianceSummary({ nonCompliant: 10, pending: 0, compliant: 0, applicable: 10 }),
      { now: NOW },
    );

    expect(result.riskScore).toBeGreaterThanOrEqual(0);
    expect(result.riskScore).toBeLessThanOrEqual(100);
    expect(result.factors.every((factor) => factor.score <= 100)).toBe(true);
    expect(result.factors.every((factor) => factor.weighted <= factor.weight)).toBe(true);
  });
});
