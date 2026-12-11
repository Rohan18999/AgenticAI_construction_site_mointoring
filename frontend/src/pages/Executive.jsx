import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  downloadProjectReportPdf,
  errorMessage,
  getExecutiveOverview,
  getSites,
  runProjectWorkflow,
  updateExecutiveAlertStatus,
} from '../services/api.js';
import StatCard from '../components/StatCard.jsx';
import { RiskBadge, StatusBadge } from '../components/Badges.jsx';
import { EmptyBlock, ErrorBlock, LoadingBlock, PageHeader } from '../components/Feedback.jsx';
import Icon from '../components/Icon.jsx';

const TOOLTIP_STYLE = {
  borderRadius: 10,
  border: '1px solid #e2e8f0',
  boxShadow: '0 8px 24px rgba(15, 23, 42, 0.12)',
  fontSize: 12,
};

function formatDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function toneForRisk(level) {
  if (level === 'Critical') return 'critical';
  if (level === 'High' || level === 'Medium') return 'warning';
  return 'ok';
}

function toneForAgent(status) {
  if (status === 'Operational') return 'ok';
  if (status === 'Degraded') return 'critical';
  if (status === 'Stale') return 'warning';
  return 'default';
}

function priorityTone(priority) {
  if (priority === 'P1') return 'critical';
  if (priority === 'P2') return 'warning';
  return 'ok';
}

function statusTone(status) {
  if (/^(Operational|Completed|Ready|Resolved|Active)$/i.test(status || '')) return 'ok';
  if (/^(Failed|Critical|Degraded)$/i.test(status || '')) return 'critical';
  return 'warning';
}

function scoreBar(score) {
  return Math.max(0, Math.min(100, Number(score) || 0));
}

