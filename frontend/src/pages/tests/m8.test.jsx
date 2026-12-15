import { describe, expect, test, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../services/api.js', () => ({
  getOverview: vi.fn(),
  getRiskDistribution: vi.fn(),
  getCategoryDistribution: vi.fn(),
  getHazardTrends: vi.fn(),
  getSites: vi.fn(),
  getSiteSummary: vi.fn(),
  getSafetyOverview: vi.fn(),
  getSafetyAlerts: vi.fn(),
  getRiskHeatmap: vi.fn(),
  getZoneRiskMap: vi.fn(),
  getRecommendations: vi.fn(),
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
  getComplianceOverview: vi.fn(),
  getInsuranceCase: vi.fn(),
  getInsurancePolicies: vi.fn(),
  runComplianceAssessment: vi.fn(),
  errorMessage: vi.fn((error) => error?.message || 'Request failed'),
}));

import Dashboard from '../Dashboard.jsx';
import Workflows from '../Workflows.jsx';
import Notifications from '../Notifications.jsx';
import Insurance from '../Insurance.jsx';
import * as api from '../../services/api.js';

const site = { _id: 'site-1', name: 'Project Alpha', location: 'Hyderabad' };

const heatmap = {
  windowDays: 90,
  inherent: {
    cells: [{ likelihood: 5, severity: 4, count: 2, band: 'Critical' }],
  },
  residual: {
    cells: [{ likelihood: 3, severity: 4, count: 1, band: 'High' }],
  },
  definitions: {
    inherent: 'Every hazard recorded in the window.',
    residual: 'Hazards that are still open.',
  },
};

const zoneMap = {
  zones: [
    {
      name: 'Excavation north',
      riskIndex: 100,
      riskLevel: 'Critical',
      openHazards: 2,
      criticalAlerts: 1,
      incidents: 0,
      highRisk: true,
    },
  ],
  highRiskZones: [{ name: 'Excavation north', riskIndex: 100, riskLevel: 'Critical' }],
};

const recommendations = {
  recommendations: [
    {
      key: 'P1:close-helmet-gap',
      priority: 'P1',
      title: 'Close the helmet violation',
      action: 'Issue compliant helmets and verify the fix.',
      task: { status: 'Open', owner: 'Safety Officer', overdue: false },
    },
  ],
  summary: { total: 1, p1: 1, p2: 0, p3: 0, tracked: 1, open: 1, overdue: 0 },
};

beforeEach(() => {
  vi.clearAllMocks();
  api.getSites.mockResolvedValue([site]);
  api.getSiteSummary.mockResolvedValue(null);
  api.getOverview.mockResolvedValue({ sites: 1, analyzedImages: 2, totalHazards: 5, openHazards: 2 });
  api.getRiskDistribution.mockResolvedValue([]);
  api.getHazardTrends.mockResolvedValue([]);
  api.getCategoryDistribution.mockResolvedValue([]);
  api.getSafetyOverview.mockResolvedValue({ complianceRate: 80, openAlerts: 0 });
  api.getSafetyAlerts.mockResolvedValue({ items: [] });
  api.getRiskHeatmap.mockResolvedValue(heatmap);
  api.getZoneRiskMap.mockResolvedValue(zoneMap);
  api.getRecommendations.mockResolvedValue(recommendations);
  api.errorMessage.mockImplementation((error) => error?.message || 'Request failed');
});

describe('risk dashboard visuals', () => {
  test('renders the probability × impact heatmap and switches to residual', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>,
    );

    const grid = await screen.findByRole('table', { name: /risk heatmap/i });
    await waitFor(() => expect(api.getRiskHeatmap).toHaveBeenCalled());
    expect(within(grid).getByTitle(/Probability 5 × Impact 4 = 20 \(Critical\) · 2 hazard/i)).toBeInTheDocument();
    expect(screen.getByText(/Every hazard recorded in the window\./)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Residual' }));
    expect(
      within(grid).getByTitle(/Probability 3 × Impact 4 = 12 \(High\) · 1 hazard/i),
    ).toBeInTheDocument();
    expect(screen.getByText(/Hazards that are still open\./)).toBeInTheDocument();
  });

  test('ranks high-risk zones and shows recommendation task ownership', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <Dashboard />
      </MemoryRouter>,
    );

    await screen.findByRole('link', { name: /analyse media/i });
    await user.selectOptions(screen.getByLabelText('Choose a site'), site._id);

    expect(await screen.findByText('Excavation north')).toBeInTheDocument();
    expect(await screen.findByText('Close the helmet violation')).toBeInTheDocument();
    expect(screen.getByText(/Open · Safety Officer/)).toBeInTheDocument();
    expect(api.getZoneRiskMap).toHaveBeenCalledWith(site._id);
    expect(api.getRecommendations).toHaveBeenCalledWith(site._id);
  });
});

