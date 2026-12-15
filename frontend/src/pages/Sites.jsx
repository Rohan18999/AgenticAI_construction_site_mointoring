import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { createSite, deleteSite, getSites, updateSite, errorMessage } from '../services/api.js';
import { ErrorBlock, EmptyBlock, LoadingBlock, PageHeader } from '../components/Feedback.jsx';
import Icon from '../components/Icon.jsx';

const EMPTY_FORM = {
  name: '',
  location: '',
  description: '',
  status: 'Active',
  startDate: '',
  zones: '',
  contactName: '',
  contactRole: 'Supervisor',
  contactEmail: '',
  contactPhone: '',
  contactChannels: ['email'],
  contactMinSeverity: 'High',
};

const CHANNEL_OPTIONS = ['email', 'sms'];
const CONTACT_ROLES = ['Manager', 'Supervisor', 'Safety Officer', 'Insurer', 'Other'];

export default function Sites() {
  const [sites, setSites] = useState([]);
  const [form, setForm] = useState(EMPTY_FORM);
  const [editingId, setEditingId] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const formRef = useRef(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setSites(await getSites());
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function change(event) {
    setForm((prev) => ({ ...prev, [event.target.name]: event.target.value }));
  }

  async function submit(event) {
    event.preventDefault();
    if (!form.name.trim()) {
      setError('Site name is required.');
      return;
    }
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const payload = {
        name: form.name,
        location: form.location,
        description: form.description,
        status: form.status,
        startDate: form.startDate || null,
        zones: form.zones
          .split(',')
          .map((zone) => zone.trim())
          .filter(Boolean)
          .map((name) => ({ name })),
        notificationContacts:
          form.contactName.trim() || form.contactEmail.trim() || form.contactPhone.trim()
            ? [
                {
                  name: form.contactName,
                  role: form.contactRole,
                  email: form.contactEmail,
                  phone: form.contactPhone,
                  channels: form.contactChannels,
                  minSeverity: form.contactMinSeverity,
                },
              ]
            : [],
      };
      if (editingId) {
        await updateSite(editingId, payload);
        setNotice(`Updated ${form.name}.`);
      } else {
        await createSite(payload);
        setNotice(`Created ${form.name}.`);
      }
      setForm(EMPTY_FORM);
      setEditingId(null);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  function startEdit(site) {
    const contact = (site.notificationContacts || [])[0] || {};
    setEditingId(site._id);
    setForm({
      name: site.name || '',
      location: site.location || '',
      description: site.description || '',
      status: site.status || 'Active',
      startDate: site.startDate ? String(site.startDate).slice(0, 10) : '',
      zones: (site.zones || []).map((zone) => zone.name).join(', '),
      contactName: contact.name || '',
      contactRole: contact.role || 'Supervisor',
      contactEmail: contact.email || '',
      contactPhone: contact.phone || '',
      contactChannels: contact.channels?.length ? contact.channels : ['email'],
      contactMinSeverity: contact.minSeverity || 'High',
    });
    formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function toggleChannel(channel) {
    setForm((prev) => ({
      ...prev,
      contactChannels: prev.contactChannels.includes(channel)
        ? prev.contactChannels.filter((item) => item !== channel)
        : [...prev.contactChannels, channel],
    }));
  }

  function resetForm() {
    setEditingId(null);
    setForm(EMPTY_FORM);
  }

  async function remove(site) {
    const confirmed = window.confirm(
      `Delete "${site.name}"? Its media, hazards and stored files will be removed.`,
    );
    if (!confirmed) return;
    try {
      await deleteSite(site._id);
      setNotice(`Deleted ${site.name}.`);
      await load();
    } catch (err) {
      setError(errorMessage(err));
    }
  }

  return (
    <div>
      <PageHeader
        eyebrow="Portfolio"
        title="Construction sites"
        description="Every analysis is attached to a site. Sites also carry the PPE policy the Safety Agent evaluates against."
        actions={
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              resetForm();
              formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }}
          >
            <Icon name="plus" size={16} /> New site
          </button>
        }
      />

      <section className="panel form-panel" ref={formRef}>
        <div className="panel-heading">
          <h3 className="panel-title">{editingId ? 'Edit site' : 'Add a construction site'}</h3>
          {editingId ? (
            <button type="button" className="text-link" onClick={resetForm}>
              Cancel editing
            </button>
          ) : null}
        </div>
        <form className="site-form" onSubmit={submit}>
          <div className="site-form-row">
            <label>
              <span>Site name *</span>
              <input
                name="name"
                value={form.name}
                onChange={change}
                placeholder="e.g. Riverside Tower — Phase 2"
                maxLength={120}
                required
              />
            </label>
            <label>
              <span>Location</span>
              <input
                name="location"
                value={form.location}
                onChange={change}
                placeholder="City, zone or plot reference"
                maxLength={240}
              />
            </label>
            <label>
              <span>Status</span>
              <select name="status" value={form.status} onChange={change}>
                <option>Active</option>
                <option>Inactive</option>
                <option>Archived</option>
              </select>
            </label>
            <label>
              <span>Project start date</span>
              <input name="startDate" type="date" value={form.startDate} onChange={change} />
            </label>
          </div>
          <div className="site-form-row">
            <label className="span-2">
              <span>Zones (comma separated)</span>
              <input
                name="zones"
                value={form.zones}
                onChange={change}
                placeholder="e.g. Excavation north, Tower crane, Material yard"
                maxLength={600}
              />
            </label>
          </div>
          <div className="site-form-row contact-row">
            <label>
              <span>Notification contact</span>
              <input
                name="contactName"
                value={form.contactName}
                onChange={change}
                placeholder="Site safety officer"
                maxLength={120}
              />
            </label>
            <label>
              <span>Role</span>
              <select name="contactRole" value={form.contactRole} onChange={change}>
                {CONTACT_ROLES.map((role) => (
                  <option key={role}>{role}</option>
                ))}
              </select>
            </label>
            <label>
              <span>Email</span>
              <input
                name="contactEmail"
                type="email"
                value={form.contactEmail}
                onChange={change}
                placeholder="safety@example.com"
                maxLength={200}
              />
            </label>
            <label>
              <span>Phone</span>
              <input
                name="contactPhone"
                value={form.contactPhone}
                onChange={change}
                placeholder="+1 555 0100"
                maxLength={40}
              />
            </label>
            <label>
              <span>Minimum severity</span>
              <select name="contactMinSeverity" value={form.contactMinSeverity} onChange={change}>
                <option>Low</option>
                <option>Medium</option>
                <option>High</option>
                <option>Critical</option>
              </select>
            </label>
            <div className="field">
              <span>Channels</span>
              <div className="checkbox-row">
                {CHANNEL_OPTIONS.map((channel) => (
                  <label key={channel} className="checkbox">
                    <input
                      type="checkbox"
                      checked={form.contactChannels.includes(channel)}
                      onChange={() => toggleChannel(channel)}
                    />
                    <span>{channel.toUpperCase()}</span>
                  </label>
                ))}
              </div>
            </div>
          </div>
          <div className="site-form-description">
            <label>
              <span>Description</span>
              <textarea
                name="description"
                value={form.description}
                onChange={change}
                placeholder="Scope of work, machinery, access constraints and known risks…"
                maxLength={1000}
                rows={4}
              />
            </label>
            <small className="field-hint">{form.description.length}/1000 characters</small>
          </div>
          <div className="form-actions">
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving…' : editingId ? 'Save Changes' : 'Create Site'}
            </button>
            {editingId ? (
              <button type="button" className="btn btn-ghost" onClick={resetForm}>
                Cancel
              </button>
            ) : null}
          </div>
        </form>
      </section>

      {notice ? <div className="notice">{notice}</div> : null}
      {error ? <ErrorBlock message={error} onRetry={load} /> : null}

      {loading ? (
        <LoadingBlock label="Loading sites…" />
      ) : sites.length === 0 ? (
        <EmptyBlock title="No sites yet">
          Create your first construction site above, then analyse media from Media monitoring.
        </EmptyBlock>
      ) : (
        <section className="site-grid">
          {sites.map((site) => (
            <article className="site-card" key={site._id}>
              <div className="site-card-head">
                <div>
                  <h4>{site.name}</h4>
                  <p className="muted">{site.location || 'Location not specified'}</p>
                </div>
                <span className={`badge status-${site.status.toLowerCase()}`}>
                  <span className="badge-dot" aria-hidden="true" />
                  {site.status}
                </span>
              </div>
              {site.description ? <p className="site-description">{site.description}</p> : null}
              <div className="site-meta-line muted small">
                {site.startDate ? (
                  <span>Started {new Date(site.startDate).toLocaleDateString()}</span>
                ) : (
                  <span>Start date not recorded</span>
                )}
                {site.zones?.length ? <span>{site.zones.length} zone(s)</span> : null}
                {site.notificationContacts?.length ? (
                  <span>{site.notificationContacts.length} notification contact(s)</span>
                ) : (
                  <span>No notification contact</span>
                )}
              </div>
              {site.zones?.length ? (
                <div className="tag-row">
                  {site.zones.map((zone) => (
                    <span key={zone.name} className="tag">
                      {zone.name}
                    </span>
                  ))}
                </div>
              ) : null}
              <div className="site-metrics">
                <div>
                  <strong>{site.imageCount || 0}</strong>
                  <span>media</span>
                </div>
                <div>
                  <strong>{site.videoCount || 0}</strong>
                  <span>videos</span>
                </div>
                <div>
                  <strong>{site.openHazards || 0}</strong>
                  <span>open</span>
                </div>
                <div>
                  <strong>{site.criticalHigh || 0}</strong>
                  <span>critical/high</span>
                </div>
              </div>
              <div className="site-actions">
                <Link to={`/monitoring?siteId=${site._id}`} className="btn btn-small btn-primary">
                  <Icon name="upload" size={14} /> Analyse
                </Link>
                <Link to={`/hazards?siteId=${site._id}`} className="btn btn-small btn-ghost">
                  Hazards
                </Link>
                <button type="button" className="btn btn-small btn-ghost" onClick={() => startEdit(site)}>
                  <Icon name="edit" size={14} /> Edit
                </button>
                <button type="button" className="btn btn-small btn-danger" onClick={() => remove(site)}>
                  <Icon name="trash" size={14} />
                </button>
              </div>
            </article>
          ))}
        </section>
      )}
    </div>
  );
}