export default function Executive() {
  const [sites, setSites] = useState([]);
  const [siteId, setSiteId] = useState('');
  const [overview, setOverview] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(async (selectedSite, options = {}) => {
    if (!selectedSite) {
      setOverview(null);
      setLoading(false);
      return;
    }
    if (!options.silent) setLoading(true);
    setError('');
    try {
      const overviewData = await getExecutiveOverview(selectedSite);
      setOverview(overviewData);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const list = await getSites();
        if (!active) return;
        setSites(list);
        if (list.length) {
          setSiteId(list[0]._id);
          await load(list[0]._id);
        } else {
          setLoading(false);
        }
      } catch (err) {
        if (!active) return;
        setError(errorMessage(err));
        setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [load]);

  async function changeSite(event) {
    const value = event.target.value;
    setSiteId(value);
    setNotice('');
    await load(value);
  }

  async function runWorkflow() {
    if (!siteId) {
      setError('Select a site before running the workflow.');
      return;
    }
    setBusy('workflow');
    setError('');
    setNotice('');
    try {
      const result = await runProjectWorkflow(siteId, {
        requestedBy: 'Executive Dashboard',
      });
      const workflow = result.workflow;
      setNotice(
        result.duplicated
          ? `A workflow was already running or completed for this request (${workflow.status}).`
          : `Workflow ${workflow.status.toLowerCase()}: project risk ${result.intelligence?.projectRiskScore ?? '—'}/100, ${result.reports?.length || 0} report(s), ${workflow.alertCount} alert condition(s).`,
      );
      await load(siteId, { silent: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  }

  async function changeAlertStatus(alert, status) {
    setBusy(`alert-${alert._id}`);
    setError('');
    setNotice('');
    try {
      await updateExecutiveAlertStatus(alert._id, status, 'Executive Dashboard');
      setNotice(`Alert ${status.toLowerCase()}: ${alert.title}`);
      await load(siteId, { silent: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  }

  async function downloadReport(report) {
    setBusy(`report-${report._id}`);
    setError('');
    setNotice('');
    try {
      const { blob, filename } = await downloadProjectReportPdf(report._id);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      setNotice(`Report downloaded: ${filename}`);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  }

  if (loading) return <LoadingBlock label="Loading executive intelligence…" />;

  if (!sites.length) {
    return (
      <div>
        <PageHeader
          eyebrow="Milestone 4"
          title="Executive command center"
          description="The consolidated project view. Create a site and run the monitoring workflow to populate it."
        />
        <EmptyBlock title="No construction site yet">
          Create a site, upload monitoring media and run the workflow. The executive dashboard will
          then show project risk, agent status, recurring patterns, forecasts, reports and alerts.
        </EmptyBlock>
      </div>
    );
  }

  const kpis = overview?.kpis || {};
  const intelligence = overview?.intelligence || null;
  const reports = (overview?.reports || []).filter(Boolean);
  const alerts = overview?.alerts || [];
  const agents = overview?.agents || [];
  const modules = overview?.modules || [];
  const recommendations = overview?.recommendations || [];
  const topRisks = overview?.topRisks || [];
  const patterns = overview?.patterns || [];
  const forecast = overview?.forecast || null;
  const riskHistory = overview?.riskHistory || [];
  const workflow = overview?.latestWorkflow || null;
  const chartData = riskHistory.map((item) => ({
    label: new Date(item.generatedAt).toLocaleDateString(undefined, {
      month: 'short',
      day: '2-digit',
    }),
    score: item.score,
  }));

  return (
    <div>
      <PageHeader
        eyebrow="Milestone 4"
        title="Executive command center"
        description="One consolidated view of project risk, the four existing agents, the intelligence engine, reports and the orchestration workflow."
        actions={
          <>
            <select
              className="select"
              value={siteId}
              onChange={changeSite}
              aria-label="Choose project"
            >
              {sites.map((site) => (
                <option key={site._id} value={site._id}>
                  {site.name}
                </option>
              ))}
            </select>
            <Link className="btn btn-ghost" to="/reports">
              <Icon name="fileText" size={15} />
              Reports
            </Link>
            <button
              type="button"
              className="btn btn-primary"
              onClick={runWorkflow}
              disabled={!siteId || busy === 'workflow'}
            >
              <Icon name="bolt" size={15} />
              {busy === 'workflow' ? 'Running workflow…' : 'Run full workflow'}
            </button>
          </>
        }
      />

      {error ? <ErrorBlock message={error} onRetry={() => load(siteId)} /> : null}
      {notice ? (
        <p className="notice" role="status">
          {notice}
        </p>
      ) : null}

      {!intelligence ? (
        <EmptyBlock
          title="No project intelligence yet"
          action={
            <button
              type="button"
              className="btn btn-primary"
              onClick={runWorkflow}
              disabled={!siteId || busy === 'workflow'}
            >
              <Icon name="bolt" size={15} />
              Run the first workflow
            </button>
          }
        >
          The orchestrator will run the Compliance and Insurance Agents, consolidate every finding
          in the Construction Risk Intelligence Engine, generate four reports and publish the
          executive alerts.
        </EmptyBlock>
      ) : (
        <>
          <section className="exec-hero" data-testid="executive-hero">
            <div className="exec-hero-main">
              <span className="exec-eyebrow">Overall project health · risk score</span>
              <div className="exec-score-row">
                <strong className="exec-score" data-testid="executive-risk-score">
                  {kpis.projectRiskScore ?? '—'}
                </strong>
                <span className="exec-score-unit">/100</span>
                <RiskBadge level={kpis.projectRiskLevel || 'Unknown'} />
              </div>
              <div className="exec-bar" aria-hidden="true">
                <span style={{ width: `${scoreBar(kpis.projectRiskScore)}%` }} />
              </div>
              <p className="exec-hero-note">
                {intelligence.provisional
                  ? `Provisional score · ${kpis.dataCompleteness ?? 0}% evidence coverage`
                  : `Evidence-based score · ${kpis.dataCompleteness ?? 0}% coverage`}{' '}
                · Updated {formatDate(kpis.lastIntelligenceAt)}
              </p>
              <p className="exec-hero-copy">{intelligence.summary || intelligence.forecast?.rationale}</p>
            </div>
            <div className="exec-hero-kpis">
              <StatCard
                testId="executive-open-alerts"
                label="Open alerts"
                value={(kpis.openAlerts ?? 0) + (kpis.openSafetyAlerts ?? 0)}
                hint={`${kpis.openExecutiveAlerts ?? kpis.openAlerts ?? 0} executive · ${
                  kpis.openSafetyAlerts ?? 0
                } safety`}
                tone={
                  (kpis.openAlerts ?? 0) + (kpis.openSafetyAlerts ?? 0) > 0
                    ? 'critical'
                    : 'ok'
                }
                icon="alert"
              />
              <StatCard
                testId="executive-compliance"
                label="Compliance score"
                value={kpis.complianceScore == null ? '—' : `${kpis.complianceScore}%`}
                hint={`${kpis.openViolations ?? 0} open violation(s)`}
                tone={(kpis.openViolations ?? 0) > 0 ? 'warning' : 'ok'}
                icon="shield"
              />
              <StatCard
                testId="executive-hazards"
                label="Open hazards"
                value={kpis.openHazards ?? 0}
                hint={`${kpis.criticalHighHazards ?? 0} High/Critical`}
                tone={(kpis.criticalHighHazards ?? 0) > 0 ? 'critical' : 'ok'}
                icon="hazards"
              />
              <StatCard
                testId="executive-resolved-incidents"
                label="Resolved incidents"
                value={kpis.resolvedIncidents ?? 0}
                hint={`${kpis.openIncidents ?? 0} still open`}
                tone="ok"
                icon="check"
              />
            </div>
          </section>

          <div className="panel-grid two">
            <div className="panel" data-testid="agent-status">
              <div className="panel-heading">
                <div>
                  <div className="panel-title">Agent status</div>
                  <p className="panel-note">
                    The existing agents remain the source of truth. The Reporting Agent and
                    Orchestration publish their results.
                  </p>
                </div>
                <span className="panel-count">{agents.length} components</span>
              </div>
              <div className="agent-grid">
                {agents.map((agent) => (
                  <div className="agent-card" key={agent.key}>
                    <div className="agent-card-top">
                      <strong>{agent.label}</strong>
                      <StatusBadge status={agent.status} />
                    </div>
                    <span className="agent-metric">{agent.metric}</span>
                    <span className="agent-detail">{agent.detail}</span>
                    <span className="agent-time">
                      Last activity: {formatDate(agent.lastActivityAt)}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="panel" data-testid="executive-forecast">
              <div className="panel-heading">
                <div>
                  <div className="panel-title">7-day early warning</div>
                  <p className="panel-note">
                    A rule-based warning, not a guarantee that an incident will occur.
                  </p>
                </div>
                {forecast ? (
                  <RiskBadge
                    level={
                      forecast.incidentLikelihood === 'High'
                        ? 'High'
                        : forecast.incidentLikelihood === 'Medium'
                          ? 'Medium'
                          : 'Low'
                    }
                  />
                ) : null}
              </div>
              {forecast ? (
                <>
                  <div className="forecast-score">
                    <strong>{forecast.score}</strong>
                    <span>/100 warning score</span>
                    <span className={`badge status-${forecast.confidence.toLowerCase()}`}>
                      {forecast.confidence} confidence
                    </span>
                  </div>
                  <p className="panel-note">{forecast.rationale}</p>
                  <ul className="recommendation-list">
                    {forecast.drivers.map((driver) => (
                      <li key={driver}>{driver}</li>
                    ))}
                  </ul>
                  <p className="panel-note forecast-disclaimer">{forecast.disclaimer}</p>
                </>
              ) : (
                <p className="panel-note">No forecast is available.</p>
              )}
            </div>
          </div>

          <div className="panel-grid two">
            <div className="panel" data-testid="executive-top-risks">
              <div className="panel-heading">
                <div>
                  <div className="panel-title">Highest-risk areas</div>
                  <p className="panel-note">
                    Consolidated from the Site Risk, Safety, Compliance and Insurance Agents.
                  </p>
                </div>
                <span className="panel-count">{topRisks.length}</span>
              </div>
              {topRisks.length ? (
                <div className="risk-list">
                  {topRisks.map((risk) => (
                    <div className="risk-row" key={risk.key}>
                      <div className="risk-row-main">
                        <div className="risk-row-title">
                          <strong>{risk.title}</strong>
                          <RiskBadge level={risk.severity} />
                        </div>
                        <span className="risk-row-detail">{risk.detail}</span>
                        <span className="risk-row-source">
                          {risk.source} · {risk.count} record(s)
                        </span>
                      </div>
                      <div className="risk-row-score">
                        <strong>{risk.score}</strong>
                        <span>/100</span>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="panel-note">No High or Critical risk is currently open.</p>
              )}
            </div>

            <div className="panel" data-testid="executive-patterns">
              <div className="panel-heading">
                <div>
                  <div className="panel-title">Recurring patterns and trend</div>
                  <p className="panel-note">
                    Recurrence over the evidence window, compared with the preceding seven days.
                  </p>
                </div>
                <span className="panel-count">{patterns.length}</span>
              </div>
              {patterns.length ? (
                <div className="pattern-list">
                  {patterns.map((pattern) => (
                    <div className="pattern-row" key={pattern.key}>
                      <div>
                        <strong>{pattern.title}</strong>
                        <span className="cell-sub">
                          {pattern.occurrences} occurrence(s) · {pattern.recentCount} recent /{' '}
                          {pattern.previousCount} previous
                        </span>
                      </div>
                      <div className="pattern-meta">
                        <RiskBadge level={pattern.severity} />
                        <span className={`trend trend-${pattern.trend}`}>
                          {String(pattern.trend).replace('_', ' ')}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="panel-note">No recurring pattern met the reporting threshold.</p>
              )}
            </div>
          </div>

          <div className="panel" data-testid="executive-recommendations">
            <div className="panel-heading">
              <div>
                <div className="panel-title">Recommended management actions</div>
                <p className="panel-note">
                  Prioritised by the Intelligence Engine. P1 requires immediate attention.
                </p>
              </div>
              <span className="panel-count">{recommendations.length}</span>
            </div>
            {recommendations.length ? (
              <div className="recommendation-cards">
                {recommendations.map((recommendation) => (
                  <div className={`recommendation-card tone-${priorityTone(recommendation.priority)}`} key={recommendation.title}>
                    <div className="recommendation-head">
                      <span className={`badge priority-${recommendation.priority.toLowerCase()}`}>
                        {recommendation.priority}
                      </span>
                      <strong>{recommendation.title}</strong>
                      {recommendation.dueInDays != null ? (
                        <span className="recommendation-due">Due in {recommendation.dueInDays}d</span>
                      ) : null}
                    </div>
                    <p>{recommendation.action}</p>
                    <span className="recommendation-rationale">{recommendation.rationale}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="panel-note">No action is required from the current evidence.</p>
            )}
          </div>

          <div className="panel-grid two">
            <div className="panel" data-testid="executive-alerts">
              <div className="panel-heading">
                <div>
                  <div className="panel-title">Executive alerts</div>
                  <p className="panel-note">
                    Project-level conditions generated from the latest intelligence run.
                  </p>
                </div>
                <span className="panel-count">{alerts.length} open</span>
              </div>
              {alerts.length ? (
                <div className="alert-list">
                  {alerts.map((alert) => (
                    <div className="alert-row" key={alert._id}>
                      <div className="alert-row-main">
                        <div className="alert-row-title">
                          <RiskBadge level={alert.severity} />
                          <strong>{alert.title}</strong>
                          <span className={`badge priority-${alert.priority.toLowerCase()}`}>
                            {alert.priority}
                          </span>
                        </div>
                        <span className="alert-row-detail">{alert.message}</span>
                        <span className="cell-sub">
                          {alert.category} · {alert.occurrences} occurrence(s) ·{' '}
                          {formatDate(alert.lastSeenAt)}
                        </span>
                      </div>
                      <div className="alert-row-actions">
                        <button
                          type="button"
                          className="btn btn-ghost btn-small"
                          onClick={() => changeAlertStatus(alert, 'Acknowledged')}
                          disabled={busy === `alert-${alert._id}`}
                        >
                          Acknowledge
                        </button>
                        <button
                          type="button"
                          className="btn btn-ghost btn-small"
                          onClick={() => changeAlertStatus(alert, 'Resolved')}
                          disabled={busy === `alert-${alert._id}`}
                        >
                          Resolve
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="panel-note">No open executive alert.</p>
              )}
            </div>

            <div className="panel" data-testid="executive-reports">
              <div className="panel-heading">
                <div>
                  <div className="panel-title">Latest reports</div>
                  <p className="panel-note">
                    Daily site, executive risk, audit-ready and project-health outputs.
                  </p>
                </div>
                <Link className="text-link" to="/reports">
                  Open report center
                </Link>
              </div>
              {reports.length ? (
                <div className="report-list">
                  {reports.map((report) => (
                    <div className="report-row" key={report._id}>
                      <div className="report-row-main">
                        <strong>{report.title}</strong>
                        <span className="cell-sub">
                          {formatDate(report.generatedAt)} · {report.sections?.length || 0} section(s)
                        </span>
                      </div>
                      <div className="report-row-actions">
                        <Link className="btn btn-ghost btn-small" to={`/reports?report=${report._id}`}>
                          View
                        </Link>
                        <button
                          type="button"
                          className="btn btn-ghost btn-small"
                          onClick={() => downloadReport(report)}
                          disabled={busy === `report-${report._id}`}
                        >
                          {busy === `report-${report._id}` ? 'PDF…' : 'PDF'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="panel-note">No report has been generated yet.</p>
              )}
            </div>
          </div>

          <div className="panel-grid two">
            <div className="panel" data-testid="executive-risk-trend">
              <div className="panel-heading">
                <div>
                  <div className="panel-title">Project risk history</div>
                  <p className="panel-note">Every intelligence run is stored as an audit snapshot.</p>
                </div>
                <span className="panel-count">{riskHistory.length} run(s)</span>
              </div>
              {chartData.length ? (
                <div className="chart-wrap exec-chart">
                  <ResponsiveContainer width="100%" height={220}>
                    <LineChart data={chartData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                      <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                      <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} width={32} />
                      <Tooltip contentStyle={TOOLTIP_STYLE} />
                      <Line
                        type="monotone"
                        dataKey="score"
                        name="Project risk"
                        stroke="#2563eb"
                        strokeWidth={2.5}
                        dot={{ r: 3 }}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              ) : (
                <p className="panel-note">Risk history will appear after the next workflow.</p>
              )}
            </div>

            <div className="panel" data-testid="executive-orchestration">
              <div className="panel-heading">
                <div>
                  <div className="panel-title">Orchestration</div>
                  <p className="panel-note">
                    The workflow coordinates the existing agents, the intelligence engine and reporting.
                  </p>
                </div>
                {workflow ? <StatusBadge status={workflow.status} /> : null}
              </div>
              {workflow ? (
                <>
                  <div className="workflow-meta">
                    <span>{formatDate(workflow.startedAt)}</span>
                    <span>{workflow.durationMs} ms</span>
                    <span>{workflow.trigger}</span>
                  </div>
                  <div className="workflow-steps">
                    {workflow.steps.map((step) => (
                      <div className="workflow-step" key={step.key}>
                        <span className={`workflow-dot status-${step.status.toLowerCase()}`} aria-hidden="true" />
                        <div>
                          <strong>{step.label}</strong>
                          <span className="cell-sub">
                            {step.detail || step.error || step.status}
                            {step.durationMs ? ` · ${step.durationMs} ms` : ''}
                          </span>
                        </div>
                        <StatusBadge status={step.status} />
                      </div>
                    ))}
                  </div>
                  {workflow.error ? <p className="panel-note review-missing">{workflow.error}</p> : null}
                </>
              ) : (
                <p className="panel-note">No orchestration run yet.</p>
              )}
            </div>
          </div>

          <div className="panel" data-testid="executive-modules">
            <div className="panel-heading">
              <div>
                <div className="panel-title">Module access</div>
                <p className="panel-note">
                  Detailed dashboards remain available for investigation. The executive view is the
                  consolidated summary.
                </p>
              </div>
            </div>
            <div className="module-grid">
              {modules.map((module) => (
                <Link className="module-card" key={module.key} to={module.path}>
                  <div className="module-card-top">
                    <strong>{module.label}</strong>
                    <StatusBadge status={module.status} />
                  </div>
                  <span className="module-metric">{module.metric}</span>
                  <span className="module-detail">{module.detail}</span>
                  <span className="module-link">
                    Open <Icon name="arrowRight" size={14} />
                  </span>
                </Link>
              ))}
            </div>
          </div>

          {overview?.dataGaps?.length ? (
            <div className="panel data-gaps-panel">
              <div className="panel-heading">
                <div className="panel-title">Evidence gaps in this assessment</div>
              </div>
              <ul className="recommendation-list">
                {overview.dataGaps.map((gap) => (
                  <li key={gap}>{gap}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </>
      )}
    </div>
  );
}
