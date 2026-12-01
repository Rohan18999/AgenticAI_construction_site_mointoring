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
  fileUrl: vi.fn((path) => (path ? `/api/monitoring/files/${path}` : '')),
  errorMessage: vi.fn((error) => error?.message || 'Request failed'),
}));

import Dashboard from '../Dashboard.jsx';
import HazardDetail from '../HazardDetail.jsx';
import Hazards from '../Hazards.jsx';
import Monitoring from '../Monitoring.jsx';
import Safety from '../Safety.jsx';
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
