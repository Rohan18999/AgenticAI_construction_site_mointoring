import { M4_REPORT_VERSION, REPORT_TYPES } from '../config/m4Rules.js';

const DAY_MS = 24 * 60 * 60 * 1000;

function toDate(value) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function within(value, from, to) {
  const date = toDate(value);
  return Boolean(date && date >= from && date <= to);
}

function formatDate(value) {
  const date = toDate(value);
  return date ? date.toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : 'Not recorded';
}

function section(key, title, body = '', options = {}) {
  return {
    key,
    title,
    body,
    items: options.items || [],
    bullets: options.bullets || [],
    data: options.data || null,
  };
}

function item(label, detail, options = {}) {
  return {
    label,
    detail,
    value: options.value ?? null,
    status: options.status || '',
    refId: options.refId || '',
    path: options.path || '',
  };
}

function metricRows(intelligence) {
  return {
    projectRiskScore: intelligence.projectRiskScore,
    projectRiskLevel: intelligence.projectRiskLevel,
    dataCompleteness: intelligence.dataCompleteness,
    provisional: intelligence.provisional,
    openHazards: intelligence.counts.hazards.open,
    criticalHighHazards: intelligence.counts.hazards.criticalHigh,
    observations: intelligence.counts.safety.observations,
    violations: intelligence.counts.safety.violations,
    repeatViolations: intelligence.counts.safety.repeatViolations,
    openAlerts: intelligence.counts.safety.openAlerts,
    complianceScore: intelligence.counts.compliance.score,
    openViolations: intelligence.counts.compliance.openViolations,
    insuranceScore: intelligence.counts.insurance.score,
    insuranceLevel: intelligence.counts.insurance.level,
    incidents: intelligence.counts.incidents.total,
    openIncidents: intelligence.counts.incidents.open,
    forecastLikelihood: intelligence.forecast.incidentLikelihood,
    forecastScore: intelligence.forecast.score,
  };
}

function riskItems(intelligence, limit = 6) {
  return intelligence.topRisks.slice(0, limit).map((risk) =>
    item(risk.title, `${risk.severity} · ${risk.count} record(s) · ${risk.detail}`, {
      value: risk.score,
      status: risk.severity,
      refId: risk.evidence?.[0]?.refId || '',
      path: risk.evidence?.[0]?.path || '',
    }),
  );
}

function recommendationItems(intelligence, limit = 6) {
  return intelligence.recommendations.slice(0, limit).map((recommendation) =>
    item(recommendation.title, `${recommendation.priority} · ${recommendation.action}`, {
      value: recommendation.dueInDays == null ? null : `${recommendation.dueInDays}d`,
      status: recommendation.priority,
      refId: recommendation.source,
    }),
  );
}

