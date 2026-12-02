import { describe, expect, test } from 'vitest';
import { runComplianceAgent } from '../src/agents/complianceAgent.js';

const NOW = new Date('2026-12-02T10:00:00.000Z');
const site = { _id: 'site-1', name: 'Test Site' };

function hazard(overrides = {}) {
  return {
    _id: overrides._id || 'hazard-1',
    siteId: site._id,
    hazardType: 'Exposed Electrical Wiring',
    category: 'electrical',
    className: 'exposed_wires',
    detectionConfidence: 0.91,
    severity: 5,
    likelihood: 4,
    riskScore: 20,
    riskLevel: 'Critical',
    status: 'Open',
    detectedAt: '2026-12-01T09:00:00.000Z',
    ...overrides,
  };
}

function assessment(overrides = {}) {
  return {
    _id: overrides._id || 'assessment-1',
    siteId: site._id,
    observationIndex: 0,
    compliant: false,
    verified: true,
    compliantItems: ['vest'],
    missingItems: ['helmet'],
    unknownItems: [],
    violations: [
      {
        ppeType: 'helmet',
        type: 'missing_helmet',
        severity: 'Critical',
        confidence: 0.92,
        repeatCount: 1,
      },
    ],
    severity: 'Critical',
    createdAt: '2026-12-01T09:00:00.000Z',
    ...overrides,
  };
}

function alert(overrides = {}) {
  return {
    _id: overrides._id || 'alert-1',
    siteId: site._id,
    ppeType: 'helmet',
    violationType: 'missing_helmet',
    severity: 'Critical',
    title: 'helmet safety violation',
    status: 'Open',
    occurrences: 2,
    lastSeenAt: '2026-12-01T09:00:00.000Z',
    ...overrides,
  };
}

function incident(overrides = {}) {
  return {
    _id: overrides._id || 'incident-1',
    siteId: site._id,
    incidentType: 'Fall from height',
    severity: 'High',
    status: 'Open',
    description: 'Worker slipped from a ladder.',
    reportedBy: 'Supervisor',
    occurredAt: '2026-12-01T08:00:00.000Z',
    ...overrides,
  };
}

function checkFor(result, key) {
  return result.checks.find((check) => check.requirementKey === key);
}

