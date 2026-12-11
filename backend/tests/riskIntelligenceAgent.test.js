import { describe, expect, test } from 'vitest';
import { runRiskIntelligenceAgent } from '../src/agents/riskIntelligenceAgent.js';

const NOW = new Date('2026-12-08T10:00:00.000Z');
const site = { _id: 'site-1', name: 'Project Alpha', location: 'Hyderabad', status: 'Active' };

function daysAgo(days) {
  return new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000);
}

function hazard(overrides = {}) {
  return {
    _id: overrides._id || 'hazard-1',
    siteId: site._id,
    hazardType: 'Missing Helmet',
    category: 'ppe',
    className: 'no_helmet',
    description: 'Worker is not wearing a helmet.',
    recommendation: 'Stop work and issue a compliant helmet.',
    detectionConfidence: 0.91,
    severity: 4,
    likelihood: 5,
    riskScore: 20,
    riskLevel: 'Critical',
    status: 'Open',
    detectedAt: daysAgo(1),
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
    compliantItems: [],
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
    createdAt: daysAgo(1),
    ...overrides,
  };
}

function alert(overrides = {}) {
  return {
    _id: 'alert-1',
    siteId: site._id,
    ppeType: 'helmet',
    violationType: 'missing_helmet',
    severity: 'Critical',
    title: 'helmet safety violation',
    status: 'Open',
    occurrences: 3,
    lastSeenAt: daysAgo(1),
    ...overrides,
  };
}

function incident(overrides = {}) {
  return {
    _id: 'incident-1',
    siteId: site._id,
    incidentType: 'Near miss',
    severity: 'High',
    status: 'Open',
    occurredAt: daysAgo(2),
    ...overrides,
  };
}

function compliance(overrides = {}) {
  return {
    assessment: {
      _id: 'compliance-1',
      siteId: site._id,
      complianceScore: 80,
      auditReadiness: 90,
      openViolations: 1,
      counts: { applicable: 19, nonCompliant: 1, pending: 1 },
      assessedAt: daysAgo(1),
      ...overrides.assessment,
    },
    checks: overrides.checks || [
      {
        _id: 'check-1',
        requirementKey: 'ppe_helmet',
        requirementName: 'Helmet requirement',
        category: 'safety',
        status: 'Non-compliant',
        weight: 5,
        violation: 'Helmets were not worn.',
        violationStatus: 'Open',
        assessedAt: daysAgo(1),
      },
    ],
  };
}

function insurance(overrides = {}) {
  return {
    _id: 'insurance-1',
    siteId: site._id,
    riskScore: 78,
    riskLevel: 'High',
    claimRisk: 'High',
    exposureSummary: '3 open hazards',
    coverage: { status: 'Current' },
    assessedAt: daysAgo(1),
    ...overrides,
  };
}

function evidence(overrides = {}) {
  const policies = overrides.policies || [
    {
      _id: 'policy-1',
      siteId: site._id,
      insurer: 'SafeBuild Insurance',
      policyNumber: 'POL-1',
      validTo: '2027-01-01',
      verificationStatus: 'Confirmed',
    },
  ];
  return {
    site,
    hazards: overrides.hazards || [hazard()],
    assessments: overrides.assessments || [assessment()],
    alerts: overrides.alerts || [alert()],
    incidents: overrides.incidents || [incident()],
    policies,
    policy: policies[0],
    compliance: overrides.compliance || compliance(),
    insurance: overrides.insurance === null ? null : overrides.insurance || insurance(),
    mediaCount: overrides.mediaCount ?? 3,
    lastMediaAt: overrides.lastMediaAt ?? daysAgo(1),
    windowDays: 30,
  };
}

