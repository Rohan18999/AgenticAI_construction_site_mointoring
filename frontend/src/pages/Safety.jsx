import { useCallback, useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ReferenceDot,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  assignAssessmentWorker,
  checkOutAttendance,
  createWorker,
  errorMessage,
  getAttendance,
  getAttendanceSummary,
  getSafetyAlerts,
  getSafetyAssessments,
  getSafetyBehavior,
  getSafetyOverview,
  getSafetyTrends,
  getSites,
  getWorkers,
  recordAttendance,
  updateSafetyAlertStatus,
} from '../services/api.js';
import StatCard from '../components/StatCard.jsx';
import { RiskBadge, StatusBadge } from '../components/Badges.jsx';
import { ErrorBlock, LoadingBlock, PageHeader } from '../components/Feedback.jsx';
import Icon from '../components/Icon.jsx';

const SEVERITIES = ['Critical', 'High', 'Medium', 'Low'];

const TOOLTIP_STYLE = {
  borderRadius: 10,
  border: '1px solid #e2e8f0',
  boxShadow: '0 8px 24px rgba(15, 23, 42, 0.12)',
  fontSize: 12,
};

function workerLabel(assessment) {
  return (
    assessment.workerId?.name ||
    assessment.workerCode ||
    `Observation ${Number(assessment.observationIndex) + 1}`
  );
}

