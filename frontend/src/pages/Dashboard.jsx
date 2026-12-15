import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  getHazardTrends,
  getOverview,
  getRiskDistribution,
  getCategoryDistribution,
  getSiteSummary,
  getSafetyAlerts,
  getSafetyOverview,
  getRiskHeatmap,
  getZoneRiskMap,
  getRecommendations,
  getSites,
  errorMessage,
} from '../services/api.js';
import StatCard from '../components/StatCard.jsx';
import { ErrorBlock, LoadingBlock, PageHeader } from '../components/Feedback.jsx';
import { RiskBadge } from '../components/Badges.jsx';
import Icon from '../components/Icon.jsx';

const RISK_COLORS = {
  Low: '#16a34a',
  Medium: '#d97706',
  High: '#ea580c',
  Critical: '#dc2626',
};

const CATEGORY_COLORS = ['#2563eb', '#7c3aed', '#0891b2', '#ca8a04', '#dc2626', '#475569'];

const TOOLTIP_STYLE = {
  borderRadius: 10,
  border: '1px solid #e2e8f0',
  boxShadow: '0 8px 24px rgba(15, 23, 42, 0.12)',
  fontSize: 12,
};

function riskPosture(overview) {
  if (!overview) return { label: 'Awaiting data', tone: 'neutral', score: 0 };
  const weighted =
    (overview.byRiskLevel?.Critical || 0) * 4 +
    (overview.byRiskLevel?.High || 0) * 3 +
    (overview.byRiskLevel?.Medium || 0) * 2 +
    (overview.byRiskLevel?.Low || 0) * 1;
  const total = weighted / Math.max(1, (overview.totalHazards || 0) * 4);
  const score = Math.round(total * 100);
  if (score >= 60) return { label: 'Elevated', tone: 'critical', score };
  if (score >= 35) return { label: 'Guarded', tone: 'warning', score };
  if (overview.totalHazards > 0) return { label: 'Controlled', tone: 'ok', score };
  return { label: 'Baseline', tone: 'neutral', score: 0 };
}

const HEAT_BANDS = [
  { min: 1, max: 4, label: 'Low', color: '#dcfce7', text: '#166534' },
  { min: 5, max: 9, label: 'Medium', color: '#fef3c7', text: '#92400e' },
  { min: 10, max: 16, label: 'High', color: '#fed7aa', text: '#9a3412' },
  { min: 17, max: 25, label: 'Critical', color: '#fecaca', text: '#991b1b' },
];

function heatBand(score) {
  return HEAT_BANDS.find((band) => score >= band.min && score <= band.max) || HEAT_BANDS[0];
}

function HeatmapGrid({ matrix }) {
  if (!matrix?.cells?.length) return <p className="muted">No hazard evidence for the heatmap.</p>;
  const cellFor = (likelihood, severity) =>
    matrix.cells.find((cell) => cell.likelihood === likelihood && cell.severity === severity);
  const max = Math.max(1, ...matrix.cells.map((cell) => cell.count));
  return (
    <div className="heatmap">
      <div className="heatmap-axis-y">
        <span>Probability</span>
      </div>
      <div className="heatmap-grid-wrap">
        <div className="heatmap-y-labels" aria-hidden="true">
          {[5, 4, 3, 2, 1].map((value) => (
            <span key={value}>{value}</span>
          ))}
        </div>
        <div className="heatmap-grid" role="table" aria-label="Risk heatmap">
          {[5, 4, 3, 2, 1].map((likelihood) =>
            [1, 2, 3, 4, 5].map((severity) => {
              const cell = cellFor(likelihood, severity);
              const band = heatBand(likelihood * severity);
              const count = cell?.count || 0;
              return (
                <div
                  key={`${likelihood}-${severity}`}
                  role="cell"
                  className={`heatmap-cell${count ? ' is-filled' : ''}`}
                  style={{
                    background: band.color,
                    color: band.text,
                    opacity: count ? 0.45 + (count / max) * 0.55 : 0.35,
                  }}
                  title={`Probability ${likelihood} × Impact ${severity} = ${likelihood * severity} (${band.label}) · ${count} hazard(s)`}
                >
                  {count || ''}
                </div>
              );
            }),
          )}
        </div>
        <div className="heatmap-x-labels" aria-hidden="true">
          {[1, 2, 3, 4, 5].map((value) => (
            <span key={value}>{value}</span>
          ))}
        </div>
        <div className="heatmap-x-title">Impact (severity)</div>
      </div>
    </div>
  );
}

