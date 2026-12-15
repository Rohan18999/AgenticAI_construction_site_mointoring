import { describe, expect, test, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';

vi.mock('../../services/api.js', () => ({
  getOverview: vi.fn(),
  getHealth: vi.fn(),
  getRiskDistribution: vi.fn(),
  getCategoryDistribution: vi.fn(),
  getHazardTrends: vi.fn(),
  getSites: vi.fn(),
  getSiteSummary: vi.fn(),
  createSite: vi.fn(),
  updateSite: vi.fn(),
  deleteSite: vi.fn(),
  getImages: vi.fn(),
  getImage: vi.fn(),
  uploadAndAnalyze: vi.fn(),
  uploadVideo: vi.fn(),
  uploadMedia: vi.fn(),
  getHazards: vi.fn(),
  getHazard: vi.fn(),
  updateHazardStatus: vi.fn(),
  getWorkers: vi.fn(),
  createWorker: vi.fn(),
  getSafetyAssessments: vi.fn(),
  assignAssessmentWorker: vi.fn(),
  getSafetyAlerts: vi.fn(),
  updateSafetyAlertStatus: vi.fn(),
  getSafetyOverview: vi.fn(),
  getSafetyTrends: vi.fn(),
  getComplianceOverview: vi.fn(),
  runComplianceAssessment: vi.fn(),
  getComplianceChecks: vi.fn(),
  resolveComplianceCheck: vi.fn(),
  getComplianceHistory: vi.fn(),
  getComplianceAssessment: vi.fn(),
  getInsuranceCase: vi.fn(),
  getInsurancePolicy: vi.fn(),
  saveInsurancePolicy: vi.fn(),
  createInsurancePolicy: vi.fn(),
  updateInsurancePolicy: vi.fn(),
  deleteInsurancePolicy: vi.fn(),
  getInsurancePolicies: vi.fn(),
  getInsuranceDocuments: vi.fn(),
  getInsuranceDocument: vi.fn(),
  uploadInsuranceDocument: vi.fn(),
  confirmInsuranceExtraction: vi.fn(),
  discardInsuranceDocument: vi.fn(),
  deleteInsuranceDocument: vi.fn(),
  insuranceDocumentUrl: vi.fn(
    (id, siteId) => `/api/compliance/documents/${id}/file?siteId=${siteId}`,
  ),
  getIncidents: vi.fn(),
  createIncident: vi.fn(),
  updateIncident: vi.fn(),
  getInspections: vi.fn(),
  getInspectionSummary: vi.fn(),
  createInspection: vi.fn(),
  updateInspection: vi.fn(),
  getRiskHeatmap: vi.fn(),
  getZoneRiskMap: vi.fn(),
  getRecommendations: vi.fn(),
  getSafetyBehavior: vi.fn(),
  getZoneNames: vi.fn(),
  getAttendance: vi.fn(),
  getAttendanceSummary: vi.fn(),
  recordAttendance: vi.fn(),
  checkOutAttendance: vi.fn(),
  uploadSnapshot: vi.fn(),
  getNotificationConfig: vi.fn(),
  getNotifications: vi.fn(),
  getNotificationSummary: vi.fn(),
  sendTestNotification: vi.fn(),
  retryNotification: vi.fn(),
  getMitigationTasks: vi.fn(),
  getMitigationSummary: vi.fn(),
  createMitigationTask: vi.fn(),
  updateMitigationTask: vi.fn(),
  syncMitigationTasks: vi.fn(),
  downloadComplianceReport: vi.fn(),
  fileUrl: vi.fn((path) => (path ? `/api/monitoring/files/${path}` : '')),
  errorMessage: vi.fn((error) => error?.message || 'Request failed'),
}));

import Dashboard from '../Dashboard.jsx';
import HazardDetail from '../HazardDetail.jsx';
import Hazards from '../Hazards.jsx';
import Monitoring from '../Monitoring.jsx';
import Safety from '../Safety.jsx';
import Compliance from '../Compliance.jsx';
import Sites from '../Sites.jsx';
import * as api from '../../services/api.js';

const hazard = {
  _id: 'hazard-1',
  hazardType: 'Missing Helmet',
  category: 'ppe',
  className: 'no_helmet',
  description: 'Worker appears to be without a protective helmet.',
  recommendation: 'Stop work and issue a compliant hard hat.',
  detectionConfidence: 0.915,
  boundingBox: { x1: 10, y1: 10, x2: 90, y2: 120 },
  severity: 4,
  likelihood: 5,
  riskScore: 20,
  riskLevel: 'Critical',
  status: 'Open',
  detectedAt: '2026-11-12T10:00:00.000Z',
  modelVersion: 'models/ppe_v1.pt',
  rationale: {
    rule: 'classRule',
    ruleVersion: 'm1-rules-v1',
    baseSeverity: 4,
    baseLikelihood: 4,
    confidenceModifier: 1,
    note: 'model confidence 91.5% is at/above 80%: likelihood 4 -> 5',
  },
  siteId: { _id: 'site-1', name: 'Skyline Residential Towers' },
  imageId: {
    _id: 'image-1',
    originalPath: 'original/test.jpg',
    width: 1000,
    height: 800,
    detections: [
      {
        classId: 6,
        className: 'no_helmet',
        confidence: 0.915,
        boundingBox: { x1: 10, y1: 10, x2: 90, y2: 120 },
      },
    ],
  },
};

beforeEach(() => {
  vi.clearAllMocks();
  api.getHealth.mockResolvedValue({
    status: 'ok',
    aiService: { environmentModel: { loaded: true, classCount: 8 } },
  });
  api.getSites.mockResolvedValue([]);
  api.getInsuranceDocuments.mockResolvedValue([]);
  api.getHazardTrends.mockResolvedValue([]);
  api.getRiskDistribution.mockResolvedValue([]);
  api.getCategoryDistribution.mockResolvedValue([]);
  api.getSiteSummary.mockResolvedValue(null);
  api.getSafetyOverview.mockResolvedValue({
    complianceRate: 50,
    observations: 2,
    compliantWorkers: 1,
    nonCompliantWorkers: 1,
    violations: 1,
    repeatViolations: 0,
    unverifiedWorkers: 0,
    openAlerts: 1,
    criticalOpenAlerts: 0,
    violationBreakdown: [],
  });
  api.getSafetyTrends.mockResolvedValue([]);
  api.getWorkers.mockResolvedValue([]);
  api.getSafetyAssessments.mockResolvedValue({ items: [] });
  api.getSafetyAlerts.mockResolvedValue({ items: [] });
  api.getRiskHeatmap.mockResolvedValue({
    windowDays: 90,
    inherent: { cells: [] },
    residual: { cells: [] },
    definitions: { inherent: 'Inherent definition', residual: 'Residual definition' },
  });
  api.getZoneRiskMap.mockResolvedValue(null);
  api.getRecommendations.mockResolvedValue(null);
  api.getSafetyBehavior.mockResolvedValue({ flags: [], byZone: [], unsafeBehaviorRate: null });
  api.getAttendance.mockResolvedValue({ items: [] });
  api.getAttendanceSummary.mockResolvedValue(null);
  api.getInspections.mockResolvedValue({ items: [] });
  api.getInspectionSummary.mockResolvedValue(null);
});

describe('dashboard', () => {
  test('renders API-derived statistics', async () => {
    api.getOverview.mockResolvedValue({
      sites: 2,
      analyzedImages: 1,
      totalHazards: 1,
      openHazards: 1,
      critical: 1,
      high: 0,
      criticalHigh: 1,
    });

    render(
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>,
    );

    await screen.findByTestId('stat-sites');
    expect(within(screen.getByTestId('stat-sites')).getByText('2')).toBeInTheDocument();
    expect(within(screen.getByTestId('stat-images')).getByText('1')).toBeInTheDocument();
    expect(within(screen.getByTestId('stat-hazards')).getByText('1')).toBeInTheDocument();
    expect(within(screen.getByTestId('stat-critical')).getByText('1 / 0')).toBeInTheDocument();
    expect(within(screen.getByTestId('stat-compliance')).getByText('50%')).toBeInTheDocument();
  });

  test('shows a readable error state when the API fails', async () => {
    api.getOverview.mockRejectedValue(new Error('Backend offline'));
    api.getRiskDistribution.mockRejectedValue(new Error('Backend offline'));
    api.getHazardTrends.mockRejectedValue(new Error('Backend offline'));
    api.getSites.mockRejectedValue(new Error('Backend offline'));

    render(
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>,
    );

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/Backend offline/i);
  });
});

