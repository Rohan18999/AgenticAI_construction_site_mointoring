import { describe, expect, test, vi, beforeEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../services/api.js', () => ({
  getSites: vi.fn(),
  getExecutiveOverview: vi.fn(),
  getExecutiveTrends: vi.fn(),
  runProjectWorkflow: vi.fn(),
  getExecutiveAlerts: vi.fn(),
  updateExecutiveAlertStatus: vi.fn(),
  getDeploymentStatus: vi.fn(),
  getIntelligenceOverview: vi.fn(),
  runIntelligenceAssessment: vi.fn(),
  getIntelligenceHistory: vi.fn(),
  getIntelligenceRun: vi.fn(),
  getProjectReports: vi.fn(),
  getLatestProjectReports: vi.fn(),
  generateProjectReports: vi.fn(),
  getProjectReport: vi.fn(),
  downloadProjectReportPdf: vi.fn(),
  projectReportPdfUrl: vi.fn((id) => `/api/reports/${id}/pdf`),
  errorMessage: vi.fn((error) => error?.message || 'Request failed'),
}));

import Executive from '../Executive.jsx';
import Reports from '../Reports.jsx';
import * as api from '../../services/api.js';

const site = { _id: 'site-1', name: 'Project Alpha', location: 'Hyderabad' };

const intelligence = {
  _id: 'intel-1',
  projectRiskScore: 61,
  projectRiskLevel: 'High',
  provisional: false,
  dataCompleteness: 100,
  generatedAt: '2026-12-08T09:00:00.000Z',
  summary: 'Project Alpha carries a consolidated High risk of 61/100.',
  methodology: {
    forecast: 'This is a rule-based early warning, not a guarantee that an incident will occur.',
  },
  counts: {
    hazards: { open: 3, criticalHigh: 3 },
    compliance: { score: 80, openViolations: 2 },
    insurance: { score: 78, level: 'High' },
    safety: { observations: 5 },
  },
};

const workflow = {
  _id: 'workflow-1',
  status: 'Completed',
  trigger: 'manual',
  durationMs: 92,
  startedAt: '2026-12-08T09:00:00.000Z',
  finishedAt: '2026-12-08T09:00:00.092Z',
  alertCount: 2,
  summary: 'Workflow completed',
  steps: [
    { key: 'collect', label: 'Collect M1-M3 evidence', status: 'Completed', detail: 'Evidence', durationMs: 3 },
    { key: 'intelligence', label: 'Run intelligence engine', status: 'Completed', detail: 'Scored', durationMs: 9 },
    { key: 'reports', label: 'Generate project reports', status: 'Completed', detail: 'Four reports', durationMs: 8 },
  ],
};

const report = {
  _id: 'report-1',
  reportType: 'executive',
  title: 'Executive Risk Summary — Project Alpha',
  status: 'Ready',
  reportVersion: 'm4-reporting-v1',
  generatedBy: 'Orchestrator',
  generatedAt: '2026-12-08T09:00:00.000Z',
  periodFrom: '2026-11-08T09:00:00.000Z',
  periodTo: '2026-12-08T09:00:00.000Z',
  summary: 'Project risk is 61/100 (High) driven by open PPE violations.',
  metrics: {
    projectRiskScore: 61,
    projectRiskLevel: 'High',
    openHazards: 3,
    dataCompleteness: 100,
  },
  sections: [
    {
      key: 'risk_position',
      title: 'Risk position',
      body: 'The consolidated score combines all four agents.',
      items: [],
    },
    {
      key: 'actions',
      title: 'Prioritised actions',
      items: [
        {
          label: 'Issue compliant helmets',
          value: 'P1',
          detail: 'Close the recurring helmet violation.',
          status: 'Open',
        },
      ],
    },
  ],
};