describe('compliance agent', () => {
  test('records evidence-backed PPE and electrical violations', () => {
    const result = runComplianceAgent(
      {
        site,
        hazards: [hazard()],
        assessments: [assessment()],
        alerts: [alert()],
        incidents: [],
        policy: null,
        lastMediaAt: '2026-12-01T09:00:00.000Z',
      },
      { now: NOW },
    );

    const head = checkFor(result, 'head_protection');
    expect(head.status).toBe('Non-compliant');
    expect(head.violationStatus).toBeUndefined(); // persistence adds the workflow field
    expect(head.evidence.length).toBeGreaterThanOrEqual(2);
    expect(head.evidence.some((item) => item.type === 'safety_alert')).toBe(true);
    expect(head.evidence.some((item) => item.type === 'safety_assessment')).toBe(true);
    expect(head.violationFingerprint).toMatch(/^[a-f0-9]{24}$/);

    const electrical = checkFor(result, 'electrical_safety');
    expect(electrical.status).toBe('Non-compliant');
    expect(electrical.evidence[0].refId).toBe('hazard-1');
    expect(electrical.evidence[0].path).toBe('/hazards/hazard-1');

    expect(result.summary.counts.nonCompliant).toBeGreaterThan(0);
    expect(result.summary.openViolations).toBe(result.summary.counts.nonCompliant);
    expect(result.summary.complianceScore).toBeLessThan(100);
  });

  test('marks unverifiable requirements pending instead of compliant', () => {
    const result = runComplianceAgent(
      { site, hazards: [], assessments: [], alerts: [], incidents: [], policy: null },
      { now: NOW },
    );

    const head = checkFor(result, 'head_protection');
    expect(head.status).toBe('Pending');
    expect(head.evidence).toEqual([]);
    expect(result.summary.complianceScore).toBeNull();
    expect(result.summary.auditReadiness).toBe(0);
    expect(result.summary.counts.pending).toBeGreaterThan(0);
    // Requirements that cannot apply are excluded rather than scored.
    expect(checkFor(result, 'incident_reporting').status).toBe('Not applicable');
    expect(result.summary.counts.notApplicable).toBeGreaterThan(0);
  });

  test('a resolved hazard satisfies the requirement with record evidence', () => {
    const result = runComplianceAgent(
      {
        site,
        hazards: [hazard({ status: 'Resolved' })],
        assessments: [],
        alerts: [],
        incidents: [],
        policy: null,
        lastMediaAt: '2026-12-01T09:00:00.000Z',
      },
      { now: NOW },
    );

    const electrical = checkFor(result, 'electrical_safety');
    expect(electrical.status).toBe('Compliant');
    expect(electrical.evidenceBasis).toBe('record');
    expect(electrical.evidence[0].detail).toContain('Resolved');
  });

  test('fresh monitoring with no matching hazard is labelled as detection-based', () => {
    const result = runComplianceAgent(
      {
        site,
        hazards: [],
        assessments: [],
        alerts: [],
        incidents: [],
        policy: null,
        lastMediaAt: '2026-12-01T09:00:00.000Z',
      },
      { now: NOW },
    );

    const electrical = checkFor(result, 'electrical_safety');
    expect(electrical.status).toBe('Compliant');
    expect(electrical.evidenceBasis).toBe('monitoring');
    expect(electrical.finding).toMatch(/not a formal inspection/i);

    // Score is computed over verified requirements only.
    expect(result.summary.complianceScore).toBe(100);
    expect(result.summary.auditReadiness).toBeLessThan(100);
  });

  test('low-confidence detections are not used as compliance evidence', () => {
    const result = runComplianceAgent(
      {
        site,
        hazards: [hazard({ detectionConfidence: 0.2 })],
        assessments: [],
        alerts: [],
        incidents: [],
        policy: null,
        lastMediaAt: '2026-12-01T09:00:00.000Z',
      },
      { now: NOW },
    );

    const electrical = checkFor(result, 'electrical_safety');
    expect(electrical.status).toBe('Compliant');
    expect(electrical.evidenceBasis).toBe('monitoring');
  });

  test('stale monitoring leaves hazard requirements pending', () => {
    const result = runComplianceAgent(
      {
        site,
        hazards: [],
        assessments: [],
        alerts: [],
        incidents: [],
        policy: null,
        lastMediaAt: '2026-09-01T09:00:00.000Z',
      },
      { now: NOW },
    );

    expect(checkFor(result, 'electrical_safety').status).toBe('Pending');
    expect(checkFor(result, 'monitoring_inspection').status).toBe('Non-compliant');
    expect(result.summary.dataGaps.join(' ')).toMatch(/old/i);
  });

  test('incident and policy requirements use their own evidence', () => {
    const result = runComplianceAgent(
      {
        site,
        hazards: [],
        assessments: [],
        alerts: [],
        incidents: [
          incident({ status: 'Closed', closedAt: '2026-12-02T09:00:00.000Z' }),
        ],
        policy: {
          _id: 'policy-1',
          insurer: 'SafeBuild Insurance',
          policyNumber: 'POL-1',
          validFrom: '2026-01-01T00:00:00.000Z',
          validTo: '2027-01-01T00:00:00.000Z',
        },
        lastMediaAt: '2026-12-01T09:00:00.000Z',
      },
      { now: NOW },
    );

    expect(checkFor(result, 'incident_reporting').status).toBe('Compliant');
    expect(checkFor(result, 'incident_documentation').status).toBe('Compliant');
    expect(checkFor(result, 'insurance_coverage').status).toBe('Compliant');
    expect(checkFor(result, 'insurance_coverage').evidence[0].type).toBe('policy');
  });

  test('an expired policy is non-compliant, not silently ignored', () => {
    const result = runComplianceAgent(
      {
        site,
        hazards: [],
        assessments: [],
        alerts: [],
        incidents: [],
        policy: {
          _id: 'policy-1',
          insurer: 'SafeBuild Insurance',
          validFrom: '2024-01-01T00:00:00.000Z',
          validTo: '2025-01-01T00:00:00.000Z',
        },
        lastMediaAt: '2026-12-01T09:00:00.000Z',
      },
      { now: NOW },
    );

    expect(checkFor(result, 'insurance_coverage').status).toBe('Non-compliant');
    expect(checkFor(result, 'insurance_coverage').violation).toMatch(/expired/i);
  });

  test('a policy without an expiry date stays pending, not compliant', () => {
    const result = runComplianceAgent(
      {
        site,
        hazards: [],
        assessments: [],
        alerts: [],
        incidents: [],
        policy: {
          _id: 'policy-1',
          insurer: 'SafeBuild Insurance',
          validFrom: '2026-01-01T00:00:00.000Z',
        },
        lastMediaAt: '2026-12-01T09:00:00.000Z',
      },
      { now: NOW },
    );

    const coverage = checkFor(result, 'insurance_coverage');
    expect(coverage.status).toBe('Pending');
    expect(coverage.finding).toMatch(/expiry/i);
    expect(coverage.evidence[0].type).toBe('policy');
  });

  test('categories are reported with their own scores and readiness', () => {
    const result = runComplianceAgent(
      {
        site,
        hazards: [hazard()],
        assessments: [assessment()],
        alerts: [alert()],
        incidents: [incident()],
        policy: null,
        lastMediaAt: '2026-12-01T09:00:00.000Z',
      },
      { now: NOW },
    );

    expect(result.summary.categories).toHaveLength(4);
    const safety = result.summary.categories.find((item) => item.key === 'safety');
    expect(safety.nonCompliant).toBeGreaterThan(0);
    expect(safety.score).toBeLessThan(100);
    expect(safety.auditReadiness).toBeGreaterThan(0);
  });
});