describe('site creation form', () => {
  test('uses a multiline description and submits the full form', async () => {
    api.getSites.mockResolvedValue([]);
    api.createSite.mockResolvedValue({ _id: 'site-new', name: 'New Site' });

    render(
      <MemoryRouter>
        <Sites />
      </MemoryRouter>,
    );

    const description = await screen.findByLabelText('Description');
    expect(description.tagName).toBe('TEXTAREA');
    expect(description).toHaveAttribute('maxLength', '1000');

    const user = userEvent.setup();
    await user.type(screen.getByLabelText('Site name *'), 'New Site');
    await user.type(screen.getByLabelText('Location'), 'Hyderabad');
    await user.type(description, 'Tower construction with active machinery.');
    await user.click(screen.getByRole('button', { name: 'Create Site' }));

    await waitFor(() =>
      expect(api.createSite).toHaveBeenCalledWith({
        name: 'New Site',
        location: 'Hyderabad',
        description: 'Tower construction with active machinery.',
        status: 'Active',
        startDate: null,
        zones: [],
        notificationContacts: [],
      }),
    );
  });
});

describe('analysis history', () => {
  test('shows environment-model readiness and site-condition hazards', async () => {
    api.getSites.mockResolvedValue([{ _id: 'site-1', name: 'Skyline', hazardCount: 0 }]);
    api.getImages.mockResolvedValue({
      items: [{ _id: 'image-env', status: 'Analyzed', createdAt: '2026-11-30T10:00:00.000Z' }],
      total: 1,
      page: 1,
      pages: 1,
    });
    api.getImage.mockResolvedValue({
      image: {
        _id: 'image-env',
        originalPath: 'original/site.jpg',
        width: 640,
        height: 640,
        detections: [
          {
            classId: 103,
            className: 'exposed_wires',
            confidence: 0.332,
            boundingBox: { x1: 10, y1: 20, x2: 30, y2: 60 },
          },
        ],
        modelVersion: 'models/ppe_v1.pt + models/env_v1.pt',
        inferenceMs: 120,
      },
      hazards: [
        {
          _id: 'hazard-env',
          hazardType: 'Exposed Electrical Wiring',
          category: 'electrical',
          className: 'exposed_wires',
          detectionConfidence: 0.332,
          boundingBox: { x1: 10, y1: 20, x2: 30, y2: 60 },
          severity: 5,
          likelihood: 4,
          riskScore: 20,
          riskLevel: 'Critical',
          status: 'Open',
          recommendation: 'Isolate the circuit and barricade the area.',
          description: 'Exposed wiring is visible.',
        },
      ],
    });

    render(
      <MemoryRouter>
        <Monitoring />
      </MemoryRouter>,
    );

    expect(await screen.findByTestId('environment-model-status')).toHaveTextContent(
      'Environment and electrical detection is ready',
    );
    expect(screen.getByTestId('environment-model-status')).toHaveTextContent('trained 8-class');
    expect(await screen.findByText('Exposed Electrical Wiring')).toBeInTheDocument();
    expect(screen.getByText('electrical', { selector: '.badge.category' })).toBeInTheDocument();
    expect(screen.getByText(/models\/ppe_v1\.pt \+ models\/env_v1\.pt/)).toBeInTheDocument();
  });

  test('warns when the environment detector is not loaded', async () => {
    api.getHealth.mockResolvedValue({
      status: 'degraded',
      aiService: { environmentModel: { loaded: false, classCount: 0 } },
    });
    api.getSites.mockResolvedValue([]);

    render(
      <MemoryRouter>
        <Monitoring />
      </MemoryRouter>,
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Environment and electrical detection is unavailable',
    );
    expect(screen.getByTestId('environment-model-status')).toHaveTextContent(
      'hazards could be missed',
    );
  });

  test('distinguishes an unreachable health check from a missing model', async () => {
    api.getHealth.mockRejectedValue(new Error('Backend offline'));
    api.getSites.mockResolvedValue([]);

    render(
      <MemoryRouter>
        <Monitoring />
      </MemoryRouter>,
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not verify environment detector readiness',
    );
    expect(screen.getByTestId('environment-model-status')).toHaveTextContent(
      'Confirm the backend and AI services are running',
    );
  });

  test('keeps a long filename inside the history card', async () => {
    const filename = 'Gemini_Generated_Image_o7vr9lo7vr9lo7vr.png';
    api.getSites.mockResolvedValue([{ _id: 'site-1', name: 'Skyline', hazardCount: 0 }]);
    api.getImages.mockResolvedValue({
      items: [
        {
          _id: 'image-1',
          status: 'Analyzed',
          createdAt: '2026-11-23T18:34:07.000Z',
          width: 2752,
          height: 1536,
          hazardCount: 5,
          originalFilename: filename,
        },
      ],
      total: 1,
      page: 1,
      pages: 1,
    });
    api.getImage.mockResolvedValue({
      image: {
        _id: 'image-1',
        originalPath: 'original/image-1.png',
        width: 2752,
        height: 1536,
        detections: [],
        modelVersion: 'models/ppe_v1.pt',
        inferenceMs: 120,
      },
      hazards: [],
    });

    render(
      <MemoryRouter>
        <Monitoring />
      </MemoryRouter>,
    );

    const name = await screen.findByTitle(filename);
    expect(name).toHaveClass('history-filename');
    expect(name).toHaveTextContent(filename);
  });
});