const executiveOverview = {
  hasIntelligence: true,
  kpis: {
    projectRiskScore: 61,
    projectRiskLevel: 'High',
    provisional: false,
    dataCompleteness: 100,
    openAlerts: 2,
    openSafetyAlerts: 1,
    openHazards: 3,
    criticalHighHazards: 3,
    complianceScore: 80,
    openViolations: 2,
    insuranceRiskScore: 78,
    insuranceRiskLevel: 'High',
    resolvedIncidents: 4,
    openIncidents: 1,
    lastIntelligenceAt: '2026-12-08T09:00:00.000Z',
  },
  intelligence,
  riskHistory: [
    { id: 'intel-1', score: 61, level: 'High', completeness: 100, generatedAt: '2026-12-08T09:00:00.000Z' },
  ],
  alerts: [
    {
      _id: 'alert-1',
      severity: 'High',
      priority: 'P1',
      category: 'project',
      title: 'Project risk is High',
      message: '61/100 consolidated project risk.',
      occurrences: 1,
      lastSeenAt: '2026-12-08T09:00:00.000Z',
    },
  ],
  alertSummary: { open: 2 },
  reports: [report],
  latestWorkflow: workflow,
  workflows: [workflow],
  agents: [
    { key: 'siteRisk', label: 'Site Risk Agent', status: 'Operational', metric: '3 open hazard(s)', detail: 'Hazard findings.', lastActivityAt: '2026-12-08T09:00:00.000Z' },
    { key: 'safety', label: 'Safety Agent', status: 'Operational', metric: '5 observation(s)', detail: 'PPE findings.', lastActivityAt: '2026-12-08T09:00:00.000Z' },
    { key: 'compliance', label: 'Compliance Agent', status: 'Operational', metric: '80%', detail: 'Requirement checks.', lastActivityAt: '2026-12-08T09:00:00.000Z' },
    { key: 'insurance', label: 'Insurance Agent', status: 'Operational', metric: '78/100', detail: 'Exposure model.', lastActivityAt: '2026-12-08T09:00:00.000Z' },
    { key: 'reporting', label: 'Reporting Agent', status: 'Operational', metric: '4/4 report types', detail: 'Reports.', lastActivityAt: '2026-12-08T09:00:00.000Z' },
    { key: 'orchestration', label: 'Orchestration', status: 'Operational', metric: 'Completed', detail: 'Workflow.', lastActivityAt: '2026-12-08T09:00:00.000Z' },
  ],
  modules: [
    { key: 'risk', label: 'Construction Risk Dashboard', path: '/hazards', status: 'Attention', metric: '3 open', detail: 'Hazard register.' },
    { key: 'executive', label: 'Executive Project Dashboard', path: '/executive', status: 'Operational', metric: '61/100', detail: 'Consolidated view.' },
  ],
  activity: [],
  recommendations: [
    {
      title: 'Close the helmet violation',
      action: 'Issue compliant helmets and verify the fix.',
      rationale: 'A PPE pattern is increasing.',
      priority: 'P1',
      dueInDays: 1,
      source: 'Safety Agent',
    },
  ],
  topRisks: [
    { key: 'hazard:ppe', title: 'Critical PPE hazard', detail: 'Helmet missing on three observations.', severity: 'Critical', score: 96, count: 3, source: 'Site Risk Agent', evidence: [] },
  ],
  patterns: [
    { key: 'ppe:helmet', title: 'Recurring helmet violation', occurrences: 4, recentCount: 3, previousCount: 1, trend: 'increasing', severity: 'Critical' },
  ],
  forecast: {
    score: 67,
    incidentLikelihood: 'High',
    confidence: 'High',
    rationale: 'Three open critical hazards and a rising PPE pattern.',
    drivers: ['Three open High/Critical hazards.'],
    disclaimer: 'This is a rule-based early warning, not a guarantee that an incident will occur.',
  },
  dataGaps: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  api.getSites.mockResolvedValue([site]);
  api.getExecutiveOverview.mockResolvedValue(executiveOverview);
  api.getExecutiveTrends.mockResolvedValue({
    riskHistory: [],
    complianceHistory: [],
    insuranceHistory: [],
    hazardSeries: [],
  });
  api.getLatestProjectReports.mockResolvedValue({ reports: [report, null, null, null] });
  api.getProjectReports.mockResolvedValue({ items: [report], total: 1, page: 1, limit: 50, pages: 1 });
  api.getProjectReport.mockResolvedValue({ report, site, intelligence });
  api.errorMessage.mockImplementation((error) => error?.message || 'Request failed');
});

