import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { errorMessage, getHazards, getSites } from '../services/api.js';
import { RiskBadge, StatusBadge } from '../components/Badges.jsx';
import { ErrorBlock, EmptyBlock, LoadingBlock, PageHeader } from '../components/Feedback.jsx';
import Icon from '../components/Icon.jsx';

const STATUSES = ['Open', 'Acknowledged', 'In Progress', 'Resolved', 'Dismissed'];
const RISK_LEVELS = ['Low', 'Medium', 'High', 'Critical'];
const CATEGORIES = ['ppe', 'equipment', 'electrical', 'environment', 'housekeeping', 'structural'];

function formatDate(value) {
  if (!value) return '—';
  return new Date(value).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export default function Hazards() {
  const [searchParams] = useSearchParams();
  const [sites, setSites] = useState([]);
  const [filters, setFilters] = useState({
    q: '',
    status: '',
    riskLevel: '',
    category: '',
    siteId: searchParams.get('siteId') || '',
    sort: 'newest',
  });
  const [result, setResult] = useState({ items: [], total: 0, page: 1, pages: 1 });
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = { page, limit: 20 };
      Object.entries(filters).forEach(([key, value]) => {
        if (value) params[key] = value;
      });
      setResult(await getHazards(params));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [filters, page]);

  useEffect(() => {
    getSites().then(setSites).catch(() => {});
  }, []);

  useEffect(() => {
    const timeout = setTimeout(load, filters.q ? 250 : 0);
    return () => clearTimeout(timeout);
  }, [load, filters.q]);

  function update(name, value) {
    setPage(1);
    setFilters((prev) => ({ ...prev, [name]: value }));
  }

  function clear() {
    setPage(1);
    setFilters({ q: '', status: '', riskLevel: '', category: '', siteId: '', sort: 'newest' });
  }

  const activeFilters = Object.entries(filters).filter(
    ([key, value]) => value && key !== 'sort',
  ).length;

  return (
    <div>
      <PageHeader
        eyebrow="Register"
        title="Hazard management"
        description="Every record was produced by the rule-based Site Risk Agent and scored Severity × Likelihood. Open a record to inspect the evidence and change its review status."
        actions={
          <span className="header-count">
            <strong>{result.total}</strong> records
          </span>
        }
      />

      <section className="filter-bar">
        <div className="search-field">
          <Icon name="search" size={16} />
          <input
            className="input"
            placeholder="Search hazard, class or recommendation…"
            value={filters.q}
            onChange={(event) => update('q', event.target.value)}
            aria-label="Search hazard"
          />
        </div>
        <select className="select" value={filters.status} onChange={(e) => update('status', e.target.value)} aria-label="Status">
          <option value="">All statuses</option>
          {STATUSES.map((status) => (
            <option key={status} value={status}>
              {status}
            </option>
          ))}
        </select>
        <select className="select" value={filters.riskLevel} onChange={(e) => update('riskLevel', e.target.value)} aria-label="Risk level">
          <option value="">All risk levels</option>
          {RISK_LEVELS.map((level) => (
            <option key={level} value={level}>
              {level}
            </option>
          ))}
        </select>
        <select className="select" value={filters.category} onChange={(e) => update('category', e.target.value)} aria-label="Hazard category">
          <option value="">All categories</option>
          {CATEGORIES.map((category) => (
            <option key={category} value={category}>
              {category}
            </option>
          ))}
        </select>
        <select className="select wide" value={filters.siteId} onChange={(e) => update('siteId', e.target.value)} aria-label="Site">
          <option value="">All sites</option>
          {sites.map((site) => (
            <option key={site._id} value={site._id}>
              {site.name}
            </option>
          ))}
        </select>
        <select className="select" value={filters.sort} onChange={(e) => update('sort', e.target.value)} aria-label="Sort">
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
          <option value="risk">Highest risk</option>
          <option value="severity">Highest severity</option>
        </select>
        <button type="button" className="btn btn-ghost" onClick={clear} disabled={!activeFilters}>
          <Icon name="filter" size={14} /> Clear{activeFilters ? ` (${activeFilters})` : ''}
        </button>
      </section>

      {error ? <ErrorBlock message={error} onRetry={load} /> : null}

      {loading ? (
        <LoadingBlock label="Loading hazard records…" />
      ) : result.items.length === 0 ? (
        <EmptyBlock title="No hazards match these filters">
          Adjust the filters, or analyse media from Media monitoring to generate hazard records.
        </EmptyBlock>
      ) : (
        <>
          <div className="panel table-panel">
            <div className="table-scroll">
              <table className="data-table hazard-table" data-testid="hazard-table">
                <thead>
                  <tr>
                    <th>Hazard</th>
                    <th>Site</th>
                    <th className="num">S × L</th>
                    <th className="num">Score</th>
                    <th>Level</th>
                    <th>Detected</th>
                    <th>Status</th>
                    <th aria-label="Actions" />
                  </tr>
                </thead>
                <tbody>
                  {result.items.map((hazard) => (
                    <tr key={hazard._id}>
                      <td className="hazard-name">
                        <Link to={`/hazards/${hazard._id}`}>{hazard.hazardType}</Link>
                        <span className="row-sub">
                          <span className="class-chip">{hazard.className}</span>
                          {hazard.category}
                        </span>
                      </td>
                      <td>{hazard.siteId?.name || '—'}</td>
                      <td className="num mono">
                        {hazard.severity} × {hazard.likelihood}
                      </td>
                      <td className="num mono score-cell">{hazard.riskScore}/25</td>
                      <td>
                        <RiskBadge level={hazard.riskLevel} />
                      </td>
                      <td className="nowrap">{formatDate(hazard.detectedAt)}</td>
                      <td>
                        <StatusBadge status={hazard.status} />
                      </td>
                      <td>
                        <Link to={`/hazards/${hazard._id}`} className="icon-link" aria-label="Inspect hazard">
                          <Icon name="chevronRight" size={16} />
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          <div className="pagination">
            <span className="muted">
              {result.total} hazard{result.total === 1 ? '' : 's'} · page {result.page} of {result.pages}
            </span>
            <div>
              <button
                type="button"
                className="btn btn-small btn-ghost"
                disabled={page <= 1}
                onClick={() => setPage((value) => Math.max(1, value - 1))}
              >
                <Icon name="chevronLeft" size={14} /> Previous
              </button>
              <button
                type="button"
                className="btn btn-small btn-ghost"
                disabled={page >= result.pages}
                onClick={() => setPage((value) => value + 1)}
              >
                Next <Icon name="chevronRight" size={14} />
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
