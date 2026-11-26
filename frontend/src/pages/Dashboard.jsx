import { useCallback, useEffect, useState } from 'react';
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
  getSites,
  errorMessage,
} from '../services/api.js';
import StatCard from '../components/StatCard.jsx';
import { ErrorBlock, LoadingBlock, PageHeader } from '../components/Feedback.jsx';
import { RiskBadge } from '../components/Badges.jsx';

const RISK_COLORS = {
  Low: '#4f9d69',
  Medium: '#d8af35',
  High: '#e8873a',
  Critical: '#d9534f',
};

const CATEGORY_COLORS = ['#4aa3df', '#e8a33d', '#4bb6a8', '#c184d6', '#d9534f', '#8a9a5b'];

export default function Dashboard() {
  const [overview, setOverview] = useState(null);
  const [distribution, setDistribution] = useState([]);
  const [categories, setCategories] = useState([]);
  const [trends, setTrends] = useState([]);
  const [sites, setSites] = useState([]);
  const [siteId, setSiteId] = useState('');
  const [summary, setSummary] = useState(null);
  const [safetyOverview, setSafetyOverview] = useState(null);
  const [safetyAlerts, setSafetyAlerts] = useState([]);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [
        overviewData,
        distributionData,
        trendData,
        siteData,
        categoryData,
        safetyData,
        alertData,
      ] = await Promise.all([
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
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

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

  if (loading) return <LoadingBlock label="Loading dashboard analytics…" />;
  if (error && !overview) return <ErrorBlock message={error} onRetry={load} />;

  const pieData = distribution.filter((row) => row.count > 0);
  const categoryData =
    siteId && summary?.byCategory?.length ? summary.byCategory : categories;

  return (
    <div>
      <PageHeader
        title="Dashboard"
        description="Live aggregation of analysed images, hazards and risk levels across every construction site."
      />

      <section className="stat-grid">
        <StatCard
          value={overview?.sites ?? 0}
          label="Construction Sites"
          hint="Registered in MongoDB"
          testId="stat-sites"
        />
        <StatCard
          value={overview?.analyzedImages ?? 0}
          label="Analyzed Images"
          hint="via AI service"
          testId="stat-images"
        />
        <StatCard
          value={overview?.totalHazards ?? 0}
          label="Total Hazards"
          hint="Rule-based agent output"
          testId="stat-hazards"
        />
        <StatCard
          value={overview?.openHazards ?? 0}
          label="Open Hazards"
          hint="Awaiting review"
          tone="warning"
          testId="stat-open"
        />
        <StatCard
          value={`${overview?.critical ?? 0} / ${overview?.high ?? 0}`}
          label="Critical / High"
          hint="Priority review"
          tone="critical"
          testId="stat-critical"
        />
        <StatCard
          value={`${safetyOverview?.complianceRate ?? 0}%`}
          label="PPE Compliance"
          hint={`${safetyOverview?.observations ?? 0} worker observations`}
          testId="stat-compliance"
        />
        <StatCard
          value={safetyOverview?.openAlerts ?? 0}
          label="Open Safety Alerts"
          hint={`${safetyOverview?.repeatViolations ?? 0} repeated violations`}
          tone="critical"
          testId="stat-safety-alerts"
        />
      </section>

      <section className="panel-grid two">
        <div className="panel">
          <h3 className="panel-title">Risk Level Distribution</h3>
          {pieData.length ? (
            <div className="chart-wrap">
              <ResponsiveContainer width="100%" height={280}>
                <PieChart>
                  <Pie
                    data={pieData}
                    dataKey="count"
                    nameKey="level"
                    innerRadius={0}
                    outerRadius={105}
                    labelLine
                    label={({ count }) => count}
                    isAnimationActive={false}
                  >
                    {pieData.map((row) => (
                      <Cell key={row.level} fill={RISK_COLORS[row.level]} />
                    ))}
                  </Pie>
                  <Legend />
                  <Tooltip />
                </PieChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <p className="muted">No hazards recorded yet. Upload an image to begin.</p>
          )}
        </div>

        <div className="panel">
          <h3 className="panel-title">Hazard Category Distribution</h3>
          {categoryData.length ? (
            <div className="chart-wrap">
              <ResponsiveContainer width="100%" height={280}>
                <BarChart data={categoryData}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="category" />
                  <YAxis allowDecimals={false} />
                  <Tooltip />
                  <Bar dataKey="count" isAnimationActive={false}>
                    {categoryData.map((row, index) => (
                      <Cell key={row.category} fill={CATEGORY_COLORS[index % CATEGORY_COLORS.length]} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          ) : (
            <p className="muted">Select a site below, or analyse images, to populate categories.</p>
          )}
        </div>

        <div className="panel">
          <h3 className="panel-title">Hazard Detection Trends (Last 30 Days)</h3>
          <div className="chart-wrap">
            <ResponsiveContainer width="100%" height={280}>
              <LineChart data={trends}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="date" tick={{ fontSize: 11 }} minTickGap={24} />
                <YAxis allowDecimals={false} />
                <Tooltip />
                <Legend />
                <Line type="monotone" dataKey="total" stroke="#4aa3df" name="total" dot={{ r: 3 }} isAnimationActive={false} />
                <Line type="monotone" dataKey="critical" stroke="#d9534f" name="critical" dot={{ r: 3 }} isAnimationActive={false} />
                <Line type="monotone" dataKey="high" stroke="#e8873a" name="high" dot={{ r: 3 }} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="panel">
          <h3 className="panel-title">Site-wise Summary</h3>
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
            <p className="muted">Select a site to view its aggregated risk summary.</p>
          ) : summary ? (
            <div className="site-summary">
              <div className="summary-row">
                <span>{summary.site.name}</span>
                <span className="muted">{summary.site.location}</span>
              </div>
              <div className="summary-stats">
                <div>
                  <strong>{summary.images}</strong>
                  <span>images</span>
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
                      <span>{hazard.hazardType}</span>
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

        <div className="panel">
          <h3 className="panel-title">Recent Safety Alerts</h3>
          <p className="panel-note">
            Latest unresolved worker PPE violations. Open Safety Intelligence for the full queue,
            worker assignment and daily/weekly trends.
          </p>
          {safetyAlerts.length ? (
            <ul className="mini-hazard-list">
              {safetyAlerts.map((alert) => (
                <li key={alert._id}>
                  <span>
                    {alert.title}
                    {alert.workerCode ? ` · ${alert.workerCode}` : ''}
                  </span>
                  <RiskBadge level={alert.severity} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No open safety alerts. Upload an image to run the Safety Agent.</p>
          )}
        </div>
      </section>

      {error ? <ErrorBlock message={error} onRetry={load} /> : null}
    </div>
  );
}
