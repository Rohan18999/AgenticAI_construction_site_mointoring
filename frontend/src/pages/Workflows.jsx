import { useCallback, useEffect, useState } from 'react';
import {
  createMitigationTask,
  errorMessage,
  getMitigationSummary,
  getMitigationTasks,
  getSites,
  syncMitigationTasks,
  updateMitigationTask,
} from '../services/api.js';
import { ErrorBlock, LoadingBlock, PageHeader } from '../components/Feedback.jsx';
import Icon from '../components/Icon.jsx';

const PRIORITIES = ['P1', 'P2', 'P3'];
const STATUSES = ['Open', 'In Progress', 'Blocked', 'Closed', 'Cancelled'];

function dueLabel(task) {
  if (!task.dueAt) return 'No due date';
  const due = new Date(task.dueAt);
  const days = Math.round((due.getTime() - Date.now()) / 86_400_000);
  const formatted = due.toLocaleDateString();
  if (['Closed', 'Cancelled'].includes(task.status)) return `Due ${formatted}`;
  if (days < 0) return `Overdue by ${Math.abs(days)} day(s)`;
  if (days === 0) return 'Due today';
  return `Due in ${days} day(s) · ${formatted}`;
}

export default function Workflows() {
  const [sites, setSites] = useState([]);
  const [siteId, setSiteId] = useState('');
  const [tasks, setTasks] = useState([]);
  const [summary, setSummary] = useState(null);
  const [statusFilter, setStatusFilter] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState({
    title: '',
    action: '',
    priority: 'P2',
    owner: '',
    dueAt: '',
  });

  useEffect(() => {
    getSites()
      .then((data) => {
        setSites(data);
        if (data.length) setSiteId((current) => current || data[0]._id);
      })
      .catch((err) => setError(errorMessage(err)));
  }, []);

  const load = useCallback(async () => {
    if (!siteId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const [taskData, summaryData] = await Promise.all([
        getMitigationTasks(siteId, statusFilter ? { status: statusFilter } : {}),
        getMitigationSummary(siteId),
      ]);
      setTasks(taskData.items || []);
      setSummary(summaryData);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, [siteId, statusFilter]);

  useEffect(() => {
    load();
  }, [load]);

  const guarded = async (action) => {
    setBusy(true);
    setNotice('');
    setError('');
    try {
      await action();
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const changeStatus = (task, status) => {
    let closureNote = task.closureNote || '';
    if (status === 'Closed') {
      closureNote = window.prompt('Closure note (required to close a task):', closureNote) || '';
      if (!closureNote.trim()) return;
    }
    guarded(async () => {
      await updateMitigationTask(task._id, { status, closureNote, updatedBy: 'Supervisor' });
      setNotice(`Task moved to ${status}.`);
    });
  };

  const submitTask = (event) => {
    event.preventDefault();
    if (!draft.title.trim()) return;
    guarded(async () => {
      await createMitigationTask({
        siteId,
        title: draft.title,
        action: draft.action,
        priority: draft.priority,
        owner: draft.owner,
        dueAt: draft.dueAt || undefined,
      });
      setDraft({ title: '', action: '', priority: 'P2', owner: '', dueAt: '' });
      setNotice('Mitigation task created.');
    });
  };

  const sync = () =>
    guarded(async () => {
      const result = await syncMitigationTasks(siteId);
      setNotice(
        `Synced with the latest intelligence run: ${result.created} created, ${result.updated} refreshed.`,
      );
    });

  if (loading && !tasks.length) return <LoadingBlock label="Loading mitigation register…" />;

  return (
    <div>
      <PageHeader
        eyebrow="Module 8 · Risk mitigation workflow"
        title="Mitigation register"
        description="Every recommendation from the Intelligence Engine becomes a tracked task with an owner, a due date and a closure record."
        actions={
          <button type="button" className="btn" onClick={sync} disabled={!siteId || busy}>
            <Icon name="bolt" size={16} /> Sync recommendations
          </button>
        }
      />

      <section className="toolbar panel">
        <label className="field">
          <span>Site</span>
          <select
            className="select"
            value={siteId}
            onChange={(event) => setSiteId(event.target.value)}
          >
            <option value="">Choose a site…</option>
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
            <option value="">All statuses</option>
            {STATUSES.map((status) => (
              <option key={status} value={status}>
                {status}
              </option>
            ))}
          </select>
        </label>
      </section>

      {summary ? (
        <section className="stat-grid compact">
          <div className="stat-card">
            <strong>{summary.open + summary.inProgress + summary.blocked}</strong>
            <span>Active tasks</span>
          </div>
          <div className="stat-card">
            <strong>{summary.byPriority.P1}</strong>
            <span>P1 priorities</span>
          </div>
          <div className="stat-card tone-warning">
            <strong>{summary.overdue}</strong>
            <span>Overdue</span>
          </div>
          <div className="stat-card">
            <strong>{summary.dueSoon}</strong>
            <span>Due within 3 days</span>
          </div>
          <div className="stat-card">
            <strong>{summary.closureRate}%</strong>
            <span>Closure rate</span>
          </div>
          <div className="stat-card">
            <strong>{summary.meanClosureDays ?? '–'}</strong>
            <span>Mean days to close</span>
          </div>
        </section>
      ) : null}

      {notice ? <p className="notice success">{notice}</p> : null}
      {error ? <ErrorBlock message={error} onRetry={load} /> : null}

      <div className="panel">
        <div className="panel-heading">
          <h3 className="panel-title">Tasks</h3>
          <span className="panel-count">{tasks.length}</span>
        </div>
        {!siteId ? (
          <p className="muted">Choose a site to view its mitigation tasks.</p>
        ) : tasks.length ? (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Priority</th>
                  <th>Task</th>
                  <th>Owner</th>
                  <th>Due</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {tasks.map((task) => (
                  <tr key={task._id}>
                    <td>
                      <span className={`priority-chip priority-${task.priority.toLowerCase()}`}>
                        {task.priority}
                      </span>
                    </td>
                    <td>
                      <strong>{task.title}</strong>
                      <p className="muted small">{task.action}</p>
                      <span className="muted small">Source: {task.source || 'Intelligence Engine'}</span>
                    </td>
                    <td>{task.owner || 'Unassigned'}</td>
                    <td className={task.overdueAt && !['Closed', 'Cancelled'].includes(task.status) ? 'text-critical' : ''}>
                      {dueLabel(task)}
                    </td>
                    <td>{task.status}</td>
                    <td>
                      <select
                        className="select compact"
                        value={task.status}
                        disabled={busy}
                        onChange={(event) => changeStatus(task, event.target.value)}
                        aria-label={`Update status for ${task.title}`}
                      >
                        {STATUSES.map((status) => (
                          <option key={status} value={status}>
                            {status}
                          </option>
                        ))}
                      </select>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="muted">
            No mitigation task exists yet. Run the project workflow or press “Sync recommendations”.
          </p>
        )}
      </div>

      <form className="panel form-panel" onSubmit={submitTask}>
        <div className="panel-heading">
          <h3 className="panel-title">Add a manual corrective action</h3>
        </div>
        <div className="form-grid">
          <label className="field span-2">
            <span>Title</span>
            <input
              className="input"
              value={draft.title}
              onChange={(event) => setDraft({ ...draft, title: event.target.value })}
              placeholder="e.g. Re-brief the excavation crew on exclusion zones"
              required
            />
          </label>
          <label className="field span-2">
            <span>Action detail</span>
            <textarea
              className="input"
              rows={2}
              value={draft.action}
              onChange={(event) => setDraft({ ...draft, action: event.target.value })}
            />
          </label>
          <label className="field">
            <span>Priority</span>
            <select
              className="select"
              value={draft.priority}
              onChange={(event) => setDraft({ ...draft, priority: event.target.value })}
            >
              {PRIORITIES.map((priority) => (
                <option key={priority} value={priority}>
                  {priority}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Owner</span>
            <input
              className="input"
              value={draft.owner}
              onChange={(event) => setDraft({ ...draft, owner: event.target.value })}
              placeholder="Name or role"
            />
          </label>
          <label className="field">
            <span>Due date</span>
            <input
              className="input"
              type="date"
              value={draft.dueAt}
              onChange={(event) => setDraft({ ...draft, dueAt: event.target.value })}
            />
          </label>
        </div>
        <button type="submit" className="btn btn-primary" disabled={!siteId || busy}>
          Create task
        </button>
      </form>
    </div>
  );
}