function dailyReport({ site, intelligence, evidence, now }) {
  const from = new Date(now.getTime() - DAY_MS);
  const newHazards = (evidence.hazards || []).filter((hazard) =>
    within(hazard.detectedAt || hazard.createdAt, from, now),
  );
  const newAssessments = (evidence.assessments || []).filter((assessment) =>
    within(assessment.createdAt, from, now),
  );
  const newViolations = newAssessments.reduce(
    (sum, assessment) => sum + (assessment.violations?.length || 0),
    0,
  );
  const newIncidents = (evidence.incidents || []).filter((incident) =>
    within(incident.occurredAt || incident.createdAt, from, now),
  );
  const newAlerts = (evidence.alerts || []).filter((alert) =>
    within(alert.lastSeenAt || alert.createdAt, from, now),
  );

  return {
    reportType: 'daily',
    title: `Daily Site Report — ${site.name}`,
    periodFrom: from,
    periodTo: now,
    summary: `${site.name} recorded ${newHazards.length} new hazard(s), ${newAssessments.length} worker observation(s) with ${newViolations} PPE violation(s) and ${newIncidents.length} incident(s) in the last 24 hours. The current project risk is ${intelligence.projectRiskScore ?? 'not scoreable'}/100 (${intelligence.projectRiskLevel}).`,
    sections: [
      section(
        'site_activity',
        'Site activity in the reporting period',
        `Monitoring media analysed: ${intelligence.counts.media.analyzed}. Last media analysis: ${formatDate(intelligence.counts.media.lastAnalyzedAt)}.`,
        {
          items: [
            item('New hazards', `${newHazards.length} detected in the last 24 hours`, {
              value: newHazards.length,
              path: '/hazards',
            }),
            item('Worker observations', `${newAssessments.length} in the last 24 hours`, {
              value: newAssessments.length,
              path: '/safety',
            }),
            item('PPE violations', `${newViolations} explicit violation(s)`, {
              value: newViolations,
              path: '/safety',
            }),
            item('New incidents', `${newIncidents.length} recorded`, {
              value: newIncidents.length,
              path: '/compliance',
            }),
          ],
        },
      ),
      section(
        'hazards',
        'Site Risk Agent findings',
        `${intelligence.counts.hazards.open} hazard(s) remain open, including ${intelligence.counts.hazards.criticalHigh} High/Critical.`,
        {
          items: newHazards.length
            ? newHazards.slice(0, 8).map((hazard) =>
                item(
                  hazard.hazardType || hazard.className || 'Hazard',
                  `${hazard.riskLevel} · S${hazard.severity} × L${hazard.likelihood} = ${hazard.riskScore}`,
                  {
                    value: hazard.riskScore,
                    status: hazard.riskLevel,
                    refId: String(hazard._id),
                    path: `/hazards/${hazard._id}`,
                  },
                ),
              )
            : riskItems(intelligence),
        },
      ),
      section(
        'worker_safety',
        'Safety Agent findings',
        intelligence.counts.safety.complianceRate == null
          ? 'No worker observation is available.'
          : `${intelligence.counts.safety.complianceRate}% of worker observations were compliant; ${intelligence.counts.safety.violations} violation(s) and ${intelligence.counts.safety.repeatViolations} repeat violation(s) were recorded.`,
        {
          items: newAssessments.slice(0, 8).map((assessment) =>
            item(
              assessment.workerCode || 'Worker observation',
              assessment.compliant
                ? 'Compliant PPE observation'
                : `${(assessment.violations || []).length} violation(s) · ${assessment.severity || 'Unknown'} severity`,
              {
                status: assessment.compliant ? 'Compliant' : 'Non-compliant',
                refId: String(assessment._id),
                path: '/safety',
              },
            ),
          ),
          bullets: (evidence.alerts || [])
            .filter((alert) => alert.status !== 'Resolved')
            .slice(0, 6)
            .map(
              (alert) =>
                `${alert.severity} · ${alert.title} · ${alert.status} · ${alert.occurrences || 1} occurrence(s)`,
            ),
        },
      ),
      section(
        'compliance_insurance',
        'Compliance and insurance position',
        `Compliance score: ${intelligence.counts.compliance.score == null ? 'not verifiable' : `${intelligence.counts.compliance.score}%`}. Open violations: ${intelligence.counts.compliance.openViolations}. Insurance exposure: ${intelligence.counts.insurance.score == null ? 'not assessed' : `${intelligence.counts.insurance.score}/100 (${intelligence.counts.insurance.level})`}.`,
        {
          items: [
            item('Compliance score', `${intelligence.counts.compliance.score ?? 'Not verifiable'}`, {
              value: intelligence.counts.compliance.score,
              path: '/compliance',
            }),
            item('Open violations', `${intelligence.counts.compliance.openViolations}`, {
              value: intelligence.counts.compliance.openViolations,
              path: '/compliance',
            }),
            item('Insurance exposure', `${intelligence.counts.insurance.score ?? 'Not assessed'}/100`, {
              value: intelligence.counts.insurance.score,
              status: intelligence.counts.insurance.level || '',
              path: '/compliance',
            }),
          ],
        },
      ),
      section(
        'incidents',
        'Incident register',
        newIncidents.length
          ? `${newIncidents.length} incident(s) were recorded in the last 24 hours.`
          : 'No incident was recorded in the last 24 hours.',
        {
          items: newIncidents.slice(0, 8).map((incident) =>
            item(incident.incidentType, `${incident.severity} · ${incident.status}`, {
              status: incident.status,
              refId: String(incident._id),
              path: '/compliance',
            }),
          ),
        },
      ),
      section('actions', 'Actions for the next shift', '', {
        items: recommendationItems(intelligence, 5),
      }),
      section(
        'data_notes',
        'Data notes',
        intelligence.dataGaps.length
          ? `${intelligence.dataGaps.length} evidence gap(s) affect this report.`
          : 'All four agent inputs were available for this report.',
        { bullets: intelligence.dataGaps },
      ),
    ],
    metrics: {
      ...metricRows(intelligence),
      newHazards: newHazards.length,
      newObservations: newAssessments.length,
      newViolations,
      newIncidents: newIncidents.length,
      newAlerts: newAlerts.length,
    },
  };
}