describe('hazard list', () => {
  test('shows severity, likelihood and the 20/25 risk score', async () => {
    api.getHazards.mockResolvedValue({ items: [hazard], total: 1, page: 1, pages: 1 });

    render(
      <MemoryRouter>
        <Hazards />
      </MemoryRouter>,
    );

    const table = await screen.findByTestId('hazard-table');
    expect(within(table).getByText('Missing Helmet')).toBeInTheDocument();
    expect(within(table).getByText('20/25')).toBeInTheDocument();
    expect(within(table).getByText('Critical')).toBeInTheDocument();
    expect(within(table).getByText('Skyline Residential Towers')).toBeInTheDocument();
  });
});

describe('hazard detail', () => {
  test('keeps severity, likelihood and confidence distinct and updates status', async () => {
    api.getHazard.mockResolvedValue(hazard);
    api.updateHazardStatus.mockResolvedValue({
      ...hazard,
      status: 'Resolved',
      reviewedAt: new Date().toISOString(),
      reviewedBy: 'Supervisor',
    });

    render(
      <MemoryRouter initialEntries={['/hazards/hazard-1']}>
        <Routes>
          <Route path="/hazards/:id" element={<HazardDetail />} />
        </Routes>
      </MemoryRouter>,
    );

    await screen.findByRole('heading', { name: 'Missing Helmet' });
    expect(screen.getByTestId('detail-severity')).toHaveTextContent('4');
    expect(screen.getByTestId('detail-likelihood')).toHaveTextContent('5');
    expect(screen.getByTestId('detail-confidence')).toHaveTextContent('91.5%');

    const user = userEvent.setup();
    await user.selectOptions(screen.getByLabelText('Status'), 'Resolved');
    await user.click(screen.getByRole('button', { name: 'Update Status' }));

    await waitFor(() =>
      expect(api.updateHazardStatus).toHaveBeenCalledWith('hazard-1', 'Resolved', 'Supervisor'),
    );
    expect(await screen.findByText(/Status updated to Resolved/i)).toBeInTheDocument();
  });
});