describe('Construction Risk Intelligence Engine', () => {
  test('consolidates M1-M3 findings into an explainable project score', () => {
    const result = runRiskIntelligenceAgent(evidence(), { now: NOW });

    expect(result.engineVersion).toBe('m4-intelligence-v1');
    expect(result.projectRiskScore).toBeGreaterThanOrEqual(0);
    expect(result.projectRiskScore).toBeLessThanOrEqual(100);
    expect(['Low', 'Medium', 'High', 'Critical']).toContain(result.projectRiskLevel);
    expect(result.components).toHaveLength(4);
    expect(result.components.map((component) => component.key)).toEqual([
      'hazards',
      'safety',
      'compliance',
      'insurance',
    ]);
    expect(result.dataCompleteness).toBe(100);
    expect(result.provisional).toBe(false);
    expect(result.counts.hazards.open).toBe(1);
    expect(result.counts.safety.observations).toBe(1);
    expect(result.counts.compliance.openViolations).toBe(1);
    expect(result.counts.insurance.score).toBe(78);
  });

  test('re-normalises weights over available evidence and reports completeness', () => {
    const result = runRiskIntelligenceAgent(
      evidence({
        assessments: [],
        compliance: { assessment: null, checks: [] },
        insurance: null,
        incidents: [],
        policies: [],
        alerts: [],
      }),
      { now: NOW },
    );

    expect(result.dataCompleteness).toBe(30);
    expect(result.provisional).toBe(true);
    expect(result.projectRiskScore).not.toBeNull();
    expect(result.dataGaps).toEqual(
      expect.arrayContaining([
        'No worker/PPE observation is available.',
        'No compliance assessment has been run.',
        'No insurance assessment has been run.',
      ]),
    );
  });

  test('detects recurring PPE violations and an increasing trend', () => {
    const assessments = [
      assessment({ _id: 'a1', createdAt: daysAgo(12) }),
      assessment({ _id: 'a2', createdAt: daysAgo(2) }),
      assessment({ _id: 'a3', createdAt: daysAgo(1) }),
    ];
    const result = runRiskIntelligenceAgent(
      evidence({ assessments, alerts: [alert()] }),
      { now: NOW },
    );

    const pattern = result.patterns.find((item) => item.key === 'ppe:helmet');
    expect(pattern).toBeDefined();
    expect(pattern.occurrences).toBe(3);
    expect(pattern.trend).toBe('increasing');
    expect(pattern.recentCount).toBe(2);
    expect(pattern.previousCount).toBe(1);
  });

  test('forecast is an early warning with drivers and a disclaimer', () => {
    const result = runRiskIntelligenceAgent(evidence(), { now: NOW });

    expect(result.forecast.horizonDays).toBe(7);
    expect(['Low', 'Medium', 'High']).toContain(result.forecast.incidentLikelihood);
    expect(['Low', 'Medium', 'High']).toContain(result.forecast.confidence);
    expect(result.forecast.drivers.length).toBeGreaterThan(0);
    expect(result.forecast.disclaimer).toMatch(/not a guarantee/i);
  });

  test('produces prioritised, source-linked recommendations', () => {
    const result = runRiskIntelligenceAgent(evidence(), { now: NOW });

    expect(result.recommendations.length).toBeGreaterThan(0);
    expect(result.recommendations[0].priority).toBe('P1');
    expect(result.recommendations[0].action).toBeTruthy();
    expect(result.recommendations[0].source).toBeTruthy();
    expect(result.recommendations.some((item) => item.source === 'Compliance Agent')).toBe(true);
  });

  test('builds top risks from hazards, PPE, compliance and insurance', () => {
    const result = runRiskIntelligenceAgent(evidence(), { now: NOW });
    const sources = result.topRisks.map((risk) => risk.source);

    expect(sources).toContain('Site Risk Agent');
    expect(sources).toContain('Safety Agent');
    expect(sources).toContain('Compliance Agent');
    expect(sources).toContain('Insurance Agent');
    expect(result.topRisks[0].evidence.length).toBeGreaterThan(0);
  });

  test('does not invent a violation when there is no evidence', () => {
    const result = runRiskIntelligenceAgent(
      evidence({
        hazards: [],
        assessments: [assessment({ compliant: true, violations: [] })],
        alerts: [],
        incidents: [],
        compliance: { assessment: null, checks: [] },
        insurance: null,
        policies: [],
        mediaCount: 1,
      }),
      { now: NOW },
    );

    expect(result.counts.safety.violations).toBe(0);
    expect(result.counts.safety.openAlerts).toBe(0);
    expect(result.topRisks.some((risk) => risk.source === 'Safety Agent')).toBe(false);
    expect(result.counts.insurance.score).toBeNull();
  });
});