function executiveReport({ site, intelligence }) {
  const topRisk = intelligence.topRisks[0];
  const priorityAction = intelligence.recommendations[0];
  return {
    reportType: 'executive',
    title: `Executive Risk Summary — ${site.name}`,
    periodFrom: new Date(intelligence.generatedAt.getTime() - (intelligence.evidenceWindowDays || 30) * DAY_MS),
    periodTo: intelligence.generatedAt,
    summary: `${site.name} is at ${intelligence.projectRiskScore ?? 'not scoreable'}/100 project risk (${intelligence.projectRiskLevel}). ${
      topRisk ? `The highest-risk area is "${topRisk.title}".` : 'No single risk dominates the current evidence.'
    } ${priorityAction ? `Priority action: ${priorityAction.action}` : ''}`,
    sections: [
      section(
        'risk_position',
        'Overall project risk',
        `The Construction Risk Intelligence Engine consolidated ${intelligence.counts.hazards.open} open hazard(s), ${intelligence.counts.safety.observations} worker observation(s), ${intelligence.counts.compliance.openViolations} open compliance violation(s) and insurance exposure of ${intelligence.counts.insurance.score ?? 'not assessed'}/100. Data completeness is ${intelligence.dataCompleteness}%${intelligence.provisional ? ' and the score is provisional.' : '.'}`,
        {
          items: intelligence.components.map((component) =>
            item(
              component.label,
              component.detail,
              {
                value: component.score == null ? 'No data' : `${component.score}/100`,
                status: component.available ? 'Available' : 'Missing',
              },
            ),
          ),
        },
      ),
      section(
        'highest_risks',
        'Highest-risk areas',
        'Risks are ordered by consolidated severity and score. Every item links back to the underlying M1–M3 evidence.',
        { items: riskItems(intelligence, 8) },
      ),
      section(
        'compliance',
        'Compliance status',
        `Compliance score ${intelligence.counts.compliance.score == null ? 'is not verifiable' : `is ${intelligence.counts.compliance.score}%`}. ${intelligence.counts.compliance.openViolations} open violation(s); audit readiness ${intelligence.counts.compliance.auditReadiness}%.`,
        {
          bullets: (intelligence.topRisks || [])
            .filter((risk) => risk.source === 'Compliance Agent')
            .slice(0, 6)
            .map((risk) => `${risk.severity}: ${risk.title} — ${risk.detail}`),
        },
      ),
      section(
        'insurance',
        'Insurance exposure',
        intelligence.counts.insurance.score == null
          ? 'No insurance assessment is available.'
          : `Exposure is ${intelligence.counts.insurance.score}/100 (${intelligence.counts.insurance.level}); claim risk is ${intelligence.counts.insurance.claimRisk}. Policy status: ${intelligence.counts.insurance.policyStatus || 'not recorded'}.`,
      ),
      section(
        'forecast',
        '7-day early warning',
        intelligence.forecast.rationale,
        {
          bullets: [
            ...intelligence.forecast.drivers,
            `Confidence: ${intelligence.forecast.confidence}.`,
            intelligence.forecast.disclaimer,
          ],
        },
      ),
      section('actions', 'Recommended management actions', '', {
        items: recommendationItems(intelligence, 8),
      }),
      section(
        'confidence',
        'Confidence and limitations',
        intelligence.provisional
          ? 'The project score is provisional because one or more agent inputs are missing or the evidence does not cover enough of the weighting model.'
          : 'All four agent inputs were available for this assessment.',
        { bullets: intelligence.dataGaps },
      ),
    ],
    metrics: metricRows(intelligence),
  };
}

