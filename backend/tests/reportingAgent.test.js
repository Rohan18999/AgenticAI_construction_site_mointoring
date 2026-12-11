import { describe, expect, test } from 'vitest';
import { runRiskIntelligenceAgent } from '../src/agents/riskIntelligenceAgent.js';
import { runReportingAgent } from '../src/agents/reportingAgent.js';

const NOW = new Date('2026-12-08T10:00:00.000Z');
const site = { _id: 'site-1', name: 'Project Alpha', location: 'Hyderabad', status: 'Active' };

function daysAgo(days) {
  return new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000);
}

function buildEvidence() {
  const hazards = [
    {
      _id: 'hazard-1',
      siteId: site._id,
      hazardType: 'Missing Helmet',
      category: 'ppe',
      className: 'no_helmet',
      description: 'Worker is not wearing a helmet.',
      recommendation: 'Stop work and issue a helmet.',
      detectionConfidence: 0.91,
      severity: 4,
      likelihood: 5,
      riskScore: 20,
      riskLevel: 'Critical',
      status: 'Open',
      detectedAt: daysAgo(1),
    },
  ];
  const assessments = [
    {
      _id: 'assessment-1',
      siteId: site._id,
      observationIndex: 0,
      compliant: false,
      verified: true,
      violations: [
        {
          ppeType: 'helmet',
          type: 'missing_helmet',
          severity: 'Critical',
          confidence: 0.92,
          repeatCount: 2,
        },
      ],
      unknownItems: [],
      severity: 'Critical',
      createdAt: daysAgo(1),
    },
  ];
  const alerts = [
    {
      _id: 'alert-1',
      siteId: site._id,
      ppeType: 'helmet',
      violationType: 'missing_helmet',
      severity: 'Critical',
      title: 'helmet safety violation',
      status: 'Open',
      occurrences: 2,
      lastSeenAt: daysAgo(1),
    },
  ];
  const policies = [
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
    hazards,
    assessments,
    alerts,
    incidents: [],
    policies,
    policy: policies[0],
    compliance: {
      assessment: {
        _id: 'compliance-1',
        siteId: site._id,
        complianceScore: 80,
        auditReadiness: 90,
        openViolations: 1,
        counts: { applicable: 19, nonCompliant: 1, pending: 1 },
        assessedAt: daysAgo(1),
      },
      checks: [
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
    },
    insurance: {
      _id: 'insurance-1',
      siteId: site._id,
      riskScore: 78,
      riskLevel: 'High',
      claimRisk: 'High',
      exposureSummary: '1 open hazard',
      coverage: { status: 'Current' },
      assessedAt: daysAgo(1),
    },
    mediaCount: 2,
    lastMediaAt: daysAgo(1),
    windowDays: 30,
  };
}

function buildIntelligence(evidence) {
  return runRiskIntelligenceAgent(evidence, { now: NOW });
}

describe('Reporting Agent', () => {
  test('generates all four required report types', () => {
    const evidence = buildEvidence();
    const intelligence = buildIntelligence(evidence);
    const reports = runReportingAgent({ site, intelligence, evidence, now: NOW });

    expect(reports.map((report) => report.reportType)).toEqual([
      'daily',
      'executive',
      'audit',
      'health',
    ]);
    reports.forEach((report) => {
      expect(report.status).toBe('Ready');
      expect(report.reportVersion).toBe('m4-reporting-v1');
      expect(report.title).toContain(site.name);
      expect(report.sections.length).toBeGreaterThan(0);
      expect(report.summary).toBeTruthy();
      expect(report.metrics.projectRiskScore).toBe(intelligence.projectRiskScore);
    });
  });

  test('executive summary answers how risky, what causes it and what to do', () => {
    const evidence = buildEvidence();
    const intelligence = buildIntelligence(evidence);
    const [executive] = runReportingAgent({
      site,
      intelligence,
      evidence,
      now: NOW,
      reportTypes: ['executive'],
    });

    expect(executive.summary).toContain(`${intelligence.projectRiskScore}/100`);
    expect(executive.summary).toContain(intelligence.projectRiskLevel);
    expect(executive.sections.map((section) => section.key)).toEqual(
      expect.arrayContaining(['risk_position', 'highest_risks', 'actions', 'forecast']),
    );
    expect(executive.sections.find((section) => section.key === 'actions').items.length).toBeGreaterThan(0);
  });

  test('audit report includes evidence references and limitations', () => {
    const evidence = buildEvidence();
    const intelligence = buildIntelligence(evidence);
    const [audit] = runReportingAgent({
      site,
      intelligence,
      evidence,
      now: NOW,
      reportTypes: ['audit'],
    });

    const keys = audit.sections.map((section) => section.key);
    expect(keys).toContain('evidence_register');
    expect(keys).toContain('hazard_register');
    expect(keys).toContain('compliance_findings');
    expect(keys).toContain('limitations');
    const hazardSection = audit.sections.find((section) => section.key === 'hazard_register');
    expect(hazardSection.items[0].refId).toBe('hazard-1');
    expect(hazardSection.items[0].path).toBe('/hazards/hazard-1');
  });

  test('daily report separates the last 24 hours from the wider register', () => {
    const evidence = buildEvidence();
    evidence.hazards.push({
      ...evidence.hazards[0],
      _id: 'hazard-old',
      detectedAt: daysAgo(10),
    });
    const intelligence = buildIntelligence(evidence);
    const [daily] = runReportingAgent({
      site,
      intelligence,
      evidence,
      now: NOW,
      reportTypes: ['daily'],
    });

    expect(daily.metrics.newHazards).toBe(1);
    expect(daily.metrics.openHazards).toBe(intelligence.counts.hazards.open);
    expect(daily.periodFrom.getTime()).toBe(NOW.getTime() - 24 * 60 * 60 * 1000);
  });

  test('refuses to report without an intelligence run', () => {
    expect(() => runReportingAgent({ site, intelligence: null, evidence: {} })).toThrow(
      /intelligence run is required/i,
    );
  });
});
