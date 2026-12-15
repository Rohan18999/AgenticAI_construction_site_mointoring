import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  downloadProjectReportPdf,
  errorMessage,
  generateProjectReports,
  getLatestProjectReports,
  getProjectReport,
  getProjectReports,
  getSites,
} from '../services/api.js';
import { RiskBadge, StatusBadge } from '../components/Badges.jsx';
import { EmptyBlock, ErrorBlock, LoadingBlock, PageHeader } from '../components/Feedback.jsx';
import Icon from '../components/Icon.jsx';

const REPORT_TYPES = [
  { key: '', label: 'All reports' },
  { key: 'daily', label: 'Daily site' },
  { key: 'executive', label: 'Executive summary' },
  { key: 'audit', label: 'Audit-ready' },
  { key: 'health', label: 'Project health' },
  { key: 'incident', label: 'Per-incident', onDemand: true },
];

const TYPE_LABELS = {
  daily: 'Daily site report',
  executive: 'Executive risk summary',
  audit: 'Audit-ready documentation',
  health: 'Project health report',
  incident: 'Per-incident report',
};

const TYPE_HINTS = {
  daily: 'The last 24 hours of site activity and outstanding action.',
  executive: 'How risky the project is, what causes it and what to do next.',
  audit: 'Evidence register and compliance findings for an auditor.',
  health: 'A balanced view of schedule, safety and control health.',
  incident: 'One incident in detail with its evidence trail and corrective actions. Generated on demand.',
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

function formatDay(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString(undefined, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
  });
}

function statusTone(status) {
  if (/^(Ready|Available|Resolved|Completed)$/i.test(status || '')) return 'ok';
  if (/^(Failed|Critical)$/i.test(status || '')) return 'critical';
  return 'warning';
}

function SectionItems({ items = [] }) {
  if (!items.length) return null;
  return (
    <div className="report-items">
      {items.map((item, index) => (
        <div className="report-item" key={`${item.label || item.refId || 'item'}-${index}`}>
          <div className="report-item-head">
            <strong>{item.label || item.refId || 'Finding'}</strong>
            {item.value ? <span className="report-item-value">{item.value}</span> : null}
            {item.status ? <StatusBadge status={item.status} /> : null}
            {item.severity ? <RiskBadge level={item.severity} /> : null}
          </div>
          {item.detail ? <p className="report-item-detail">{item.detail}</p> : null}
          {item.path ? (
            <Link className="text-link report-item-link" to={item.path}>
              Open record <Icon name="arrowRight" size={13} />
            </Link>
          ) : null}
        </div>
      ))}
    </div>
  );
}

function ReportDetail({ report, intelligence, busy, onDownload, onClose }) {
  return (
    <div className="report-detail" data-testid="report-detail">
      <div className="report-detail-head">
        <div>
          <span className="page-eyebrow">{TYPE_LABELS[report.reportType] || report.reportType}</span>
          <h2>{report.title}</h2>
          <p className="panel-note">
            Generated {formatDate(report.generatedAt)} · {report.reportVersion} ·{' '}
            {report.generatedBy || 'Platform'}
          </p>
        </div>
        <div className="report-detail-actions">
          <button
            type="button"
            className="btn btn-ghost btn-small"
            onClick={onClose}
          >
            Close
          </button>
          <button
            type="button"
            className="btn btn-primary btn-small"
            onClick={() => onDownload(report)}
            disabled={busy === `pdf-${report._id}`}
          >
            <Icon name="fileText" size={14} />
            {busy === `pdf-${report._id}` ? 'Preparing…' : 'Download PDF'}
          </button>
        </div>
      </div>

      <div className="report-meta-grid">
        <div>
          <span className="meta-label">Period</span>
          <strong>
            {formatDay(report.periodFrom)} → {formatDay(report.periodTo)}
          </strong>
        </div>
        <div>
          <span className="meta-label">Project risk</span>
          <strong>
            {report.metrics?.projectRiskScore == null
              ? '—'
              : `${report.metrics.projectRiskScore}/100`}{' '}
            {report.metrics?.projectRiskLevel ? (
              <RiskBadge level={report.metrics.projectRiskLevel} />
            ) : null}
          </strong>
        </div>
        <div>
          <span className="meta-label">Open hazards</span>
          <strong>{report.metrics?.openHazards ?? '—'}</strong>
        </div>
        <div>
          <span className="meta-label">Evidence coverage</span>
          <strong>
            {report.metrics?.dataCompleteness == null
              ? '—'
              : `${report.metrics.dataCompleteness}%`}
          </strong>
        </div>
      </div>

      <div className="report-summary">
        <span className="meta-label">Executive summary</span>
        <p>{report.summary}</p>
      </div>

      <div className="report-sections">
        {(report.sections || []).map((section, index) => (
          <section className="report-section" key={section.key || index}>
            <h3>
              <span className="report-section-index">{String(index + 1).padStart(2, '0')}</span>
              {section.title}
            </h3>
            {section.body ? <p className="report-section-body">{section.body}</p> : null}
            {section.bullets?.length ? (
              <ul className="recommendation-list">
                {section.bullets.map((bullet) => (
                  <li key={bullet}>{bullet}</li>
                ))}
              </ul>
            ) : null}
            <SectionItems items={section.items} />
          </section>
        ))}
      </div>

      {intelligence?.methodology?.forecast ? (
        <p className="panel-note report-disclaimer">{intelligence.methodology.forecast}</p>
      ) : null}
    </div>
  );
}