function auditReport({ site, intelligence, evidence }) {
  const checks = evidence.compliance?.checks || [];
  const policies = evidence.policies || [];
  const incidents = evidence.incidents || [];
  const alerts = evidence.alerts || [];
  const hazards = evidence.hazards || [];

  return {
    reportType: 'audit',
    title: `Audit-Ready Documentation — ${site.name}`,
    periodFrom: new Date(intelligence.generatedAt.getTime() - (intelligence.evidenceWindowDays || 30) * DAY_MS),
    periodTo: intelligence.generatedAt,
    summary: `Audit record for ${site.name}. The package contains ${hazards.length} hazard record(s), ${checks.length} compliance finding(s), ${incidents.length} incident(s), ${alerts.length} PPE alert(s) and ${policies.length} policy record(s). Every item is traceable to its stored source record.`,
    sections: [
      section(
        'evidence_register',
        'Evidence register',
        'Counts are the records the agents actually used. No finding is added by the Reporting Agent.',
        {
          items: [
            item('Hazard records', `${hazards.length}`, { value: hazards.length, path: '/hazards' }),
            item('Safety assessments', `${intelligence.counts.safety.observations}`, {
              value: intelligence.counts.safety.observations,
              path: '/safety',
            }),
            item('PPE alerts', `${alerts.length}`, { value: alerts.length, path: '/safety' }),
            item('Compliance findings', `${checks.length}`, { value: checks.length, path: '/compliance' }),
            item('Incidents', `${incidents.length}`, { value: incidents.length, path: '/compliance' }),
            item('Policy records', `${policies.length}`, { value: policies.length, path: '/compliance' }),
          ],
        },
      ),
      section(
        'hazard_register',
        'Hazard register',
        `${intelligence.counts.hazards.open} of ${hazards.length} hazard(s) are open.`,
        {
          items: hazards.slice(0, 20).map((hazard) =>
            item(
              hazard.hazardType || hazard.className || 'Hazard',
              `${hazard.category} · ${hazard.riskLevel} · S${hazard.severity} × L${hazard.likelihood} = ${hazard.riskScore} · ${hazard.status} · ${formatDate(hazard.detectedAt)}`,
              {
                value: hazard.riskScore,
                status: hazard.status,
                refId: String(hazard._id),
                path: `/hazards/${hazard._id}`,
              },
            ),
          ),
        },
      ),
      section(
        'safety_register',
        'Worker safety register',
        'Violations are evidence-based; PPE that was not visible is recorded as unverified, not as a violation.',
        {
          items: alerts.slice(0, 20).map((alert) =>
            item(alert.title || 'PPE alert', `${alert.severity} · ${alert.status} · ${alert.occurrences || 1} occurrence(s)`, {
              status: alert.status,
              refId: String(alert._id),
              path: '/safety',
            }),
          ),
        },
      ),
      section(
        'compliance_findings',
        'Compliance findings',
        `${checks.filter((check) => check.status === 'Non-compliant').length} non-compliant requirement(s); ${checks.filter((check) => check.status === 'Pending').length} pending.`,
        {
          items: checks.map((check) =>
            item(check.requirementName, `${check.category} · ${check.status} · weight ${check.weight} · ${check.violation || check.finding || ''}`, {
              status: check.status,
              refId: String(check._id || check.requirementKey),
              path: '/compliance',
            }),
          ),
        },
      ),
      section(
        'incident_register',
        'Incident register',
        `${incidents.length} incident(s) recorded; ${intelligence.counts.incidents.open} still open.`,
        {
          items: incidents.slice(0, 20).map((incident) =>
            item(incident.incidentType, `${incident.severity} · ${incident.status} · ${formatDate(incident.occurredAt)}`, {
              status: incident.status,
              refId: String(incident._id),
              path: '/compliance',
            }),
          ),
        },
      ),
      section(
        'insurance_policies',
        'Insurance policy records',
        'Only confirmed records are used by the Insurance Agent. Uploaded extractions awaiting review are excluded.',
        {
          items: policies.slice(0, 20).map((policy) =>
            item(policy.insurer || policy.policyName || 'Insurance policy', `${policy.policyNumber || 'Policy number not recorded'} · ${policy.verificationStatus || 'Confirmed'}`, {
              status: policy.verificationStatus || 'Confirmed',
              refId: String(policy._id),
              path: '/compliance',
            }),
          ),
        },
      ),
      section(
        'methodology',
        'Methodology',
        'Project risk is a weighted aggregation of the existing M1–M3 agents. The early-warning forecast is a rule-based warning, not a statistical prediction.',
        {
          bullets: [
            `Engine version: ${intelligence.engineVersion}`,
            intelligence.methodology?.engine || '',
            intelligence.methodology?.forecast || '',
            intelligence.methodology?.reporting || '',
          ].filter(Boolean),
        },
      ),
      section(
        'limitations',
        'Limitations and data gaps',
        'The report records what the platform could and could not verify.',
        { bullets: intelligence.dataGaps.length ? intelligence.dataGaps : ['No evidence gap was detected.'] },
      ),
    ],
    metrics: metricRows(intelligence),
  };
}

