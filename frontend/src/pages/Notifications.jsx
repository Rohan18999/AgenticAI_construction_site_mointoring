import { useCallback, useEffect, useState } from 'react';
import {
  errorMessage,
  getNotificationConfig,
  getNotifications,
  getNotificationSummary,
  getSites,
  retryNotification,
  sendTestNotification,
} from '../services/api.js';
import { ErrorBlock, LoadingBlock, PageHeader } from '../components/Feedback.jsx';
import Icon from '../components/Icon.jsx';

const CHANNEL_LABELS = {
  email: 'Email',
  sms: 'SMS',
  slack: 'Slack',
  teams: 'Microsoft Teams',
};

const STATUSES = ['', 'Sent', 'Skipped', 'Failed', 'Pending'];
const CATEGORIES = [
  '',
  'safety_alert',
  'executive_alert',
  'incident',
  'escalation',
  'mitigation',
  'inspection',
  'test',
];

function statusTone(status) {
  if (status === 'Sent') return 'ok';
  if (status === 'Failed') return 'critical';
  if (status === 'Skipped') return 'warning';
  return 'neutral';
}

export default function Notifications() {
  const [config, setConfig] = useState(null);
  const [summary, setSummary] = useState(null);
  const [items, setItems] = useState([]);
  const [sites, setSites] = useState([]);
  const [siteId, setSiteId] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [testResult, setTestResult] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    Promise.all([getNotificationConfig(), getSites()])
      .then(([configData, siteData]) => {
        setConfig(configData);
        setSites(siteData);
      })
      .catch((err) => setError(errorMessage(err)));
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = {};
      if (siteId) params.siteId = siteId;
      if (statusFilter) params.status = statusFilter;
      if (categoryFilter) params.category = categoryFilter;
      const [listData, summaryData] = await Promise.all([
        getNotifications(params),
        getNotificationSummary(siteId || undefined),
      ]);
      setItems(listData.items || []);
      setSummary(summaryData);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [siteId, statusFilter, categoryFilter]);

  useEffect(() => {
    load();
  }, [load]);

  const sendTest = async () => {
    setBusy(true);
    setNotice('');
    setError('');
    try {
      const result = await sendTestNotification(siteId || undefined);
      setTestResult(result);
      setNotice(
        `Test dispatch: ${result.sent} sent, ${result.skipped} skipped (unconfigured), ${result.failed} failed.`,
      );
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const retry = async (item) => {
    setBusy(true);
    setNotice('');
    try {
      await retryNotification(item._id);
      setNotice(`Retried ${CHANNEL_LABELS[item.channel] || item.channel} to ${item.recipient}.`);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  if (loading && !items.length && !config) {
    return <LoadingBlock label="Loading notification service…" />;
  }

  return (
    <div>
      <PageHeader
        eyebrow="Module 8 · Notification & escalation"
        title="Notifications"
        description="Email, SMS, Slack and Teams delivery for safety alerts, incidents and escalations. Every attempt is recorded, including skipped channels."
        actions={
          <button type="button" className="btn btn-primary" onClick={sendTest} disabled={busy}>
            <Icon name="bolt" size={16} /> Send test
          </button>
        }
      />

      {notice ? <p className="notice success">{notice}</p> : null}
      {error ? <ErrorBlock message={error} onRetry={load} /> : null}

      <section className="channel-grid">
        {(config?.channels || []).map((channel) => (
          <div key={channel.key} className={`channel-card ${channel.configured ? 'is-on' : ''}`}>
            <div className="channel-head">
              <strong>{channel.label}</strong>
              <span className={`pill ${channel.configured ? 'ok' : 'warning'}`}>
                {channel.configured ? 'Configured' : 'Not configured'}
              </span>
            </div>
            <p className="muted small">{channel.detail}</p>
          </div>
        ))}
      </section>

      {testResult?.channels?.length ? (
        <section className="panel">
          <div className="panel-heading">
            <h3 className="panel-title">Last test dispatch</h3>
          </div>
          <ul className="mini-list">
            {testResult.channels.map((channel) => (
              <li key={`${channel.channel}-${channel.recipient}`}>
                <span className={`pill ${statusTone(channel.status)}`}>{channel.status}</span>
                <span>
                  {channel.label} → {channel.recipient}
                </span>
                <span className="muted small">{channel.detail}</span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {summary ? (
        <section className="stat-grid compact">
          <div className="stat-card">
            <strong>{summary.sent}</strong>
            <span>Sent</span>
          </div>
          <div className="stat-card tone-warning">
            <strong>{summary.skipped}</strong>
            <span>Skipped (unconfigured)</span>
          </div>
          <div className="stat-card tone-critical">
            <strong>{summary.failed}</strong>
            <span>Failed</span>
          </div>
          <div className="stat-card">
            <strong>{summary.pending}</strong>
            <span>Pending</span>
          </div>
          <div className="stat-card">
            <strong>
              {summary.lastSentAt ? new Date(summary.lastSentAt).toLocaleString() : '–'}
            </strong>
            <span>Last sent</span>
          </div>
        </section>
      ) : null}

      <section className="panel">
        <div className="panel-heading">
          <h3 className="panel-title">Routing rules</h3>
          <span className="panel-count">{config?.events?.length ?? 0}</span>
        </div>
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Event</th>
                <th>Default channels</th>
                <th>Escalates at</th>
                <th>What it covers</th>
              </tr>
            </thead>
            <tbody>
              {(config?.events || []).map((event) => (
                <tr key={event.key}>
                  <td>
                    <strong>{event.label}</strong>
                  </td>
                  <td>{event.defaultChannels.map((key) => CHANNEL_LABELS[key] || key).join(', ')}</td>
                  <td>{event.escalateAt}</td>
                  <td className="muted small">{event.description}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="muted small">
          Contacts are configured per site. A contact only receives the channels and severities they
          accept; workspace fallbacks are used when a site has no eligible contact.
        </p>
      </section>

      <section className="toolbar panel">
        <label className="field">
          <span>Site</span>
          <select className="select" value={siteId} onChange={(event) => setSiteId(event.target.value)}>
            <option value="">All sites</option>
            {sites.map((site) => (
              <option key={site._id} value={site._id}>
                {site.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Status</span>
          <select
            className="select"
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
          >
            {STATUSES.map((status) => (
              <option key={status || 'all'} value={status}>
                {status || 'All statuses'}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Category</span>
          <select
            className="select"
            value={categoryFilter}
            onChange={(event) => setCategoryFilter(event.target.value)}
          >
            {CATEGORIES.map((category) => (
              <option key={category || 'all'} value={category}>
                {category || 'All categories'}
              </option>
            ))}
          </select>
        </label>
      </section>

      <section className="panel">
        <div className="panel-heading">
          <h3 className="panel-title">Delivery log</h3>
          <span className="panel-count">{items.length}</span>
        </div>
        {items.length ? (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Channel</th>
                  <th>Recipient</th>
                  <th>Category</th>
                  <th>Severity</th>
                  <th>Status</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item._id}>
                    <td>{new Date(item.createdAt).toLocaleString()}</td>
                    <td>{CHANNEL_LABELS[item.channel] || item.channel}</td>
                    <td>
                      {item.recipient}
                      <span className="muted small block">{item.recipientName}</span>
                    </td>
                    <td>{item.category}</td>
                    <td>{item.severity}</td>
                    <td>
                      <span className={`pill ${statusTone(item.status)}`}>{item.status}</span>
                      {item.detail ? <span className="muted small block">{item.detail}</span> : null}
                    </td>
                    <td>
                      {item.status !== 'Sent' ? (
                        <button
                          type="button"
                          className="btn btn-small"
                          onClick={() => retry(item)}
                          disabled={busy}
                        >
                          Retry
                        </button>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">
            No notification has been recorded yet. Channels that are not configured are written as
            “Skipped”, never as delivered.
          </p>
        )}
      </section>
    </div>
  );
}