export default function Reports() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [sites, setSites] = useState([]);
  const [siteId, setSiteId] = useState('');
  const [reportType, setReportType] = useState('');
  const [latest, setLatest] = useState([]);
  const [items, setItems] = useState([]);
  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const deepLinkId = searchParams.get('report');

  const loadSite = useCallback(async (selectedSite) => {
    if (!selectedSite) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const [latestResult, listResult] = await Promise.all([
        getLatestProjectReports(selectedSite),
        getProjectReports({ siteId: selectedSite, limit: 50 }),
      ]);
      setLatest((latestResult.reports || []).filter(Boolean));
      setItems(listResult.items || []);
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
          await loadSite(list[0]._id);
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
  }, [loadSite]);

  useEffect(() => {
    if (!deepLinkId) {
      setDetail(null);
      return;
    }
    let active = true;
    (async () => {
      setBusy(`detail-${deepLinkId}`);
      try {
        const result = await getProjectReport(deepLinkId);
        if (!active) return;
        setDetail(result);
        if (result?.report?.siteId) {
          const reportSiteId = String(result.report.siteId);
          setSiteId(reportSiteId);
          loadSite(reportSiteId);
        }
      } catch (err) {
        if (active) setError(errorMessage(err));
      } finally {
        if (active) setBusy('');
      }
    })();
    return () => {
      active = false;
    };
  }, [deepLinkId]);

  async function changeSite(event) {
    const value = event.target.value;
    setSiteId(value);
    setNotice('');
    if (deepLinkId) setSearchParams({}, { replace: true });
    await loadSite(value);
  }

  async function openReport(report) {
    setBusy(`detail-${report._id}`);
    setError('');
    try {
      const result = await getProjectReport(report._id);
      setDetail(result);
      setSearchParams({ report: report._id }, { replace: true });
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  }

  async function generate(typeKey) {
    if (!siteId) {
      setError('Select a site before generating reports.');
      return;
    }
    setBusy('generate');
    setError('');
    setNotice('');
    try {
      const result = await generateProjectReports(siteId, {
        refresh: true,
        generatedBy: 'Reports center',
        ...(typeKey ? { reportTypes: [typeKey] } : {}),
      });
      setNotice(
        `${result.reports.length} report(s) generated from project risk ${
          result.intelligence?.projectRiskScore ?? '—'
        }/100.`,
      );
      await loadSite(siteId);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  }

  async function download(report) {
    setBusy(`pdf-${report._id}`);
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

  const visibleItems = useMemo(
    () => (reportType ? items.filter((report) => report.reportType === reportType) : items),
    [items, reportType],
  );

  if (loading && !sites.length) return <LoadingBlock label="Loading reports…" />;

  if (!sites.length) {
    return (
      <div>
        <PageHeader
          eyebrow="Milestone 4"
          title="Report center"
          description="Generate the four Milestone 4 report types from a project assessment."
        />
        <EmptyBlock title="No construction site yet">
          Create a site, upload monitoring media and run the executive workflow. Reports are built
          from the persisted agent findings, so they always reference the same evidence.
        </EmptyBlock>
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        eyebrow="Milestone 4"
        title="Report center"
        description="Daily, executive, audit-ready and project-health reports generated from one consolidated assessment."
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
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => generate()}
              disabled={!siteId || busy === 'generate'}
            >
              <Icon name="bolt" size={15} />
              {busy === 'generate' ? 'Generating…' : 'Generate reports'}
            </button>
          </>
        }
      />

      {error ? (
        <ErrorBlock message={error} onRetry={() => (siteId ? loadSite(siteId) : null)} />
      ) : null}
      {notice ? (
        <p className="notice" role="status">
          {notice}
        </p>
      ) : null}

      <section className="report-type-grid">
        {REPORT_TYPES.filter((type) => type.key).map((type) => {
          const report = latest.find((entry) => entry.reportType === type.key);
          return (
            <button
              type="button"
              className={`report-type-card${report ? ' has-report' : ''}`}
              key={type.key}
              onClick={() => {
                if (report) openReport(report);
                else if (type.onDemand) generate(type.key);
              }}
            >
              <div className="report-type-top">
                <strong>{type.label}</strong>
                {report ? <StatusBadge status={report.status} /> : <span className="badge">Missing</span>}
              </div>
              <p>{TYPE_HINTS[type.key]}</p>
              <span className="report-type-meta">
                {report ? `Generated ${formatDate(report.generatedAt)}` : 'Not generated yet'}
              </span>
            </button>
          );
        })}
      </section>

      {detail ? (
        <ReportDetail
          report={detail.report}
          intelligence={detail.intelligence}
          busy={busy}
          onDownload={download}
          onClose={() => {
            setDetail(null);
            setSearchParams({}, { replace: true });
          }}
        />
      ) : null}

      <div className="panel" data-testid="report-list">
        <div className="panel-heading">
          <div>
            <div className="panel-title">Report history</div>
            <p className="panel-note">
              Every report is stored with the intelligence run it was generated from.
            </p>
          </div>
          <div className="report-filters">
            {REPORT_TYPES.map((type) => (
              <button
                type="button"
                key={type.key || 'all'}
                className={`chip${reportType === type.key ? ' active' : ''}`}
                onClick={() => setReportType(type.key)}
              >
                {type.label}
              </button>
            ))}
          </div>
        </div>

        {loading ? (
          <LoadingBlock label="Refreshing reports…" />
        ) : visibleItems.length ? (
          <div className="report-list">
            {visibleItems.map((report) => (
              <div className="report-row" key={report._id}>
                <div className="report-row-main">
                  <div className="report-row-title">
                    <strong>{report.title}</strong>
                    <span className={`badge status-${statusTone(report.status)}`}>
                      {REPORT_TYPES.find((type) => type.key === report.reportType)?.label ||
                        report.reportType}
                    </span>
                  </div>
                  <span className="cell-sub">
                    {formatDate(report.generatedAt)} · {report.reportVersion} ·{' '}
                    {report.sections?.length || 0} section(s)
                  </span>
                </div>
                <div className="report-row-actions">
                  <button
                    type="button"
                    className="btn btn-ghost btn-small"
                    onClick={() => openReport(report)}
                    disabled={busy === `detail-${report._id}`}
                  >
                    View
                  </button>
                  <button
                    type="button"
                    className="btn btn-ghost btn-small"
                    onClick={() => download(report)}
                    disabled={busy === `pdf-${report._id}`}
                  >
                    <Icon name="fileText" size={13} />
                    {busy === `pdf-${report._id}` ? 'PDF…' : 'PDF'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <EmptyBlock title="No reports match this filter">
            Generate a report or choose a different type.
          </EmptyBlock>
        )}
      </div>
    </div>
  );
}