function Dashboard() {
  const [overview, setOverview] = useState(null);
  const [distribution, setDistribution] = useState([]);
  const [categories, setCategories] = useState([]);
  const [trends, setTrends] = useState([]);
  const [sites, setSites] = useState([]);
  const [siteId, setSiteId] = useState('');
  const [summary, setSummary] = useState(null);
  const [safetyOverview, setSafetyOverview] = useState(null);
  const [safetyAlerts, setSafetyAlerts] = useState([]);
  const [heatmap, setHeatmap] = useState(null);
  const [heatmapView, setHeatmapView] = useState('inherent');
  const [zoneMap, setZoneMap] = useState(null);
  const [recommendations, setRecommendations] = useState(null);
  const [lastUpdated, setLastUpdated] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError('');
    try {
      const [overviewData, distributionData, trendData, siteData, categoryData, safetyData, alertData] =
        await Promise.all([
          getOverview(),
          getRiskDistribution(),
          getHazardTrends(30),
          getSites(),
          getCategoryDistribution(),
          getSafetyOverview(),
          getSafetyAlerts({ limit: 5, status: 'Open' }),
        ]);
      setOverview(overviewData);
      setDistribution(distributionData);
      setTrends(trendData);
      setSites(siteData);
      setCategories(categoryData);
      setSafetyOverview(safetyData);
      setSafetyAlerts(alertData.items || []);
      setLastUpdated(new Date());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const loadSiteScoped = useCallback(
    async (activeSiteId) => {
      try {
        const [heatmapData, zoneData, recommendationData] = await Promise.all([
          getRiskHeatmap(activeSiteId || undefined),
          activeSiteId ? getZoneRiskMap(activeSiteId) : Promise.resolve(null),
          activeSiteId ? getRecommendations(activeSiteId) : Promise.resolve(null),
        ]);
        setHeatmap(heatmapData);
        setZoneMap(zoneData);
        setRecommendations(recommendationData);
      } catch (err) {
        setError(errorMessage(err));
      }
    },
    [],
  );

  useEffect(() => {
    loadSiteScoped(siteId);
  }, [siteId, loadSiteScoped]);

  // Live refresh: the platform has no websocket, so the dashboard polls the
  // same read endpoints every 30 seconds without flashing a loading state.
  useEffect(() => {
    const timer = setInterval(() => {
      load(true);
      loadSiteScoped(siteId);
    }, 30_000);
    return () => clearInterval(timer);
  }, [load, loadSiteScoped, siteId]);

  useEffect(() => {
    if (!siteId) {
      setSummary(null);
      return;
    }
    let active = true;
    getSiteSummary(siteId)
      .then((data) => {
        if (active) setSummary(data);
      })
      .catch((err) => {
        if (active) setError(errorMessage(err));
      });
    return () => {
      active = false;
    };
  }, [siteId]);

  if (loading) return <LoadingBlock label="Loading risk analytics…" />;
  if (error && !overview) return <ErrorBlock message={error} onRetry={load} />;

  const pieData = distribution.filter((row) => row.count > 0);
  const categoryData = siteId && summary?.byCategory?.length ? summary.byCategory : categories;
  const posture = riskPosture(overview);
  const trendData = trends.filter((row) => row.total > 0);

  return (
    <div>
      <PageHeader
        eyebrow="Command center"
        title="Risk overview"
        description="Live aggregation of analysed media, rule-based hazards and worker safety across every site."
        actions={
          <div className="page-actions">
            {lastUpdated ? (
              <span className="muted small">Live · {lastUpdated.toLocaleTimeString()}</span>
            ) : null}
            <Link to="/monitoring" className="btn btn-primary">
              <Icon name="upload" size={16} /> Analyse media
            </Link>
          </div>
        }
      />

      <section className={`hero-strip tone-${posture.tone}`}>
        <div className="hero-main">
          <span className="hero-label">Project risk posture</span>
          <div className="hero-score-row">
            <span className="hero-score">{posture.score}</span>
            <span className="hero-score-unit">/ 100</span>
            <span className={`hero-state tone-${posture.tone}`}>{posture.label}</span>
          </div>
          <div className="hero-bar" aria-hidden="true">
            <span style={{ width: `${Math.max(3, posture.score)}%` }} />
          </div>
          <p className="hero-note">
            Weighted from open hazard severity across {overview?.totalHazards ?? 0} records. This is a
            prioritisation indicator, not a prediction.
          </p>
        </div>
        <div className="hero-side">
          <div className="hero-side-item">
            <span>Open hazards</span>
            <strong>{overview?.openHazards ?? 0}</strong>
          </div>
          <div className="hero-side-item">
            <span>Critical / high</span>
            <strong>{overview?.criticalHigh ?? 0}</strong>
          </div>
          <div className="hero-side-item">
            <span>PPE compliance</span>
            <strong>{safetyOverview?.complianceRate ?? 0}%</strong>
          </div>
          <div className="hero-side-item">
            <span>Open alerts</span>
            <strong>{safetyOverview?.openAlerts ?? 0}</strong>
          </div>
        </div>
      </section>

      <section className="stat-grid">
        <StatCard
          value={overview?.sites ?? 0}
          label="Construction sites"
          hint="Registered locations"
          testId="stat-sites"
        />
        <StatCard
          value={overview?.analyzedImages ?? 0}
          label="Analysed media"
          hint={`${overview?.analyzedVideos ?? 0} video analyses`}
          testId="stat-images"
        />
        <StatCard
          value={overview?.totalHazards ?? 0}
          label="Total hazards"
          hint="Rule-agent output"
          testId="stat-hazards"
        />
        <StatCard
          value={overview?.openHazards ?? 0}
          label="Open hazards"
          hint="Awaiting review"
          tone="warning"
          testId="stat-open"
        />
        <StatCard
          value={`${overview?.critical ?? 0} / ${overview?.high ?? 0}`}
          label="Critical / high"
          hint="Priority review"
          tone="critical"
          testId="stat-critical"
        />
        <StatCard
          value={`${safetyOverview?.complianceRate ?? 0}%`}
          label="PPE compliance"
          hint={`${safetyOverview?.observations ?? 0} worker observations`}
          testId="stat-compliance"
        />
        <StatCard
          value={safetyOverview?.openAlerts ?? 0}
          label="Open safety alerts"
          hint={`${safetyOverview?.repeatViolations ?? 0} repeated violations`}
          tone="critical"
          testId="stat-safety-alerts"
        />
      </section>

      <section className="panel-grid two">
        <div className="panel">
          <div className="panel-heading">
            <h3 className="panel-title">Risk heatmap · probability × impact</h3>
            <div className="segmented">
              <button
                type="button"
                className={heatmapView === 'inherent' ? 'active' : ''}
                onClick={() => setHeatmapView('inherent')}
              >
                Inherent
              </button>
              <button
                type="button"
                className={heatmapView === 'residual' ? 'active' : ''}
                onClick={() => setHeatmapView('residual')}
              >
                Residual
              </button>
            </div>
          </div>
          <HeatmapGrid matrix={heatmap?.[heatmapView]} />
          <p className="muted small">
            {heatmap?.definitions?.[heatmapView] ||
              'Hazards are placed at the likelihood and severity the rule engine assigned.'}
            {heatmap ? ` · last ${heatmap.windowDays} days` : ''}
          </p>
        </div>

        <div className="panel">
          <div className="panel-heading">
            <h3 className="panel-title">High-risk zones</h3>
            <span className="panel-count">{zoneMap?.highRiskZones?.length ?? 0}</span>
          </div>
          {!siteId ? (
            <p className="muted">Select a site to rank its zones by hazard exposure.</p>
          ) : zoneMap?.zones?.length ? (
            <ul className="zone-list">
              {zoneMap.zones.slice(0, 6).map((zone) => (
                <li key={zone.name}>
                  <div className="zone-list-head">
                    <strong>{zone.name}</strong>
                    <span className={`risk-text risk-${zone.riskLevel.toLowerCase()}`}>
                      {zone.riskLevel} · {zone.riskIndex}
                    </span>
                  </div>
                  <div className="zone-bar" aria-hidden="true">
                    <span
                      className={`zone-bar-fill risk-${zone.riskLevel.toLowerCase()}`}
                      style={{ width: `${Math.max(4, zone.riskIndex)}%` }}
                    />
                  </div>
                  <div className="zone-meta">
                    <span>{zone.openHazards} open hazard(s)</span>
                    <span>{zone.criticalAlerts} open alert(s)</span>
                    <span>{zone.incidents} incident(s)</span>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No zone activity is recorded for this site yet.</p>
          )}
          <p className="muted small">
            Zone index is a weighted count of open hazards, normalised to the busiest zone. It ranks
            areas; it is not a probability.
          </p>
        </div>

        <div className="panel span-2">
          <div className="panel-heading">
            <h3 className="panel-title">Recommended actions</h3>
            <Link to="/workflows" className="text-link">
              Mitigation register <Icon name="arrowRight" size={13} />
            </Link>
          </div>
          {!siteId ? (
            <p className="muted">Select a site to see ranked recommendations and their owners.</p>
          ) : recommendations?.recommendations?.length ? (
            <ul className="recommendation-list">
              {recommendations.recommendations.slice(0, 5).map((item) => (
                <li key={item.key}>
                  <span className={`priority-chip priority-${item.priority.toLowerCase()}`}>
                    {item.priority}
                  </span>
                  <div className="recommendation-body">
                    <strong>{item.title}</strong>
                    <p>{item.action}</p>
                    <span className="muted small">
                      {item.task
                        ? `${item.task.status}${item.task.owner ? ` · ${item.task.owner}` : ''}${
                            item.task.overdue ? ' · overdue' : ''
                          }`
                        : 'Not yet tracked in the mitigation register'}
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">
              No intelligence run exists for this site yet. Run the project workflow to generate
              recommendations.
            </p>
          )}
          <p className="muted small">
            {recommendations?.summary
              ? `${recommendations.summary.total} recommendation(s) · ${recommendations.summary.p1} P1 · ${recommendations.summary.overdue} overdue task(s)`
              : 'Recommendations come from the deterministic intelligence engine.'}
          </p>
        </div>

        <div className="panel">
          <div className="panel-heading">
            <h3 className="panel-title">Risk level distribution</h3>
            <span className="panel-count">{overview?.totalHazards ?? 0}</span>
          </div>
          {pieData.length ? (
            <div className="chart-wrap">
              <ResponsiveContainer width="100%" height={280}>
                <PieChart>
                  <Pie
                    data={pieData}
                    dataKey="count"
                    nameKey="level"
                    innerRadius={62}
                    outerRadius={100}
                    paddingAngle={2}
                    labelLine={false}
                    label={({ count }) => count}
                    isAnimationActive={false}
                  >
                    {pieData.map((row) => (
                      <Cell key={row.level} fill={RISK_COLORS[row.level]} />
                    ))}
                  </Pie>
                  <Legend iconType="circle" iconSize={8} />
                  <Tooltip contentStyle={TOOLTIP_STYLE} />
                </PieChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <p className="muted">No hazards recorded yet. Analyse media to begin.</p>
          )}
        </div>

        <div className="panel">
          <div className="panel-heading">
            <h3 className="panel-title">Hazard categories</h3>
            <span className="panel-count">{categoryData.reduce((sum, row) => sum + row.count, 0)}</span>
          </div>
          {categoryData.length ? (
            <div className="chart-wrap">
              <ResponsiveContainer width="100%" height={280}>
                <BarChart data={categoryData} barSize={26}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#eef2f7" />
                  <XAxis dataKey="category" tickLine={false} axisLine={false} tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 11 }} />
                  <Tooltip contentStyle={TOOLTIP_STYLE} cursor={{ fill: 'rgba(37, 99, 235, 0.06)' }} />
                  <Bar dataKey="count" radius={[6, 6, 0, 0]} isAnimationActive={false}>
                    {categoryData.map((row, index) => (
                      <Cell
                        key={row.category}
                        fill={CATEGORY_COLORS[index % CATEGORY_COLORS.length]}
                      />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <p className="muted">Analyse media or select a site to populate categories.</p>
          )}
        </div>

        <div className="panel">
          <div className="panel-heading">
            <h3 className="panel-title">Detection trend</h3>
            <span className="panel-count">30 days</span>
          </div>
          {trendData.length ? (
            <div className="chart-wrap">
              <ResponsiveContainer width="100%" height={280}>
                <LineChart data={trends}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#eef2f7" />
                  <XAxis dataKey="date" tick={{ fontSize: 11 }} minTickGap={24} tickLine={false} axisLine={false} />
                  <YAxis allowDecimals={false} tickLine={false} axisLine={false} tick={{ fontSize: 11 }} />
                  <Tooltip contentStyle={TOOLTIP_STYLE} />
                  <Legend iconType="circle" iconSize={8} />
                  <Line type="monotone" dataKey="total" stroke="#2563eb" strokeWidth={2} name="Total" dot={false} isAnimationActive={false} />
                  <Line type="monotone" dataKey="critical" stroke="#dc2626" strokeWidth={2} name="Critical" dot={false} isAnimationActive={false} />
                  <Line type="monotone" dataKey="high" stroke="#ea580c" strokeWidth={2} name="High" dot={false} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <div className="chart-empty">No hazards in the last 30 days.</div>
          )}
        </div>

        <div className="panel">
          <div className="panel-heading">
            <h3 className="panel-title">Site-wise summary</h3>
          </div>
          <select
            className="select wide"
            value={siteId}
            onChange={(event) => setSiteId(event.target.value)}
            aria-label="Choose a site"
          >
            <option value="">Choose a site…</option>
            {sites.map((site) => (
              <option key={site._id} value={site._id}>
                {site.name}
              </option>
            ))}
          </select>

          {!siteId ? (
            <p className="muted site-summary-empty">Select a site to view its aggregated risk summary.</p>
          ) : summary ? (
            <div className="site-summary">
              <div className="summary-row">
                <span>{summary.site.name}</span>
                <span className="muted">{summary.site.location}</span>
              </div>
              <div className="summary-stats">
                <div>
                  <strong>{summary.images}</strong>
                  <span>media</span>
                </div>
                <div>
                  <strong>{summary.totalHazards}</strong>
                  <span>hazards</span>
                </div>
                <div>
                  <strong>{summary.openHazards}</strong>
                  <span>open</span>
                </div>
                <div>
                  <strong>{summary.criticalHigh}</strong>
                  <span>critical/high</span>
                </div>
              </div>
              <div className="risk-chip-row">
                {Object.entries(summary.byRiskLevel).map(([level, count]) => (
                  <span key={level} className="risk-count">
                    <RiskBadge level={level} /> {count}
                  </span>
                ))}
              </div>
              {summary.recentHazards?.length ? (
                <ul className="mini-hazard-list">
                  {summary.recentHazards.map((hazard) => (
                    <li key={hazard._id}>
                      <Link to={`/hazards/${hazard._id}`}>{hazard.hazardType}</Link>
                      <RiskBadge level={hazard.riskLevel} />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">No hazards recorded for this site.</p>
              )}
            </div>
          ) : (
            <LoadingBlock label="Loading site summary…" />
          )}
        </div>

        <div className="panel span-2">
          <div className="panel-heading">
            <h3 className="panel-title">Recent safety alerts</h3>
            <Link to="/safety" className="text-link">
              Full queue <Icon name="arrowRight" size={13} />
            </Link>
          </div>
          {safetyAlerts.length ? (
            <ul className="alert-list">
              {safetyAlerts.map((alert) => (
                <li key={alert._id}>
                  <span className="alert-list-icon">
                    <Icon name="alert" size={15} />
                  </span>
                  <span className="alert-list-body">
                    <strong>{alert.title}</strong>
                    <span className="muted">
                      {alert.workerCode ? `${alert.workerCode} · ` : ''}
                      {alert.lastSeenAt ? new Date(alert.lastSeenAt).toLocaleString() : 'No timestamp'}
                    </span>
                  </span>
                  <RiskBadge level={alert.severity} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No open safety alerts. Analyse media to run the Safety Agent.</p>
          )}
        </div>
      </section>

      {error ? <ErrorBlock message={error} onRetry={load} /> : null}
    </div>
  );
}

export default Dashboard;