function healthReport({ site, intelligence }) {
  return {
    reportType: 'health',
    title: `Project Health Report — ${site.name}`,
    periodFrom: new Date(intelligence.generatedAt.getTime() - (intelligence.evidenceWindowDays || 30) * DAY_MS),
    periodTo: intelligence.generatedAt,
    summary: `${site.name} has a project risk score of ${intelligence.projectRiskScore ?? 'not scoreable'}/100 (${intelligence.projectRiskLevel}) with ${intelligence.dataCompleteness}% evidence completeness. ${intelligence.patterns.length} recurring pattern(s) and ${intelligence.recommendations.length} recommended action(s) were identified.`,
    sections: [
      section(
        'component_health',
        'Component health',
        'Each component is scored 0–100 where higher means more risk. Components without evidence are excluded from the score and reported as gaps.',
        {
          items: intelligence.components.map((component) =>
            item(component.label, `${component.detail} Weight ${component.weight}%.`, {
              value: component.score == null ? 'No data' : `${component.score}/100`,
              status: component.available ? 'Available' : 'Missing',
            }),
          ),
        },
      ),
      section(
        'trends',
        'Recurring patterns and trend',
        intelligence.patterns.length
          ? `${intelligence.patterns.length} recurring pattern(s) were detected in the evidence window.`
          : 'No recurring pattern met the reporting threshold.',
        {
          items: intelligence.patterns.map((pattern) =>
            item(pattern.title, `${pattern.occurrences} occurrence(s) · ${pattern.trend.replace('_', ' ')} · ${pattern.recentCount} recent / ${pattern.previousCount} previous`, {
              value: pattern.occurrences,
              status: pattern.severity,
              refId: pattern.evidence?.[0]?.refId || '',
              path: pattern.evidence?.[0]?.path || '',
            }),
          ),
        },
      ),
      section(
        'forecast',
        'Forecast and early warning',
        intelligence.forecast.rationale,
        {
          bullets: [
            `Likelihood band: ${intelligence.forecast.incidentLikelihood}.`,
            `Confidence: ${intelligence.forecast.confidence}.`,
            ...intelligence.forecast.drivers,
            intelligence.forecast.disclaimer,
          ],
        },
      ),
      section(
        'agent_performance',
        'Agent performance',
        'Operational means the agent produced evidence recently. Stale means its last evidence is older than seven days. Awaiting data means no evidence exists yet.',
        {
          items: intelligence.agents.map((agent) =>
            item(agent.label, `${agent.status} · ${agent.metric} · ${agent.detail}`, {
              status: agent.status,
              value: agent.lastActivityAt ? formatDate(agent.lastActivityAt) : 'No activity',
            }),
          ),
        },
      ),
      section(
        'data_quality',
        'Data quality',
        `Evidence completeness: ${intelligence.dataCompleteness}%. ${intelligence.provisional ? 'The project score is provisional.' : 'The project score is based on all four agent inputs.'}`,
        { bullets: intelligence.dataGaps },
      ),
      section('actions', 'Recommended actions', '', {
        items: recommendationItems(intelligence, 8),
      }),
    ],
    metrics: metricRows(intelligence),
  };
}