describe('safety intelligence page', () => {
  test('renders analytics and supports worker assignment and alert acknowledgement', async () => {
    api.getSites.mockResolvedValue([{ _id: 'site-1', name: 'Skyline' }]);
    api.getSafetyOverview.mockResolvedValue({
      complianceRate: 75,
      observations: 4,
      compliantWorkers: 3,
      nonCompliantWorkers: 1,
      violations: 2,
      repeatViolations: 1,
      unverifiedWorkers: 1,
      openAlerts: 1,
      criticalOpenAlerts: 0,
      violationBreakdown: [{ ppeType: 'vest', count: 2 }],
    });
    api.getSafetyTrends.mockResolvedValue([
      { date: '2026-11-24', label: '11-24', complianceRate: 75, observations: 4, violations: 2 },
    ]);
    api.getWorkers.mockResolvedValue([
      {
        _id: 'worker-1',
        code: 'W-1',
        name: 'Ravi',
        status: 'Active',
        safetyHistory: {
          observations: 2,
          violations: 2,
          repeatViolations: 1,
          maxRepeat: 3,
          attention: true,
          lastObservationAt: '2026-11-24T10:00:00.000Z',
        },
      },
    ]);
    api.getSafetyAssessments.mockResolvedValue({
      items: [
        {
          _id: 'assessment-1',
          observationIndex: 0,
          workerId: null,
          workerCode: '',
          boundingBox: { x1: 1, y1: 1, x2: 10, y2: 20 },
          compliant: false,
          verified: true,
          compliantItems: ['helmet'],
          missingItems: ['vest'],
          unknownItems: [],
          severity: 'High',
          repeatCount: 1,
          violations: [
            {
              ppeType: 'vest',
              type: 'missing_vest',
              severity: 'High',
              confidence: 0.9,
              description: 'Safety Vest missing or not worn.',
              repeatCount: 1,
            },
          ],
        },
      ],
    });
    api.getSafetyAlerts.mockResolvedValue({
      items: [
        {
          _id: 'alert-1',
          title: 'vest safety violation',
          severity: 'High',
          status: 'Open',
          occurrences: 2,
          lastSeenAt: '2026-11-24T10:00:00.000Z',
        },
      ],
    });
    api.assignAssessmentWorker.mockResolvedValue({});
    api.updateSafetyAlertStatus.mockResolvedValue({});

    render(
      <MemoryRouter>
        <Safety />
      </MemoryRouter>,
    );

    expect(await screen.findByTestId('safety-compliance')).toHaveTextContent('75%');
    expect(screen.getByText('Needs attention')).toBeInTheDocument();
    expect(screen.getByText('vest safety violation')).toBeInTheDocument();

    const user = userEvent.setup();
    await user.selectOptions(
      screen.getByLabelText('Assign worker to observation 1'),
      'worker-1',
    );
    await user.click(screen.getByRole('button', { name: 'Assign' }));
    await waitFor(() =>
      expect(api.assignAssessmentWorker).toHaveBeenCalledWith('assessment-1', {
        workerId: 'worker-1',
      }),
    );

    await user.click(screen.getByRole('button', { name: 'Acknowledge' }));
    await waitFor(() =>
      expect(api.updateSafetyAlertStatus).toHaveBeenCalledWith(
        'alert-1',
        'Acknowledged',
        'Supervisor',
      ),
    );
  });
});