describe('mitigation register', () => {
  test('syncs recommendations and updates task status', async () => {
    const task = {
      _id: 'task-1',
      priority: 'P1',
      title: 'Close the helmet violation',
      action: 'Issue compliant helmets.',
      status: 'Open',
      owner: 'Safety Officer',
      dueAt: '2026-12-20T00:00:00.000Z',
      source: 'Safety Agent',
    };
    api.getMitigationTasks.mockResolvedValue({ items: [task] });
    api.getMitigationSummary.mockResolvedValue({
      open: 1,
      inProgress: 0,
      blocked: 0,
      overdue: 0,
      dueSoon: 1,
      closureRate: 0,
      meanClosureDays: null,
      byPriority: { P1: 1, P2: 0, P3: 0 },
    });
    api.syncMitigationTasks.mockResolvedValue({ created: 0, updated: 1 });
    api.updateMitigationTask.mockResolvedValue({ ...task, status: 'In Progress' });

    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <Workflows />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Close the helmet violation')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /sync recommendations/i }));
    await waitFor(() => expect(api.syncMitigationTasks).toHaveBeenCalledWith(site._id));
    expect(await screen.findByText(/0 created, 1 refreshed/)).toBeInTheDocument();

    await user.selectOptions(
      screen.getByLabelText('Update status for Close the helmet violation'),
      'In Progress',
    );
    await waitFor(() =>
      expect(api.updateMitigationTask).toHaveBeenCalledWith('task-1', {
        status: 'In Progress',
        closureNote: '',
        updatedBy: 'Supervisor',
      }),
    );
  });
});

describe('notification center', () => {
  test('shows channel configuration and records unconfigured channels as skipped', async () => {
    api.getNotificationConfig.mockResolvedValue({
      channels: [
        { key: 'email', label: 'Email', configured: false, detail: 'SMTP not set' },
        { key: 'slack', label: 'Slack', configured: true, detail: 'Webhook set' },
      ],
      events: [
        {
          key: 'safety_alert',
          label: 'Safety alert',
          description: 'Dispatched when a safety alert is opened.',
          defaultChannels: ['email'],
          escalateAt: '30 min',
        },
      ],
    });
    api.getNotifications.mockResolvedValue({
      items: [
        {
          _id: 'notif-1',
          channel: 'email',
          recipient: 'safety@example.com',
          recipientName: 'Safety Officer',
          category: 'safety_alert',
          severity: 'High',
          status: 'Skipped',
          detail: 'Email transport is not configured.',
          createdAt: '2026-12-10T10:00:00.000Z',
        },
      ],
    });
    api.getNotificationSummary.mockResolvedValue({
      sent: 0,
      skipped: 1,
      failed: 0,
      pending: 0,
      lastSentAt: null,
    });
    api.sendTestNotification.mockResolvedValue({
      sent: 1,
      skipped: 1,
      failed: 0,
      channels: [
        { channel: 'email', label: 'Email', recipient: 'ops@example.com', status: 'Skipped', detail: 'Not configured' },
        { channel: 'slack', label: 'Slack', recipient: 'https://hooks.slack.test', status: 'Sent', detail: '' },
      ],
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <Notifications />
      </MemoryRouter>,
    );

    expect(await screen.findByText('Safety alert')).toBeInTheDocument();
    expect(screen.getByText('Not configured')).toBeInTheDocument();
    expect(screen.getAllByText('Skipped').length).toBeGreaterThan(0);
    expect(screen.getByText('safety@example.com')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /send test/i }));
    expect(await screen.findByText(/1 sent, 1 skipped/)).toBeInTheDocument();
    expect(api.sendTestNotification).toHaveBeenCalledWith(undefined);
  });
});

describe('insurance dashboard', () => {
  test('renders the exposure score, factors and coverage gaps', async () => {
    api.getInsuranceCase.mockResolvedValue({
      riskScore: 72,
      riskLevel: 'High',
      claimRisk: 'High',
      severity: 'Critical',
      exposureSummary: 'Exposure is High at 72/100.',
      factors: [
        { key: 'hazards', label: 'Hazard exposure', weight: 30, score: 80, detail: 'Two critical hazards are open.' },
      ],
      incidentSummary: { count: 1, openCount: 1 },
      coverage: {
        status: 'Partial',
        coverageLimit: 500000,
        currency: 'USD',
        gaps: ['No completed inspection evidence.'],
      },
      recommendations: ['Complete the overdue inspection.'],
    });
    api.getInsurancePolicies.mockResolvedValue([
      { _id: 'policy-1', verificationStatus: 'Confirmed', policyNumber: 'POL-1' },
    ]);
    api.getComplianceOverview.mockResolvedValue({
      assessment: { complianceScore: 80 },
      checks: [{ status: 'Non-compliant' }, { status: 'Pending' }],
    });

    render(
      <MemoryRouter>
        <Insurance />
      </MemoryRouter>,
    );

    expect(await screen.findByText('72')).toBeInTheDocument();
    expect(screen.getAllByText('High').length).toBeGreaterThan(0);
    expect(screen.getByText('Hazard exposure')).toBeInTheDocument();
    expect(screen.getByText('No completed inspection evidence.')).toBeInTheDocument();
    expect(screen.getByText('Complete the overdue inspection.')).toBeInTheDocument();
    expect(screen.getByText(/never estimates premiums/i)).toBeInTheDocument();
    expect(api.getInsuranceCase).toHaveBeenCalledWith(site._id);
  });
});
