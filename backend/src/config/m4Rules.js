/**
 * Milestone 4 — Reporting Intelligence & Enterprise Deployment.
 *
 * Every value here is deliberately deterministic and explainable. The engine
 * never invents a probability, a premium or an incident. It combines the
 * findings already produced by M1–M3 into a project-level assessment and an
 * early-warning forecast with an explicit confidence level.
 */

export const M4_ENGINE_VERSION = 'm4-intelligence-v1';
export const M4_REPORT_VERSION = 'm4-reporting-v1';
export const M4_ORCHESTRATION_VERSION = 'm4-orchestration-v1';

/** Weights are re-normalised over the components that actually have data. */
export const PROJECT_RISK_WEIGHTS = {
  hazards: 30,
  safety: 25,
  compliance: 25,
  insurance: 20,
};

export const PROJECT_RISK_BANDS = [
  { min: 80, level: 'Critical', tone: 'critical' },
  { min: 60, level: 'High', tone: 'warning' },
  { min: 35, level: 'Medium', tone: 'warning' },
  { min: 0, level: 'Low', tone: 'ok' },
];

export const RISK_SEVERITY_RANK = {
  Low: 1,
  Medium: 2,
  High: 3,
  Critical: 4,
};

export const OPEN_HAZARD_STATUSES = ['Open', 'Acknowledged', 'In Progress'];
export const OPEN_INCIDENT_STATUSES = ['Open', 'Under Review'];
export const OPEN_ALERT_STATUSES = ['Open', 'Acknowledged'];

/** Points per open hazard risk band, used by the hazard component. */
export const HAZARD_POINTS = { Low: 1, Medium: 2, High: 4, Critical: 8 };

export const REPORT_TYPES = [
  {
    key: 'daily',
    label: 'Daily Site Report',
    short: 'Daily',
    description:
      'What happened on site today: new hazards, worker observations, violations, incidents and the actions they require.',
  },
  {
    key: 'executive',
    label: 'Executive Risk Summary',
    short: 'Executive',
    description:
      'The project-level risk position, the highest-risk areas, forecast and the decisions management should take.',
  },
  {
    key: 'audit',
    label: 'Audit-Ready Documentation',
    short: 'Audit',
    description:
      'Traceable findings, evidence references, compliance results, policy status and the limitations of the evidence.',
  },
  {
    key: 'health',
    label: 'Project Health Report',
    short: 'Health',
    description:
      'Component health, recurring patterns, forecast, agent performance and data quality for the whole project.',
  },
  {
    key: 'incident',
    label: 'Per-Incident Report',
    short: 'Incident',
    description:
      'One incident in detail: what was recorded, its severity and zone, the evidence trail and the corrective actions. Generated on request per incident.',
    onDemand: true,
  },
];

export const REPORT_TYPE_KEYS = REPORT_TYPES.map((item) => item.key);

/** Report types generated automatically by the workflow. */
export const DEFAULT_REPORT_TYPE_KEYS = REPORT_TYPES.filter((item) => !item.onDemand).map(
  (item) => item.key,
);

export const RECOMMENDATION_PRIORITIES = ['P1', 'P2', 'P3'];

export function projectRiskBand(score) {
  if (score == null || !Number.isFinite(score)) return 'Unknown';
  return PROJECT_RISK_BANDS.find((band) => score >= band.min)?.level || 'Low';
}

export function projectRiskTone(level) {
  if (level === 'Critical') return 'critical';
  if (level === 'High') return 'warning';
  if (level === 'Medium') return 'warning';
  return 'ok';
}

export function reportTypeLabel(key) {
  return REPORT_TYPES.find((item) => item.key === key)?.label || key;
}

export function reportTypeKeys(value) {
  if (!value) return [...DEFAULT_REPORT_TYPE_KEYS];
  const values = Array.isArray(value) ? value : [value];
  return [...new Set(values.map((item) => String(item).trim()).filter((item) =>
    REPORT_TYPE_KEYS.includes(item),
  ))];
}

export const M4_METHODOLOGY = {
  engine:
    'Deterministic project-risk aggregation: hazards 30%, worker safety 25%, compliance 25% and insurance exposure 20%. Weights are re-normalised over components that have evidence, and data completeness is reported separately.',
  forecast:
    'Rule-based early warning for the next 7 days. It combines the current project score, recent trend, open critical hazards, repeat patterns and open compliance violations. It is a warning, not a prediction that an incident will occur.',
  reporting:
    'Reports are generated server-side from the stored intelligence run and the underlying M1–M3 evidence. They never add a finding that is not present in the source records.',
};

export default {
  M4_ENGINE_VERSION,
  M4_REPORT_VERSION,
  M4_ORCHESTRATION_VERSION,
  PROJECT_RISK_WEIGHTS,
  PROJECT_RISK_BANDS,
  RISK_SEVERITY_RANK,
  OPEN_HAZARD_STATUSES,
  OPEN_INCIDENT_STATUSES,
  OPEN_ALERT_STATUSES,
  HAZARD_POINTS,
  REPORT_TYPES,
  REPORT_TYPE_KEYS,
  DEFAULT_REPORT_TYPE_KEYS,
  RECOMMENDATION_PRIORITIES,
  projectRiskBand,
  projectRiskTone,
  reportTypeLabel,
  reportTypeKeys,
  M4_METHODOLOGY,
};