export default function Safety() {
  const [sites, setSites] = useState([]);
  const [siteId, setSiteId] = useState('');
  const [overview, setOverview] = useState(null);
  const [trends, setTrends] = useState([]);
  const [granularity, setGranularity] = useState('day');
  const [assessments, setAssessments] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [alertSeverity, setAlertSeverity] = useState('');
  const [workers, setWorkers] = useState([]);
  const [behavior, setBehavior] = useState(null);
  const [attendance, setAttendance] = useState(null);
  const [attendanceRows, setAttendanceRows] = useState([]);
  const [attendanceForm, setAttendanceForm] = useState({ workerId: '', zone: '', note: '' });
  const [workerForm, setWorkerForm] = useState({ code: '', name: '' });
  const [drafts, setDrafts] = useState({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const load = useCallback(
    async (selectedSite = siteId, selectedGranularity = granularity, severity = alertSeverity) => {
      setLoading(true);
      setError('');
      try {
        const [siteList, safetyOverview, safetyTrends, assessmentData, alertData, workerData, behaviorData, attendanceData, attendanceList] =
          await Promise.all([
            getSites(),
            getSafetyOverview(selectedSite),
            getSafetyTrends({
              granularity: selectedGranularity,
              days: 30,
              weeks: 12,
              siteId: selectedSite,
            }),
            getSafetyAssessments(
              selectedSite ? { siteId: selectedSite, limit: 25 } : { limit: 25 },
            ),
            getSafetyAlerts({
              limit: 50,
              ...(selectedSite ? { siteId: selectedSite } : {}),
              ...(severity ? { severity } : {}),
            }),
            getWorkers(selectedSite),
            getSafetyBehavior(selectedSite || undefined),
            selectedSite ? getAttendanceSummary(selectedSite) : Promise.resolve(null),
            selectedSite ? getAttendance(selectedSite, { limit: 25 }) : Promise.resolve(null),
          ]);
        setSites(siteList);
        setOverview(safetyOverview);
        setTrends(safetyTrends);
        setAssessments(assessmentData.items || []);
        setAlerts(alertData.items || []);
        setWorkers(workerData);
        setBehavior(behaviorData);
        setAttendance(attendanceData);
        setAttendanceRows(attendanceList?.items || []);
        setDrafts((prev) => {
          const next = { ...prev };
          (assessmentData.items || []).forEach((assessment) => {
            if (next[assessment._id] === undefined) {
              next[assessment._id] = assessment.workerId?._id || '';
            }
          });
          return next;
        });
      } catch (err) {
        setError(errorMessage(err));
      } finally {
        setLoading(false);
      }
    },
    [siteId, granularity, alertSeverity],
  );

  useEffect(() => {
    load('', 'day', '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function changeSite(event) {
    const value = event.target.value;
    setSiteId(value);
    await load(value, granularity, alertSeverity);
  }

  async function changeGranularity(value) {
    setGranularity(value);
    await load(siteId, value, alertSeverity);
  }

  async function changeSeverity(event) {
    const value = event.target.value;
    setAlertSeverity(value);
    await load(siteId, granularity, value);
  }

  async function addWorker(event) {
    event.preventDefault();
    if (!siteId) {
      setError('Select a site before adding a worker.');
      return;
    }
    if (!workerForm.code.trim() && !workerForm.name.trim()) {
      setError('Enter a worker code or name.');
      return;
    }
    setBusy('worker');
    setError('');
    setNotice('');
    try {
      await createWorker({ siteId, ...workerForm });
      setWorkerForm({ code: '', name: '' });
      setNotice('Worker record created.');
      await load(siteId, granularity, alertSeverity);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  }

  async function assignWorker(assessment) {
    const workerId = drafts[assessment._id];
    if (!workerId) {
      setError('Choose a worker before assigning this observation.');
      return;
    }
    setBusy(assessment._id);
    setError('');
    setNotice('');
    try {
      await assignAssessmentWorker(assessment._id, { workerId });
      setNotice('Worker assigned; repeat violations recalculated.');
      await load(siteId, granularity, alertSeverity);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  }

  async function updateAlert(alert, status) {
    setBusy(alert._id);
    setError('');
    setNotice('');
    try {
      await updateSafetyAlertStatus(alert._id, status, 'Supervisor');
      setNotice(`${status === 'Resolved' ? 'Resolved' : 'Acknowledged'} alert: ${alert.title}`);
      await load(siteId, granularity, alertSeverity);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  }

  async function checkIn(event) {
    event.preventDefault();
    if (!siteId) {
      setError('Select a site before recording attendance.');
      return;
    }
    if (!attendanceForm.workerId) {
      setError('Choose a worker to check in.');
      return;
    }
    setBusy('attendance');
    setError('');
    setNotice('');
    try {
      await recordAttendance({
        siteId,
        workerId: attendanceForm.workerId,
        zone: attendanceForm.zone || 'Site-wide',
        note: attendanceForm.note,
        recordedBy: 'Supervisor',
      });
      setAttendanceForm({ workerId: '', zone: '', note: '' });
      setNotice('Attendance recorded.');
      await load(siteId, granularity, alertSeverity);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  }

  async function checkOut(row) {
    setBusy(`attendance-${row._id}`);
    setError('');
    setNotice('');
    try {
      await checkOutAttendance(row._id, siteId, { recordedBy: 'Supervisor' });
      setNotice('Worker checked out.');
      await load(siteId, granularity, alertSeverity);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy('');
    }
  }

  if (loading) return <LoadingBlock label="Loading safety intelligence…" />;

  const attention = workers.filter((worker) => worker.safetyHistory?.attention);
  const trendPoints = trends.filter((point) => point.complianceRate != null);
  const onlyTrendPoint = trendPoints.length === 1 ? trendPoints[0] : null;

  return (
    <div>
      <PageHeader
        eyebrow="Milestone 2"
        title="Safety intelligence"
        description="Worker PPE observations, repeat-violation records and the alert queue produced by the Safety Agent."
        actions={
          <select
            className="select"
            value={siteId}
            onChange={changeSite}
            aria-label="Choose safety site"
          >
            <option value="">All sites</option>
            {sites.map((site) => (
              <option key={site._id} value={site._id}>
                {site.name}
              </option>
            ))}
          </select>
        }
      />

      {error ? (
        <ErrorBlock message={error} onRetry={() => load(siteId, granularity, alertSeverity)} />
      ) : null}
      {notice ? <div className="notice">{notice}</div> : null}

      <section className="stat-grid">
        <StatCard
          value={`${overview?.complianceRate ?? 0}%`}
          label="PPE compliance"
          hint={`${overview?.compliantWorkers ?? 0}/${overview?.observations ?? 0} observations with no violation`}
          tone="ok"
          testId="safety-compliance"
        />
        <StatCard
          value={overview?.violations ?? 0}
          label="Violations"
          hint="Explicit missing-PPE evidence"
          tone="warning"
        />
        <StatCard
          value={overview?.repeatViolations ?? 0}
          label="Repeated"
          hint="2nd+ occurrence for a worker"
          tone="warning"
        />
        <StatCard
          value={overview?.unverifiedWorkers ?? 0}
          label="Unverified"
          hint={`Only ${overview?.verifiedCoverage ?? 0}% had every item visible`}
        />
        <StatCard
          value={overview?.openAlerts ?? 0}
          label="Open alerts"
          hint="Unresolved safety alerts"
          tone="critical"
        />
      </section>

      <section className="panel-grid two">
        <div className="panel">
          <div className="panel-heading">
            <h3 className="panel-title">Worker attendance</h3>
            {attendance ? (
              <span className="panel-count">{attendance.date}</span>
            ) : (
              <span className="panel-count">Select a site</span>
            )}
          </div>
          {!siteId ? (
            <p className="muted">Select a site to record and review attendance.</p>
          ) : (
            <>
              <div className="summary-stats">
                <div>
                  <strong>{attendance?.presentToday ?? 0}</strong>
                  <span>present today</span>
                </div>
                <div>
                  <strong>{attendance?.attendanceRate == null ? '–' : `${attendance.attendanceRate}%`}</strong>
                  <span>of active workers</span>
                </div>
                <div>
                  <strong>{attendance?.checkedInNow ?? 0}</strong>
                  <span>on site now</span>
                </div>
                <div>
                  <strong>{attendance?.hoursToday ?? 0}</strong>
                  <span>hours logged</span>
                </div>
              </div>
              <form className="attendance-form" onSubmit={checkIn}>
                <label className="field-inline">
                  <span>Worker</span>
                  <select
                    className="select"
                    value={attendanceForm.workerId}
                    onChange={(event) =>
                      setAttendanceForm({ ...attendanceForm, workerId: event.target.value })
                    }
                  >
                    <option value="">Choose a worker…</option>
                    {workers.map((worker) => (
                      <option key={worker._id} value={worker._id}>
                        {worker.name || worker.code}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field-inline">
                  <span>Zone</span>
                  <select
                    className="select"
                    value={attendanceForm.zone}
                    onChange={(event) =>
                      setAttendanceForm({ ...attendanceForm, zone: event.target.value })
                    }
                  >
                    <option value="">Site-wide</option>
                    {(sites.find((site) => site._id === siteId)?.zones || []).map((zone) => (
                      <option key={zone.name} value={zone.name}>
                        {zone.name}
                      </option>
                    ))}
                  </select>
                </label>
                <button type="submit" className="btn btn-primary" disabled={busy === 'attendance'}>
                  Check in
                </button>
              </form>
              {attendanceRows.length ? (
                <ul className="attendance-list">
                  {attendanceRows.slice(0, 6).map((row) => (
                    <li key={row._id}>
                      <span>
                        <strong>{row.workerId?.name || row.workerName || row.workerCode || 'Worker'}</strong>
                        <span className="muted small block">
                          {row.shiftDate} · {row.zone || 'Site-wide'} · {row.status}
                          {row.hours ? ` · ${row.hours}h` : ''}
                        </span>
                      </span>
                      {row.status === 'Checked In' ? (
                        <button
                          type="button"
                          className="btn btn-small btn-ghost"
                          onClick={() => checkOut(row)}
                          disabled={busy === `attendance-${row._id}`}
                        >
                          Check out
                        </button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted small">No attendance has been recorded for this site yet.</p>
              )}
              <p className="muted small">
                Attendance is recorded by a person or an access-control export. It is never inferred
                from a detection.
              </p>
            </>
          )}
        </div>

        <div className="panel">
          <div className="panel-heading">
            <h3 className="panel-title">Unsafe worker behaviour</h3>
            <span className="panel-count">
              {behavior?.unsafeBehaviorRate == null ? '–' : `${behavior.unsafeBehaviorRate}%`}
            </span>
          </div>
          {behavior?.flags?.length ? (
            <ul className="behavior-list">
              {behavior.flags.map((flag) => (
                <li key={flag.key}>
                  <RiskBadge level={flag.severity} />
                  <div>
                    <strong>{flag.label}</strong>
                    <span className="muted small block">
                      {flag.count} observation(s)
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted">No unsafe-behaviour flag was raised in the last 30 days.</p>
          )}
          {behavior?.byZone?.length ? (
            <>
              <h4 className="mini-heading">Flags by zone</h4>
              <div className="tag-row">
                {behavior.byZone.map((zone) => (
                  <span key={zone.zone} className="tag">
                    {zone.zone} · {zone.count}
                  </span>
                ))}
              </div>
            </>
          ) : null}
          <p className="muted small">
            Flags come from the same evidence as the PPE assessment: explicit missing items, multiple
            simultaneous failures, unverifiable items and approximate machinery proximity.
          </p>
        </div>
      </section>

      <p className="panel-note">
        Compliance counts observations that produced no missing-PPE violation. Items the model could
        not see (typically goggles or gloves) are tracked as <strong>unverified</strong> and shown
        separately rather than being treated as violations &mdash;{' '}
        {overview?.fullyVerifiedCompliant ?? 0} observation(s) had every required item positively
        verified and no violation.
      </p>

      <section className="panel-grid two">
        <div className="panel">
          <div className="panel-heading">
            <h3 className="panel-title">PPE compliance trend</h3>
            <div className="segmented" role="group" aria-label="Trend granularity">
              <button
                type="button"
                className={`segment${granularity === 'day' ? ' active' : ''}`}
                onClick={() => changeGranularity('day')}
              >
                Daily
              </button>
              <button
                type="button"
                className={`segment${granularity === 'week' ? ' active' : ''}`}
                onClick={() => changeGranularity('week')}
              >
                Weekly
              </button>
            </div>
          </div>
          <div className="chart-wrap">
            {trendPoints.length ? (
              <ResponsiveContainer width="100%" height={280}>
                <LineChart data={trends}>
                  <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#eef2f7" />
                  <XAxis
                    dataKey="label"
                    tick={{ fontSize: 11 }}
                    minTickGap={16}
                    tickLine={false}
                    axisLine={false}
                  />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
                  <Tooltip
                    contentStyle={TOOLTIP_STYLE}
                    formatter={(value) => (value == null ? 'No observations' : `${value}%`)}
                  />
                  <Legend iconType="circle" iconSize={8} />
                  <Line
                    type="monotone"
                    dataKey="complianceRate"
                    name="Compliance %"
                    stroke="#1f5fd6"
                    connectNulls={false}
                    dot={{ r: 3 }}
                    activeDot={{ r: 5 }}
                    isAnimationActive={false}
                  />
                  {onlyTrendPoint ? (
                    <ReferenceDot
                      x={onlyTrendPoint.label}
                      y={onlyTrendPoint.complianceRate}
                      r={6}
                      fill="#1f5fd6"
                      stroke="#fff"
                      strokeWidth={2}
                      label={{
                        value: `${onlyTrendPoint.complianceRate}%`,
                        position: 'top',
                        fill: '#263349',
                        fontSize: 12,
                      }}
                    />
                  ) : null}
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <div className="chart-empty">No safety observations in this period.</div>
            )}
          </div>
          <p className="panel-note">
            {trendPoints.length === 0
              ? 'Upload and analyse an image to populate the compliance trend.'
              : trendPoints.length === 1
                ? `Only ${onlyTrendPoint.label} has observations (${onlyTrendPoint.observations} worker(s), ${onlyTrendPoint.complianceRate}% compliant). A line needs at least two periods; upload on another day to see the trend.`
                : 'Days/weeks without observations are left blank rather than plotted as 0%.'}
          </p>
        </div>

        <div className="panel">
          <div className="panel-heading">
            <h3 className="panel-title">Missing PPE breakdown</h3>
            <span className="panel-count">
              {(overview?.violationBreakdown || []).reduce((sum, row) => sum + row.count, 0)}
            </span>
          </div>
          <div className="chart-wrap">
            <ResponsiveContainer width="100%" height={280}>
              <BarChart data={overview?.violationBreakdown || []}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#eef2f7" />
                <XAxis dataKey="ppeType" tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} tickLine={false} axisLine={false} />
                <Tooltip contentStyle={TOOLTIP_STYLE} />
                <Bar
                  dataKey="count"
                  fill="#c02a2a"
                  radius={[6, 6, 0, 0]}
                  barSize={26}
                  isAnimationActive={false}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
          <p className="panel-note">
            Counts only explicit <code>no_*</code> detections associated with a worker; items that
            were simply not visible are reported as unverified, not as violations.
          </p>
        </div>
      </section>

      <section className="panel form-panel">
        <div className="panel-heading">
          <h3 className="panel-title">Worker register</h3>
          <span className="panel-count">{workers.length}</span>
        </div>
        <form className="site-form" onSubmit={addWorker}>
          <div className="site-form-row">
            <label>
              <span>Worker code</span>
              <input
                value={workerForm.code}
                onChange={(event) =>
                  setWorkerForm((prev) => ({ ...prev, code: event.target.value }))
                }
                maxLength={60}
                placeholder="e.g. W-014"
              />
            </label>
            <label>
              <span>Worker name</span>
              <input
                value={workerForm.name}
                onChange={(event) =>
                  setWorkerForm((prev) => ({ ...prev, name: event.target.value }))
                }
                maxLength={120}
                placeholder="Full name"
              />
            </label>
          </div>
          <div className="form-actions">
            <button className="btn btn-primary" type="submit" disabled={!siteId || busy === 'worker'}>
              <Icon name="plus" size={15} />
              Add worker
            </button>
          </div>
        </form>
        {workers.length ? (
          <div className="table-scroll" style={{ marginTop: 16 }}>
            <table className="data-table">
              <thead>
                <tr>
                  <th>Code</th>
                  <th>Name</th>
                  <th className="num">Observations</th>
                  <th className="num">Violations</th>
                  <th className="num">Repeated</th>
                  <th>Last seen</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {workers.map((worker) => (
                  <tr key={worker._id}>
                    <td className="mono">{worker.code || '—'}</td>
                    <td>{worker.name || '—'}</td>
                    <td className="num">{worker.safetyHistory?.observations || 0}</td>
                    <td className="num">{worker.safetyHistory?.violations || 0}</td>
                    <td className="num">{worker.safetyHistory?.repeatViolations || 0}</td>
                    <td className="nowrap">
                      {worker.safetyHistory?.lastObservationAt
                        ? new Date(worker.safetyHistory.lastObservationAt).toLocaleString()
                        : '—'}
                    </td>
                    <td>
                      {worker.safetyHistory?.attention ? (
                        <span className="badge risk-critical">Needs attention</span>
                      ) : (
                        <StatusBadge status={worker.status} />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted" style={{ marginTop: 16 }}>
            No worker records for this site.
          </p>
        )}
        {attention.length ? (
          <p className="panel-note">
            {attention.length} worker(s) require additional safety attention (repeat violations or
            3+ non-compliant observations).
          </p>
        ) : null}
      </section>

      <section className="panel">
        <div className="panel-heading">
          <h3 className="panel-title">Recent worker assessments</h3>
          <span className="panel-count">{assessments.length}</span>
        </div>
        <p className="panel-note">
          The model cannot identify people across images. Label an observation with a worker to build
          their history, detect repeats and enable per-worker analytics.
        </p>
        {assessments.length ? (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Worker</th>
                  <th>Status</th>
                  <th>Missing PPE</th>
                  <th>Unverified</th>
                  <th>Severity</th>
                  <th className="num">Repeat</th>
                  <th>Assign</th>
                </tr>
              </thead>
              <tbody>
                {assessments.map((assessment) => (
                  <tr key={assessment._id}>
                    <td>
                      {workerLabel(assessment)}
                      {assessment.workerId ? null : (
                        <span className="muted"> (unassigned)</span>
                      )}
                    </td>
                    <td>
                      {assessment.violations?.length
                        ? 'Non-compliant'
                        : assessment.compliant
                          ? assessment.unknownItems?.length
                            ? 'Compliant (partial)'
                            : 'Compliant'
                          : 'Unverified'}
                    </td>
                    <td>{assessment.missingItems?.join(', ') || 'None'}</td>
                    <td>{assessment.unknownItems?.join(', ') || 'None'}</td>
                    <td>
                      <RiskBadge level={assessment.severity} />
                    </td>
                    <td className="num">{assessment.repeatCount || 1}</td>
                    <td>
                      <div className="inline-form">
                        <select
                          className="select"
                          aria-label={`Assign worker to observation ${Number(assessment.observationIndex) + 1}`}
                          value={drafts[assessment._id] ?? ''}
                          onChange={(event) =>
                            setDrafts((prev) => ({
                              ...prev,
                              [assessment._id]: event.target.value,
                            }))
                          }
                          disabled={!workers.length}
                        >
                          <option value="">
                            {workers.length ? 'Choose worker…' : 'No workers'}
                          </option>
                          {workers.map((worker) => (
                            <option key={worker._id} value={worker._id}>
                              {worker.code || worker.name || worker._id}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="btn btn-ghost btn-small"
                          disabled={!drafts[assessment._id] || busy === assessment._id}
                          onClick={() => assignWorker(assessment)}
                        >
                          {assessment.workerId ? 'Reassign' : 'Assign'}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">No safety assessments recorded.</p>
        )}
      </section>

      <section className="panel">
        <div className="panel-heading">
          <h3 className="panel-title">Safety alerts</h3>
          <select
            className="select"
            value={alertSeverity}
            onChange={changeSeverity}
            aria-label="Filter alerts by severity"
          >
            <option value="">All severities</option>
            {SEVERITIES.map((severity) => (
              <option key={severity} value={severity}>
                {severity}
              </option>
            ))}
          </select>
        </div>
        {alerts.length ? (
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Alert</th>
                  <th>Severity</th>
                  <th>Status</th>
                  <th className="num">Seen</th>
                  <th>Last seen</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {alerts.map((alert) => (
                  <tr key={alert._id}>
                    <td>
                      {alert.title}
                      {alert.workerCode ? (
                        <span className="muted"> · {alert.workerCode}</span>
                      ) : null}
                    </td>
                    <td>
                      <RiskBadge level={alert.severity} />
                    </td>
                    <td>
                      <StatusBadge status={alert.status} />
                    </td>
                    <td className="num">{alert.occurrences || 1}</td>
                    <td className="nowrap">
                      {alert.lastSeenAt ? new Date(alert.lastSeenAt).toLocaleString() : '—'}
                    </td>
                    <td>
                      <div className="inline-form">
                        {alert.status === 'Open' ? (
                          <button
                            type="button"
                            className="btn btn-ghost btn-small"
                            disabled={busy === alert._id}
                            onClick={() => updateAlert(alert, 'Acknowledged')}
                          >
                            Acknowledge
                          </button>
                        ) : null}
                        {alert.status !== 'Resolved' ? (
                          <button
                            type="button"
                            className="btn btn-ghost btn-small"
                            disabled={busy === alert._id}
                            onClick={() => updateAlert(alert, 'Resolved')}
                          >
                            Resolve
                          </button>
                        ) : (
                          <span className="muted">Resolved</span>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">No safety alerts recorded.</p>
        )}
      </section>
    </div>
  );
}