describe('executive command center', () => {
  test('renders the consolidated score, agents, risks and forecast', async () => {
    render(
      <MemoryRouter>
        <Executive />
      </MemoryRouter>,
    );

    expect(await screen.findByTestId('executive-risk-score')).toHaveTextContent('61');
    expect(screen.getByTestId('agent-status')).toHaveTextContent('Reporting Agent');
    expect(screen.getByTestId('agent-status')).toHaveTextContent('Orchestration');
    expect(screen.getByTestId('executive-top-risks')).toHaveTextContent('Critical PPE hazard');
    expect(screen.getByTestId('executive-forecast')).toHaveTextContent('7-day early warning');
    expect(screen.getByTestId('executive-recommendations')).toHaveTextContent(
      'Close the helmet violation',
    );
    expect(screen.getByTestId('executive-alerts')).toHaveTextContent('Project risk is High');
    expect(screen.getByTestId('executive-modules')).toHaveTextContent(
      'Construction Risk Dashboard',
    );
    expect(api.getExecutiveOverview).toHaveBeenCalledWith(site._id);
  });

  test('runs the full workflow from the dashboard and announces the result', async () => {
    api.runProjectWorkflow.mockResolvedValue({
      duplicated: false,
      workflow,
      intelligence,
      reports: [report],
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <Executive />
      </MemoryRouter>,
    );

    await screen.findByTestId('executive-risk-score');
    await user.click(screen.getByRole('button', { name: /run full workflow/i }));

    await waitFor(() =>
      expect(api.runProjectWorkflow).toHaveBeenCalledWith(site._id, {
        requestedBy: 'Executive Dashboard',
      }),
    );
    expect(await screen.findByRole('status')).toHaveTextContent(/workflow completed/i);
  });

  test('acknowledges an executive alert', async () => {
    api.updateExecutiveAlertStatus.mockResolvedValue({ status: 'Acknowledged' });
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <Executive />
      </MemoryRouter>,
    );

    await screen.findByTestId('executive-alerts');
    await user.click(screen.getByRole('button', { name: /^acknowledge$/i }));

    await waitFor(() =>
      expect(api.updateExecutiveAlertStatus).toHaveBeenCalledWith(
        'alert-1',
        'Acknowledged',
        'Executive Dashboard',
      ),
    );
  });

  test('shows an empty state before the first intelligence run', async () => {
    api.getExecutiveOverview.mockResolvedValue({
      ...executiveOverview,
      hasIntelligence: false,
      intelligence: null,
      reports: [],
      alerts: [],
      recommendations: [],
      topRisks: [],
      patterns: [],
      forecast: null,
      riskHistory: [],
      latestWorkflow: null,
    });

    render(
      <MemoryRouter>
        <Executive />
      </MemoryRouter>,
    );

    expect(await screen.findByText(/no project intelligence yet/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /run the first workflow/i })).toBeInTheDocument();
  });
});

describe('report center', () => {
  test('lists the latest report types and generates new reports', async () => {
    api.generateProjectReports.mockResolvedValue({
      intelligence,
      reports: [report],
    });

    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <Reports />
      </MemoryRouter>,
    );

    expect((await screen.findAllByText('Executive summary')).length).toBeGreaterThan(0);
    expect(screen.getByTestId('report-list')).toHaveTextContent(
      'Executive Risk Summary — Project Alpha',
    );

    await user.click(screen.getByRole('button', { name: /generate reports/i }));

    await waitFor(() =>
      expect(api.generateProjectReports).toHaveBeenCalledWith(site._id, {
        refresh: true,
        generatedBy: 'Reports center',
      }),
    );
    expect(await screen.findByRole('status')).toHaveTextContent(/1 report\(s\) generated/i);
  });

  test('opens a report from the history list and shows its sections', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <Reports />
      </MemoryRouter>,
    );

    await screen.findByTestId('report-list');
    await user.click(screen.getAllByRole('button', { name: /^view$/i })[0]);

    expect(await screen.findByTestId('report-detail')).toHaveTextContent('Risk position');
    expect(screen.getByTestId('report-detail')).toHaveTextContent('Issue compliant helmets');
    expect(api.getProjectReport).toHaveBeenCalledWith('report-1');
  });

  test('deep links to a report through the query string', async () => {
    render(
      <MemoryRouter initialEntries={['/reports?report=report-1']}>
        <Reports />
      </MemoryRouter>,
    );

    expect(await screen.findByTestId('report-detail')).toHaveTextContent(
      'Executive Risk Summary — Project Alpha',
    );
    expect(api.getProjectReport).toHaveBeenCalledWith('report-1');
  });
});