describe('compliance & insurance page', () => {
  test('renders the M3 dashboard and supports assessment, resolution and reporting workflows', async () => {
    api.getSites.mockResolvedValue([{ _id: 'site-1', name: 'Skyline' }]);

    const nonCompliantCheck = {
      _id: 'check-1',
      requirementKey: 'head_protection',
      requirementName: 'Head protection for exposed workers',
      category: 'safety',
      regulation: 'OSHA 29 CFR 1926.100',
      status: 'Non-compliant',
      violationStatus: 'Open',
      weight: 3,
      evidence: [
        {
          type: 'safety_alert',
          refId: 'alert-1',
          label: 'helmet safety violation',
          detail: 'Critical severity · Open',
          path: '/safety',
        },
      ],
      finding: '1 unresolved alert and 1 observation record missing helmet protection.',
      violation: 'Workers were observed without required helmet protection.',
      recommendation: 'Issue compliant hard hats.',
      assessedAt: '2026-12-01T10:00:00.000Z',
    };
    const compliantCheck = {
      _id: 'check-2',
      requirementKey: 'monitoring_inspection',
      requirementName: 'Current site inspection evidence',
      category: 'safety',
      regulation: 'Site HSE inspection procedure',
      status: 'Compliant',
      violationStatus: 'None',
      weight: 2,
      evidence: [
        {
          type: 'monitoring',
          refId: '',
          label: 'Analysed site media',
          detail: 'Most recent analysed media: 2026-12-01',
          path: '/monitoring',
        },
      ],
      finding: 'The latest analysed media is 1 day old.',
      violation: '',
      recommendation: '',
      assessedAt: '2026-12-01T10:00:00.000Z',
    };

    api.getComplianceOverview.mockResolvedValue({
      site: { _id: 'site-1', name: 'Skyline' },
      assessment: {
        _id: 'assessment-1',
        complianceScore: 82,
        auditReadiness: 85,
        openViolations: 1,
        rulesVersion: 'm3-compliance-rules-v1',
        evidenceWindowDays: 180,
        assessedAt: '2026-12-01T10:00:00.000Z',
        dataGaps: ['No insurance policy record is on file.'],
      },
      checks: [nonCompliantCheck, compliantCheck],
      categories: [
        {
          key: 'safety',
          label: 'Safety standards',
          total: 10,
          applicable: 9,
          compliant: 5,
          nonCompliant: 1,
          pending: 3,
          notApplicable: 1,
          score: 83.3,
          auditReadiness: 66.7,
        },
        {
          key: 'building',
          label: 'Building codes',
          total: 3,
          applicable: 3,
          compliant: 2,
          nonCompliant: 0,
          pending: 1,
          notApplicable: 0,
          score: 100,
          auditReadiness: 66.7,
        },
        {
          key: 'environmental',
          label: 'Environmental regulations',
          total: 3,
          applicable: 2,
          compliant: 1,
          nonCompliant: 0,
          pending: 1,
          notApplicable: 1,
          score: 100,
          auditReadiness: 50,
        },
        {
          key: 'insurance',
          label: 'Insurance requirements',
          total: 3,
          applicable: 3,
          compliant: 0,
          nonCompliant: 0,
          pending: 3,
          notApplicable: 0,
          score: null,
          auditReadiness: 0,
        },
      ],
      insurance: {
        _id: 'case-1',
        riskScore: 68,
        riskLevel: 'Medium',
        claimRisk: 'Medium',
        severity: 'High',
        exposureSummary: '2 open hazard(s) · 1 recorded incident(s) · 1 unresolved PPE alert(s)',
        factors: [
          {
            key: 'hazards',
            label: 'Site hazard exposure',
            weight: 30,
            score: 60,
            weighted: 18,
            detail: '2 open hazard(s): 0 Critical, 1 High, 1 Medium, 0 Low.',
          },
          {
            key: 'incidents',
            label: 'Incident severity and frequency',
            weight: 30,
            score: 50,
            weighted: 15,
            detail: '1 incident(s) in the window.',
          },
        ],
        recommendations: ['Resolve 1 open compliance violation(s).'],
        documentation: [
          {
            type: 'hazard',
            refId: 'hazard-1',
            label: 'Missing Helmet',
            detail: 'Critical risk',
            path: '/hazards/hazard-1',
          },
        ],
        dataGaps: ['No insurance policy record is on file.'],
        methodology:
          'Deterministic 0–100 exposure model. It does not estimate premiums, claim amounts or financial losses.',
        coverage: { status: 'Not on file' },
      },
      policy: null,
      incidents: [
        {
          _id: 'incident-1',
          incidentType: 'Near miss',
          severity: 'Medium',
          status: 'Open',
          occurredAt: '2026-11-30T10:00:00.000Z',
        },
      ],
      kpis: {
        complianceScore: 82,
        openViolations: 1,
        insuranceRiskScore: 68,
        insuranceRiskLevel: 'Medium',
        auditReadiness: 85,
        hasAssessment: true,
      },
      lastAssessedAt: '2026-12-01T10:00:00.000Z',
    });
    api.getComplianceHistory.mockResolvedValue([
      {
        _id: 'assessment-1',
        assessedAt: '2026-12-01T10:00:00.000Z',
        complianceScore: 82,
        openViolations: 1,
        insurance: { riskScore: 68, riskLevel: 'Medium', claimRisk: 'High' },
      },
    ]);
    api.runComplianceAssessment.mockResolvedValue({
      checks: [compliantCheck],
      assessment: { openViolations: 0 },
    });
    api.resolveComplianceCheck.mockResolvedValue({});
    api.createIncident.mockResolvedValue({});
    api.createInsurancePolicy.mockResolvedValue({});
    api.getComplianceAssessment.mockResolvedValue({
      assessment: {
        _id: 'assessment-1',
        complianceScore: 82,
        auditReadiness: 85,
        openViolations: 1,
        assessedAt: '2026-12-01T10:00:00.000Z',
      },
      checks: [nonCompliantCheck],
      insurance: { riskScore: 68, riskLevel: 'Medium', claimRisk: 'High' },
    });

    render(
      <MemoryRouter>
        <Compliance />
      </MemoryRouter>,
    );

    expect(await screen.findByTestId('stat-compliance-score')).toHaveTextContent('82%');
    expect(screen.getByTestId('stat-open-violations')).toHaveTextContent('1');
    expect(screen.getByTestId('stat-insurance-risk')).toHaveTextContent('68/100');
    expect(screen.getByTestId('stat-audit-readiness')).toHaveTextContent('85%');
    expect(screen.getByText('Head protection for exposed workers')).toBeInTheDocument();
    expect(screen.getByTestId('insurance-assessment')).toHaveTextContent('Medium');
    expect(screen.getByTestId('insurance-assessment')).toHaveTextContent(
      'does not estimate premiums',
    );
    expect(screen.getByTestId('compliance-checks-table')).toHaveTextContent(
      'Non-compliant',
    );
    expect(screen.getByTestId('current-insurance-policy')).toHaveTextContent(
      'No insurance policy is recorded',
    );
    expect(screen.getByTestId('assessment-history-table')).toHaveTextContent('68/100');
    expect(screen.getByTestId('assessment-history-table')).toHaveTextContent('High');

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'View details' }));

    expect(await screen.findByTestId('assessment-detail')).toHaveTextContent(
      'Assessment details',
    );
    expect(screen.getByTestId('assessment-detail')).toHaveTextContent('68/100');
    expect(screen.getByTestId('assessment-detail-checks')).toHaveTextContent(
      'Head protection for exposed workers',
    );

    await user.click(screen.getByRole('button', { name: 'Run assessment' }));
    await waitFor(() =>
      expect(api.runComplianceAssessment).toHaveBeenCalledWith('site-1', 'Supervisor'),
    );

    await user.click(screen.getByRole('button', { name: 'Resolve' }));
    await waitFor(() =>
      expect(api.resolveComplianceCheck).toHaveBeenCalledWith('check-1', {
        resolvedBy: 'Supervisor',
      }),
    );

    await user.type(screen.getByLabelText('Incident type'), 'Fall from height');
    await user.type(screen.getByLabelText('Reported by'), 'Ravi');
    await user.type(screen.getByLabelText('Description'), 'Worker slipped from a ladder.');
    await user.click(screen.getByRole('button', { name: 'Log incident' }));
    await waitFor(() =>
      expect(api.createIncident).toHaveBeenCalledWith(
        expect.objectContaining({
          siteId: 'site-1',
          incidentType: 'Fall from height',
          severity: 'Medium',
          reportedBy: 'Ravi',
          description: 'Worker slipped from a ladder.',
        }),
      ),
    );

    await user.click(screen.getByRole('button', { name: 'Add policy' }));
    await user.type(screen.getByLabelText('Insurer'), 'SafeBuild Insurance');
    await user.type(screen.getByLabelText('Coverage limit'), '5000000');
    await user.click(screen.getByRole('button', { name: 'Save policy' }));
    await waitFor(() =>
      expect(api.createInsurancePolicy).toHaveBeenCalledWith(
        expect.objectContaining({
          siteId: 'site-1',
          insurer: 'SafeBuild Insurance',
          coverageLimit: 5000000,
        }),
      ),
    );
  });

  test('shows the recorded policy status and supports editing it', async () => {
    const baseOverview = {
      site: { _id: 'site-1', name: 'Skyline' },
      assessment: null,
      checks: [],
      categories: [],
      insurance: null,
      incidents: [],
      kpis: {
        complianceScore: null,
        openViolations: 0,
        insuranceRiskScore: null,
        insuranceRiskLevel: null,
        auditReadiness: 0,
        hasAssessment: false,
      },
      lastAssessedAt: null,
    };
    let savedPolicy = {
      _id: 'policy-1',
      insurer: 'Existing Insurer',
      policyNumber: 'OLD-1',
      coverageLimit: 250000,
      currency: 'INR',
      validFrom: '2020-01-01T00:00:00.000Z',
      validTo: '2099-01-01T00:00:00.000Z',
      notes: 'Existing policy notes',
    };
    api.getSites.mockResolvedValue([{ _id: 'site-1', name: 'Skyline' }]);
    api.getComplianceOverview.mockImplementation(async () => ({
      ...baseOverview,
      policy: savedPolicy,
    }));
    api.getComplianceHistory.mockResolvedValue([]);
    api.createInsurancePolicy.mockResolvedValue({});
    api.updateInsurancePolicy.mockResolvedValue({});
    api.runComplianceAssessment.mockResolvedValue({
      checks: [],
      assessment: { openViolations: 0 },
    });

    render(
      <MemoryRouter>
        <Compliance />
      </MemoryRouter>,
    );

    const user = userEvent.setup();
    expect(await screen.findByText('No compliance assessment yet')).toBeInTheDocument();

    const summary = await screen.findByTestId('policy-summary');
    expect(summary).toHaveTextContent('Existing Insurer');
    expect(summary).toHaveTextContent('OLD-1');
    expect(summary).toHaveTextContent('250,000 INR');
    expect(summary).toHaveTextContent('Active');
    // The entry form stays closed until the user chooses to edit.
    expect(screen.queryByLabelText('Insurer')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Add policy' }));
    expect(screen.getByLabelText('Insurer')).toHaveValue('');
    await user.type(screen.getByLabelText('Insurer'), 'Renewal Insurer');
    await user.type(screen.getByLabelText('Policy number'), 'NEW-2');
    await user.click(screen.getByRole('button', { name: 'Save policy' }));
    await waitFor(() =>
      expect(api.createInsurancePolicy).toHaveBeenCalledWith(
        expect.objectContaining({
          siteId: 'site-1',
          insurer: 'Renewal Insurer',
          policyNumber: 'NEW-2',
        }),
      ),
    );
    await waitFor(() => expect(screen.queryByLabelText('Insurer')).not.toBeInTheDocument());

    await user.click(screen.getByRole('button', { name: 'Edit policy' }));
    expect(screen.getByLabelText('Insurer')).toHaveValue('Existing Insurer');
    expect(screen.getByLabelText('Policy number')).toHaveValue('OLD-1');
    expect(screen.getByLabelText('Coverage limit')).toHaveValue(250000);
    expect(screen.getByLabelText('Valid to')).toHaveValue('2099-01-01');

    await user.clear(screen.getByLabelText('Insurer'));
    await user.type(screen.getByLabelText('Insurer'), 'SafeBuild Insurance');
    await user.clear(screen.getByLabelText('Policy number'));
    await user.type(screen.getByLabelText('Policy number'), 'POL-123');
    await user.clear(screen.getByLabelText('Coverage limit'));
    await user.type(screen.getByLabelText('Coverage limit'), '5000000');

    savedPolicy = {
      insurer: 'SafeBuild Insurance',
      policyNumber: 'POL-123',
      coverageLimit: 5000000,
      currency: 'INR',
      validFrom: '2026-01-01T00:00:00.000Z',
      validTo: '2099-01-01T00:00:00.000Z',
      notes: 'Saved policy notes',
    };

    await user.click(screen.getByRole('button', { name: 'Save policy' }));
    await waitFor(() =>
      expect(api.updateInsurancePolicy).toHaveBeenCalledWith(
        'policy-1',
        expect.objectContaining({
          siteId: 'site-1',
          insurer: 'SafeBuild Insurance',
          policyNumber: 'POL-123',
          coverageLimit: 5000000,
        }),
      ),
    );

    // Saving closes the form and the summary shows the updated policy.
    await waitFor(() => expect(screen.queryByLabelText('Insurer')).not.toBeInTheDocument());
    expect(screen.getByTestId('policy-summary')).toHaveTextContent('SafeBuild Insurance');
    expect(screen.getByTestId('policy-summary')).toHaveTextContent('POL-123');

    // Re-running the assessment reloads the overview without reopening the form.
    await user.click(screen.getByRole('button', { name: 'Run assessment' }));
    await waitFor(() => expect(api.runComplianceAssessment).toHaveBeenCalled());
    await waitFor(() => expect(api.getComplianceOverview).toHaveBeenCalledTimes(4));
    expect(screen.queryByLabelText('Insurer')).not.toBeInTheDocument();
    expect(screen.getByTestId('policy-summary')).toHaveTextContent('SafeBuild Insurance');
  });

  test('distinguishes expired and upcoming policies', async () => {
    const makeOverview = (policy) => ({
      site: { _id: 'site-1', name: 'Skyline' },
      assessment: null,
      checks: [],
      categories: [],
      insurance: null,
      policy,
      incidents: [],
      kpis: {
        complianceScore: null,
        openViolations: 0,
        insuranceRiskScore: null,
        insuranceRiskLevel: null,
        auditReadiness: 0,
        hasAssessment: false,
      },
      lastAssessedAt: null,
    });
    api.getSites.mockResolvedValue([{ _id: 'site-1', name: 'Skyline' }]);
    api.getComplianceHistory.mockResolvedValue([]);

    api.getComplianceOverview.mockResolvedValue(
      makeOverview({
        insurer: 'Expired Insurer',
        policyNumber: 'EXP-1',
        validFrom: '2020-01-01T00:00:00.000Z',
        validTo: '2021-01-01T00:00:00.000Z',
      }),
    );
    const first = render(
      <MemoryRouter>
        <Compliance />
      </MemoryRouter>,
    );
    expect(await screen.findByTestId('policy-summary')).toHaveTextContent('Expired');
    first.unmount();

    api.getComplianceOverview.mockResolvedValue(
      makeOverview({
        insurer: 'Upcoming Insurer',
        policyNumber: 'UPC-1',
        validFrom: '2099-01-01T00:00:00.000Z',
        validTo: '2100-01-01T00:00:00.000Z',
      }),
    );
    render(
      <MemoryRouter>
        <Compliance />
      </MemoryRouter>,
    );
    expect(await screen.findByTestId('policy-summary')).toHaveTextContent('Upcoming');
  });

  test('lets a new site record incidents and policy details before the first assessment', async () => {
    api.getSites.mockResolvedValue([{ _id: 'site-1', name: 'Skyline' }]);
    api.getComplianceOverview.mockResolvedValue({
      site: { _id: 'site-1', name: 'Skyline' },
      assessment: null,
      checks: [],
      categories: [],
      insurance: null,
      policy: null,
      incidents: [],
      kpis: {
        complianceScore: null,
        openViolations: 0,
        insuranceRiskScore: null,
        insuranceRiskLevel: null,
        auditReadiness: 0,
        hasAssessment: false,
      },
      lastAssessedAt: null,
    });
    api.getComplianceHistory.mockResolvedValue([]);

    render(
      <MemoryRouter>
        <Compliance />
      </MemoryRouter>,
    );

    expect(await screen.findByText('No compliance assessment yet')).toBeInTheDocument();
    // Evidence capture must be possible before the first run, otherwise the
    // policy and incident inputs could never influence the initial assessment.
    expect(screen.getByLabelText('Incident type')).toBeInTheDocument();
    expect(screen.getByText('Missing')).toBeInTheDocument();
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Add policy' }));
    expect(screen.getByLabelText('Insurer')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Download report' })).toBeDisabled();
  });

  test('lists multiple policies and gates extracted policies behind review', async () => {
    api.getSites.mockResolvedValue([{ _id: 'site-1', name: 'Skyline' }]);
    const activePolicy = {
      _id: 'policy-active',
      insurer: 'Active Insurer',
      policyName: "Contractor's All Risk",
      policyNumber: 'ACT-1',
      policyType: "Contractor's All Risk",
      coverageLimit: 5000000,
      currency: 'INR',
      validFrom: '2026-01-01T00:00:00.000Z',
      validTo: '2027-01-01T00:00:00.000Z',
      status: 'Active',
      verificationStatus: 'Confirmed',
    };
    const expiredPolicy = {
      _id: 'policy-expired',
      insurer: 'Expired Insurer',
      policyNumber: 'EXP-1',
      policyType: 'Public Liability',
      validFrom: '2020-01-01T00:00:00.000Z',
      validTo: '2021-01-01T00:00:00.000Z',
      status: 'Expired',
      verificationStatus: 'Confirmed',
    };
    api.getComplianceOverview.mockResolvedValue({
      site: { _id: 'site-1', name: 'Skyline' },
      assessment: null,
      checks: [],
      categories: [],
      insurance: null,
      policy: activePolicy,
      policies: [activePolicy, expiredPolicy],
      primaryPolicyId: 'policy-active',
      incidents: [],
      kpis: {
        complianceScore: null,
        openViolations: 0,
        insuranceRiskScore: null,
        insuranceRiskLevel: null,
        auditReadiness: 0,
        hasAssessment: false,
      },
      lastAssessedAt: null,
    });
    api.getComplianceHistory.mockResolvedValue([]);

    const extracted = {
      insurer: 'Extracted Insurer',
      policyName: 'Workmen Compensation',
      policyNumber: 'WC-9',
      policyType: 'Workmen Compensation',
      coverageLimit: 1000000,
      currency: 'INR',
      validFrom: '2026-04-01',
      validTo: '2027-03-31',
      insuredParty: 'Skyline Builders',
      projectDetails: 'Skyline Towers',
      coverageConditions: 'Workplace injury cover.',
      exclusions: 'War.',
      otherInfo: '',
      sourcePages: [1],
      sourceText: 'WORKMEN COMPENSATION INSURANCE POLICY',
      missingFields: [],
      extractionNotes: [],
    };
    const document = {
      _id: 'doc-1',
      originalName: 'policies.pdf',
      status: 'Requires Review',
      pageCount: 1,
      policyCount: 1,
      sourceAvailable: true,
    };
    api.getInsuranceDocuments.mockResolvedValue([document]);
    api.getInsuranceDocument.mockResolvedValue({ ...document, policies: [extracted] });
    api.confirmInsuranceExtraction.mockResolvedValue({ policies: [{ _id: 'policy-new' }] });

    render(
      <MemoryRouter>
        <Compliance />
      </MemoryRouter>,
    );

    expect(await screen.findByTestId('policy-summary')).toHaveTextContent('Active Insurer');
    expect(screen.getByTestId('policy-summary-policy-expired')).toHaveTextContent(
      'Expired Insurer',
    );
    expect(screen.getByTestId('policy-summary-policy-expired')).toHaveTextContent('Expired');
    expect(screen.getByTestId('insurance-documents')).toHaveTextContent('policies.pdf');

    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Review' }));

    expect(await screen.findByTestId('policy-review')).toHaveTextContent(
      'Review extracted policies',
    );
    expect(screen.getByDisplayValue('Extracted Insurer')).toBeInTheDocument();
    expect(screen.getByText('Source page(s): 1')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Confirm policies' }));
    await waitFor(() =>
      expect(api.confirmInsuranceExtraction).toHaveBeenCalledWith('doc-1', 'site-1', {
        reviewedBy: 'Supervisor',
        policies: [
          expect.objectContaining({
            insurer: 'Extracted Insurer',
            policyNumber: 'WC-9',
            coverageLimit: 1000000,
            sourcePages: [1],
          }),
        ],
      }),
    );
  });
});