function incidentReports({ site, intelligence, evidence, now }) {
  const incidents = (evidence.incidents || []).slice(0, 5);
  if (!incidents.length) {
    return [
      {
        reportType: 'incident',
        title: `Incident Report — ${site.name}`,
        periodFrom: new Date(now.getTime() - (intelligence.evidenceWindowDays || 30) * DAY_MS),
        periodTo: now,
        summary: `No incident is recorded for ${site.name} in the evidence window, so no per-incident report could be produced.`,
        sections: [
          section(
            'incident_register',
            'Incident register',
            'The Compliance Agent incident register is empty for this site.',
            { items: [] },
          ),
        ],
        metrics: { ...metricRows(intelligence), incidentsInReport: 0 },
      },
    ];
  }

  return incidents.map((incident) => {
    const occurredAt = toDate(incident.occurredAt || incident.createdAt) || now;
    const relatedHazards = (evidence.hazards || [])
      .filter((hazard) => incident.zone && hazard.zone === incident.zone)
      .slice(0, 5);
    const actions = (intelligence.recommendations || [])
      .filter((recommendation) =>
        (recommendation.relatedRisks || []).some((risk) =>
          String(risk).toLowerCase().includes('incident'),
        ),
      )
      .slice(0, 5);

    return {
      reportType: 'incident',
      title: `Incident Report — ${incident.incidentType} — ${site.name}`,
      periodFrom: new Date(occurredAt.getTime() - DAY_MS),
      periodTo: now,
      summary: `${incident.severity} severity ${incident.incidentType.toLowerCase()} recorded at ${
        site.name
      }${incident.zone ? ` in ${incident.zone}` : ''} on ${formatDate(occurredAt)}. Current status: ${
        incident.status
      }.`,
      sections: [
        section(
          'incident_detail',
          'Incident detail',
          incident.description || 'No description was recorded.',
          {
            items: [
              item('Incident type', incident.incidentType, {
                status: incident.severity,
                refId: String(incident._id),
                path: '/compliance',
              }),
              item('Occurred', formatDate(occurredAt), { value: occurredAt.toISOString() }),
              item('Zone', incident.zone || 'Site-wide'),
              item('Reported by', incident.reportedBy || 'Not recorded'),
              item('Status', incident.status, { status: incident.status }),
              item(
                'Escalation level',
                incident.escalationLevel ? `Level ${incident.escalationLevel}` : 'None dispatched',
              ),
            ],
          },
        ),
        section(
          'zone_evidence',
          'Related evidence in the same zone',
          relatedHazards.length
            ? `${relatedHazards.length} hazard record(s) in ${incident.zone || 'the site'} are shown for context. They are not asserted to be the cause.`
            : 'No hazard record is stored for the same zone, so no contextual evidence is available.',
          {
            items: relatedHazards.map((hazard) =>
              item(
                hazard.hazardType || hazard.className || 'Hazard',
                `${hazard.riskLevel} · ${hazard.riskScore}/100 · ${formatDate(hazard.detectedAt)}`,
                {
                  status: hazard.riskLevel,
                  refId: String(hazard._id),
                  path: `/hazards/${hazard._id}`,
                },
              ),
            ),
          },
        ),
        section(
          'corrective_actions',
          'Corrective actions',
          actions.length
            ? 'Actions come from the latest intelligence run. A causal link is not asserted.'
            : 'No recommendation in the latest intelligence run references an incident. Record the corrective action in the workflow register.',
          {
            items: actions.map((recommendation) =>
              item(recommendation.title, recommendation.action, {
                status: recommendation.priority,
                refId: recommendation.source,
                path: '/workflows',
              }),
            ),
          },
        ),
        section(
          'methodology',
          'Methodology',
          'This report restates stored incident records and related evidence. It does not determine cause, fault or liability.',
          {
            bullets: [
              `Evidence window: ${intelligence.evidenceWindowDays || 30} day(s).`,
              'Severity is the recorded incident severity, not a re-estimate.',
            ],
          },
        ),
      ],
      metrics: { ...metricRows(intelligence), incidentsInReport: 1 },
    };
  });
}

/**
 * The Reporting Agent.
 *
 * Produces report-ready documents from one stored intelligence run. It does
 * not detect hazards and does not re-run the intelligence engine.
 */
export function runReportingAgent({ site, intelligence, evidence = {}, now = new Date(), reportTypes } = {}) {
  if (!site) throw new Error('A site is required to generate reports.');
  if (!intelligence) throw new Error('A completed intelligence run is required to generate reports.');

  const requested = reportTypes && reportTypes.length
    ? reportTypes
    : REPORT_TYPES.filter((report) => !report.onDemand).map((report) => report.key);

  const drafts = [];
  requested.forEach((type) => {
    if (type === 'daily') drafts.push(dailyReport({ site, intelligence, evidence, now }));
    if (type === 'executive') drafts.push(executiveReport({ site, intelligence }));
    if (type === 'audit') drafts.push(auditReport({ site, intelligence, evidence }));
    if (type === 'health') drafts.push(healthReport({ site, intelligence }));
    if (type === 'incident') drafts.push(...incidentReports({ site, intelligence, evidence, now }));
  });

  return drafts.map((draft) => ({
    ...draft,
    reportVersion: M4_REPORT_VERSION,
    generatedAt: now,
    status: 'Ready',
  }));
}

export default { runReportingAgent };
