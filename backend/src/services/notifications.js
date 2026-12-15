import nodemailer from 'nodemailer';
import mongoose from 'mongoose';
import Site from '../models/Site.js';
import SafetyAlert from '../models/SafetyAlert.js';
import ExecutiveAlert from '../models/ExecutiveAlert.js';
import Notification from '../models/Notification.js';
import config from '../config/index.js';
import logger from '../utils/logger.js';
import {
  NOTIFICATION_CHANNELS,
  CHANNEL_LABELS,
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_SEVERITY_RANK,
  eventRule,
  defaultChannelsFor,
  channelsForContact,
  severityAtLeast,
} from '../config/notificationRules.js';

const links = {
  safety: () => `${config.appBaseUrl}/safety`,
  executive: () => `${config.appBaseUrl}/executive`,
  compliance: () => `${config.appBaseUrl}/compliance`,
  workflows: () => `${config.appBaseUrl}/workflows`,
  reports: () => `${config.appBaseUrl}/reports`,
};

/* --------------------------------------------------------------- transport */

function emailConfigured() {
  const email = config.notifications.email;
  return Boolean(email.host && email.from);
}

function smsConfigured() {
  const sms = config.notifications.sms;
  return Boolean(sms.url && sms.from && (sms.apiKey || (sms.accountSid && sms.authToken)));
}

export function channelStatus() {
  const email = config.notifications.email;
  const sms = config.notifications.sms;
  return {
    enabled: config.notifications.enabled,
    escalationMinutes: config.notifications.escalationMinutes,
    channels: [
      {
        key: 'email',
        label: CHANNEL_LABELS.email,
        configured: emailConfigured(),
        detail: emailConfigured()
          ? `SMTP ${email.host}:${email.port} as ${email.from}`
          : 'Set SMTP_HOST and NOTIFY_EMAIL_FROM to enable email.',
      },
      {
        key: 'sms',
        label: CHANNEL_LABELS.sms,
        configured: smsConfigured(),
        detail: smsConfigured()
          ? `Provider ${new URL(sms.url).host} from ${sms.from}`
          : 'Set a Twilio-compatible SMS provider URL, credentials and SMS_FROM to enable SMS.',
      },
      {
        key: 'slack',
        label: CHANNEL_LABELS.slack,
        configured: Boolean(config.notifications.slack.webhookUrl),
        detail: config.notifications.slack.webhookUrl
          ? 'Slack incoming webhook configured.'
          : 'Set SLACK_WEBHOOK_URL to enable Slack.',
      },
      {
        key: 'teams',
        label: CHANNEL_LABELS.teams,
        configured: Boolean(config.notifications.teams.webhookUrl),
        detail: config.notifications.teams.webhookUrl
          ? 'Microsoft Teams webhook configured.'
          : 'Set TEAMS_WEBHOOK_URL to enable Teams.',
      },
    ],
  };
}

/**
 * Transport adapters. Each returns the provider message id (or an empty
 * string) and throws on failure. They are replaceable so tests never touch the
 * network.
 */
export const transportAdapters = {
  async email({ to, subject, text }) {
    const email = config.notifications.email;
    if (!emailConfigured()) throw new Error('Email transport is not configured');
    const transporter = nodemailer.createTransport({
      host: email.host,
      port: email.port,
      secure: email.secure,
      auth: email.user ? { user: email.user, pass: email.pass } : undefined,
    });
    const info = await transporter.sendMail({
      from: email.from,
      to,
      subject,
      text,
      replyTo: email.replyTo || undefined,
    });
    return info?.messageId || '';
  },

  async sms({ to, text }) {
    const sms = config.notifications.sms;
    if (!smsConfigured()) throw new Error('SMS transport is not configured');
    const body = new URLSearchParams({ To: to, From: sms.from, Body: text });
    const headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
    if (sms.apiKey) headers.Authorization = `Bearer ${sms.apiKey}`;
    else {
      headers.Authorization = `Basic ${Buffer.from(`${sms.accountSid}:${sms.authToken}`).toString('base64')}`;
    }
    const response = await fetch(sms.url, {
      method: 'POST',
      headers,
      body,
      signal: AbortSignal.timeout(config.notifications.timeoutMs),
    });
    if (!response.ok) {
      throw new Error(`SMS provider returned ${response.status}`);
    }
    const payload = await response.json().catch(() => ({}));
    return payload?.sid || payload?.id || '';
  },

  async slack({ text }) {
    const url = config.notifications.slack.webhookUrl;
    if (!url) throw new Error('Slack transport is not configured');
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(config.notifications.timeoutMs),
    });
    if (!response.ok) throw new Error(`Slack webhook returned ${response.status}`);
    return '';
  },

  async teams({ text }) {
    const url = config.notifications.teams.webhookUrl;
    if (!url) throw new Error('Teams transport is not configured');
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
      signal: AbortSignal.timeout(config.notifications.timeoutMs),
    });
    if (!response.ok) throw new Error(`Teams webhook returned ${response.status}`);
    return '';
  },
};

/** Replace one adapter (tests only). */
export function setTransportAdapter(channel, adapter) {
  if (!NOTIFICATION_CHANNELS.includes(channel)) {
    throw new Error(`Unknown notification channel: ${channel}`);
  }
  transportAdapters[channel] = adapter;
}

/* --------------------------------------------------------------- recipients */

function configuredFallbacks(channel) {
  if (channel === 'email') {
    return config.notifications.email.to.map((address) => ({
      recipient: address,
      recipientName: 'Workspace recipient',
    }));
  }
  if (channel === 'sms') {
    return config.notifications.sms.to.map((phone) => ({
      recipient: phone,
      recipientName: 'Workspace recipient',
    }));
  }
  return [];
}

/**
 * Build the (channel, recipient) matrix for one dispatch.
 *
 * Site contacts declare their own channels and minimum severity. Workspace
 * fallbacks from the environment are used when a site has no contact for that
 * channel. Slack and Teams are workspace-level webhooks with one target.
 */
export function resolveTargets({ channels, contacts = [], severity }) {
  const targets = [];
  for (const channel of channels) {
    if (channel === 'slack' || channel === 'teams') {
      targets.push({ channel, recipient: 'Workspace webhook', recipientName: CHANNEL_LABELS[channel] });
      continue;
    }
    let added = 0;
    for (const contact of contacts) {
      const accepted = channelsForContact(contact, severity);
      if (!accepted.includes(channel)) continue;
      const address = channel === 'email' ? contact.email : contact.phone;
      if (!address) continue;
      targets.push({ channel, recipient: address, recipientName: contact.name || address });
      added += 1;
    }
    if (!added) {
      for (const fallback of configuredFallbacks(channel)) {
        targets.push({ channel, ...fallback });
      }
    }
  }
  return targets;
}

/* ------------------------------------------------------------------ compose */

function severityIcon(severity) {
  if (severity === 'Critical') return 'CRITICAL';
  if (severity === 'High') return 'HIGH';
  if (severity === 'Medium') return 'MEDIUM';
  return 'LOW';
}

export function composeMessage({ category, severity, subject, message, site, link, escalationLevel = 0 }) {
  const parts = [`[${severityIcon(severity)}] ${subject}`];
  if (site?.name) parts.push(`Site: ${site.name}${site.location ? ` (${site.location})` : ''}`);
  parts.push(`Category: ${eventRule(category).label}`);
  if (escalationLevel > 0) {
    parts.push(`Escalation: level ${escalationLevel} — no acknowledgement was recorded in time.`);
  }
  parts.push('', String(message || '').trim());
  if (link) parts.push('', `Open the platform: ${link}`);
  parts.push('', 'Sent by the Construction Risk Intelligence Platform. Do not reply to this address.');
  return parts.filter((line) => line !== undefined).join('\n');
}

/* ---------------------------------------------------------------- dispatch */

async function sendOne(record, text) {
  const adapter = transportAdapters[record.channel];
  try {
    const providerMessageId = await adapter({
      to: record.recipient,
      subject: record.subject,
      text,
      channel: record.channel,
      category: record.category,
      severity: record.severity,
    });
    record.status = 'Sent';
    record.sentAt = new Date();
    record.providerMessageId = String(providerMessageId || '').slice(0, 200);
    record.detail = '';
    await record.save();
    return record;
  } catch (error) {
    record.status = 'Failed';
    record.detail = String(error.message || error).slice(0, 2000);
    await record.save();
    logger.warn('Notification failed', {
      channel: record.channel,
      category: record.category,
      siteId: record.siteId ? String(record.siteId) : null,
      error: record.detail,
    });
    return record;
  }
}

export function transportConfigured(channel) {
  if (channel === 'email') return emailConfigured();
  if (channel === 'sms') return smsConfigured();
  if (channel === 'slack') return Boolean(config.notifications.slack.webhookUrl);
  if (channel === 'teams') return Boolean(config.notifications.teams.webhookUrl);
  return false;
}

/**
 * Dispatch one event to every eligible channel and recipient.
 *
 * Always returns a summary; a transport failure never throws into the caller's
 * business transaction. Every attempt is persisted, including `Skipped`.
 */
export async function dispatchNotification(event = {}) {
  const {
    category,
    severity = 'Medium',
    subject,
    message,
    sourceType = '',
    sourceId = '',
    dedupeKey = '',
    escalationLevel = 0,
    link = '',
    channels,
    contacts,
  } = event;

  if (!config.notifications.enabled) {
    return { disabled: true, sent: 0, failed: 0, skipped: 0, total: 0, notifications: [] };
  }
  if (!NOTIFICATION_CATEGORIES.includes(category)) {
    throw new Error(`Unknown notification category: ${category}`);
  }
  if (!subject || !message) {
    throw new Error('A notification needs a subject and a message');
  }

  let siteId = event.siteId || null;
  let site = event.site || null;
  if (!site && siteId) site = await Site.findById(siteId);

  const siteContacts = contacts ?? site?.notificationContacts ?? [];
  const eligibleChannels = channels || defaultChannelsFor(category, severity);
  const targets = resolveTargets({
    channels: eligibleChannels,
    contacts: siteContacts,
    severity,
  });

  const text = composeMessage({
    category,
    severity,
    subject,
    message,
    site,
    link,
    escalationLevel,
  });

  const records = [];
  for (const target of targets) {
    const key = dedupeKey
      ? `${dedupeKey}:${target.channel}:${target.recipient}:${escalationLevel}`
      : null;

    const base = {
      siteId: site?._id || siteId || null,
      channel: target.channel,
      category,
      severity,
      recipient: target.recipient,
      recipientName: target.recipientName || '',
      subject: String(subject).slice(0, 400),
      message: String(message).slice(0, 4000),
      escalationLevel,
      sourceType,
      sourceId: String(sourceId || '').slice(0, 120),
      link,
      dedupeKey: key,
    };

    if (!transportConfigured(target.channel)) {
      records.push(
        await upsertSkipped(base, `${CHANNEL_LABELS[target.channel]} transport is not configured.`),
      );
      continue;
    }

    let record;
    try {
      record = await Notification.create({ ...base, status: 'Pending' });
    } catch (error) {
      if (error?.code === 11000) continue; // already dispatched
      throw error;
    }
    records.push(await sendOne(record, text));
  }

  return {
    sent: records.filter((item) => item.status === 'Sent').length,
    failed: records.filter((item) => item.status === 'Failed').length,
    skipped: records.filter((item) => item.status === 'Skipped').length,
    total: records.length,
    notifications: records,
  };
}

async function upsertSkipped(base, detail) {
  if (base.dedupeKey) {
    const existing = await Notification.findOne({ dedupeKey: base.dedupeKey });
    if (existing) return existing;
  }
  try {
    return await Notification.create({ ...base, status: 'Skipped', detail });
  } catch (error) {
    if (error?.code === 11000) {
      return Notification.findOne({ dedupeKey: base.dedupeKey });
    }
    throw error;
  }
}

/* ------------------------------------------------------------ event helpers */

function alertSeverityOf(value) {
  return NOTIFICATION_SEVERITY_RANK[value] ? value : 'Medium';
}

/** Notify the site about new or escalated PPE safety alerts. */
export async function notifySafetyAlerts(site, alerts = [], options = {}) {
  const results = [];
  for (const alert of alerts) {
    if (!severityAtLeast(alert.severity, eventRule('safety_alert').escalateAt)) continue;
    results.push(
      await dispatchNotification({
        site,
        category: 'safety_alert',
        severity: alertSeverityOf(alert.severity),
        subject: alert.title,
        message: `${alert.message}${alert.workerCode ? `\nWorker: ${alert.workerCode}.` : ''}${
          alert.zone ? `\nZone: ${alert.zone}.` : ''
        }${alert.recommendation ? `\nRecommended action: ${alert.recommendation}` : ''}`,
        sourceType: 'safety_alert',
        sourceId: String(alert._id),
        dedupeKey: `safety:${alert.dedupeKey || alert._id}`,
        link: links.safety(),
        escalationLevel: options.escalationLevel || 0,
      }),
    );
  }
  return results;
}

/** Notify the site about executive alerts that were just created. */
export async function notifyExecutiveAlerts(site, alerts = []) {
  const results = [];
  for (const alert of alerts) {
    if (!severityAtLeast(alert.severity, 'High')) continue;
    results.push(
      await dispatchNotification({
        site,
        category: 'executive_alert',
        severity: alertSeverityOf(alert.severity),
        subject: alert.title,
        message: `${alert.message}${alert.recommendation ? `\nRecommended action: ${alert.recommendation}` : ''}`,
        sourceType: 'executive_alert',
        sourceId: String(alert._id),
        dedupeKey: `exec:${alert.dedupeKey || alert._id}`,
        link: links.executive(),
      }),
    );
  }
  return results;
}

/** Route a recorded incident by severity (incident escalation). */
export async function notifyIncident(site, incident) {
  return dispatchNotification({
    site,
    category: 'incident',
    severity: alertSeverityOf(incident.severity),
    subject: `Incident recorded: ${incident.incidentType}`,
    message: `${incident.description || 'No description was recorded.'}\nZone: ${
      incident.zone || 'Site-wide'
    }. Reported by: ${incident.reportedBy || 'not recorded'}.`,
    sourceType: 'incident',
    sourceId: String(incident._id),
    dedupeKey: `incident:${incident._id}`,
    link: links.compliance(),
  });
}

/** Notify the task owner when a mitigation task is opened. */
export async function notifyMitigationTask(site, task) {
  const severity = task.priority === 'P1' ? 'High' : task.priority === 'P2' ? 'Medium' : 'Low';
  return dispatchNotification({
    site,
    category: 'mitigation',
    severity,
    subject: `Mitigation task: ${task.title}`,
    message: `${task.action || ''}\nOwner: ${task.owner || 'unassigned'}. Due: ${
      task.dueAt ? new Date(task.dueAt).toISOString().slice(0, 10) : 'not set'
    }.`,
    sourceType: 'mitigation',
    sourceId: String(task._id),
    dedupeKey: `mitigation:${task.siteId}:${task.key}`,
    link: links.workflows(),
  });
}

export async function notifyInspectionOverdue(site, inspection) {
  return dispatchNotification({
    site,
    category: 'inspection',
    severity: 'High',
    subject: `Inspection overdue: ${inspection.title}`,
    message: `The ${inspection.type.toLowerCase()} inspection scheduled for ${new Date(
      inspection.scheduledFor,
    )
      .toISOString()
      .slice(0, 10)} has not been completed. Inspector: ${inspection.inspector || 'unassigned'}.`,
    sourceType: 'inspection',
    sourceId: String(inspection._id),
    dedupeKey: `inspection-overdue:${inspection._id}`,
    link: links.compliance(),
  });
}

/* -------------------------------------------------------------- escalation */

/**
 * Escalate alerts that are still open and were not acknowledged within the
 * configured window. Returns how many alerts were escalated.
 *
 * Escalation is a notification workflow, not a severity change: the original
 * evidence keeps its original severity.
 */
export async function escalateUnacknowledged(options = {}) {
  if (!config.notifications.enabled) return { escalated: 0 };
  const minutes = Number.isFinite(options.minutes)
    ? options.minutes
    : config.notifications.escalationMinutes;
  if (!minutes || minutes <= 0) return { escalated: 0 };

  const now = options.now ? new Date(options.now) : new Date();
  const cutoff = new Date(now.getTime() - minutes * 60_000);
  let escalated = 0;

  const safetyAlerts = await SafetyAlert.find({
    status: 'Open',
    escalatedAt: null,
    severity: { $in: ['High', 'Critical'] },
    createdAt: { $lte: cutoff },
  }).limit(50);

  for (const alert of safetyAlerts) {
    const site = await Site.findById(alert.siteId);
    if (!site) continue;
    const result = await dispatchNotification({
      site,
      category: 'escalation',
      severity: alert.severity,
      subject: `ESCALATION: ${alert.title}`,
      message: `${alert.message}\nZone: ${alert.zone || 'Site-wide'}. The alert has been open for more than ${minutes} minute(s) without acknowledgement.`,
      sourceType: 'safety_alert',
      sourceId: String(alert._id),
      dedupeKey: `escalation:safety:${alert.dedupeKey || alert._id}`,
      escalationLevel: (alert.escalationLevel || 0) + 1,
      link: links.safety(),
    });
    if (result.total > 0) {
      alert.escalatedAt = now;
      alert.escalationLevel = (alert.escalationLevel || 0) + 1;
      await alert.save();
      escalated += 1;
    }
  }

  const executiveAlerts = await ExecutiveAlert.find({
    status: 'Open',
    escalatedAt: null,
    severity: { $in: ['High', 'Critical'] },
    createdAt: { $lte: cutoff },
  }).limit(50);

  for (const alert of executiveAlerts) {
    const site = await Site.findById(alert.siteId);
    if (!site) continue;
    const result = await dispatchNotification({
      site,
      category: 'escalation',
      severity: alert.severity,
      subject: `ESCALATION: ${alert.title}`,
      message: `${alert.message}\nThe project alert has been open for more than ${minutes} minute(s) without acknowledgement.`,
      sourceType: 'executive_alert',
      sourceId: String(alert._id),
      dedupeKey: `escalation:exec:${alert.dedupeKey || alert._id}`,
      escalationLevel: (alert.escalationLevel || 0) + 1,
      link: links.executive(),
    });
    if (result.total > 0) {
      alert.escalatedAt = now;
      alert.escalationLevel = (alert.escalationLevel || 0) + 1;
      await alert.save();
      escalated += 1;
    }
  }

  return { escalated };
}

/* ------------------------------------------------------------------ queries */

export async function listNotifications(filters = {}) {
  const query = {};
  if (filters.siteId) query.siteId = filters.siteId;
  if (filters.channel) query.channel = filters.channel;
  if (filters.category) query.category = filters.category;
  if (filters.status) query.status = filters.status;
  if (filters.sourceType) query.sourceType = filters.sourceType;
  if (filters.sourceId) query.sourceId = filters.sourceId;

  const page = Math.max(1, Number.parseInt(filters.page, 10) || 1);
  const limit = Math.min(200, Math.max(1, Number.parseInt(filters.limit, 10) || 25));

  const [items, total] = await Promise.all([
    Notification.find(query)
      .sort({ createdAt: -1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Notification.countDocuments(query),
  ]);
  return { items, total, page, limit, pages: Math.ceil(total / limit) || 1 };
}

export async function notificationSummary(siteId = null) {
  const match = siteId
    ? { siteId: new mongoose.Types.ObjectId(String(siteId)) }
    : {};
  const rows = await Notification.aggregate([
    { $match: match },
    { $group: { _id: { status: '$status', channel: '$channel' }, count: { $sum: 1 } } },
  ]);
  const summary = {
    total: 0,
    sent: 0,
    failed: 0,
    skipped: 0,
    pending: 0,
    byChannel: { email: 0, sms: 0, slack: 0, teams: 0 },
    lastSentAt: null,
  };
  rows.forEach((row) => {
    summary.total += row.count;
    if (row._id.status === 'Sent') summary.sent += row.count;
    if (row._id.status === 'Failed') summary.failed += row.count;
    if (row._id.status === 'Skipped') summary.skipped += row.count;
    if (row._id.status === 'Pending') summary.pending += row.count;
    summary.byChannel[row._id.channel] += row.count;
  });
  const last = await Notification.findOne({
    ...(siteId ? { siteId } : {}),
    status: 'Sent',
  })
    .sort({ sentAt: -1 })
    .select('sentAt')
    .lean();
  summary.lastSentAt = last?.sentAt || null;
  return summary;
}

export default {
  channelStatus,
  resolveTargets,
  composeMessage,
  dispatchNotification,
  notifySafetyAlerts,
  notifyExecutiveAlerts,
  notifyIncident,
  notifyMitigationTask,
  notifyInspectionOverdue,
  escalateUnacknowledged,
  listNotifications,
  notificationSummary,
  transportConfigured,
  transportAdapters,
  setTransportAdapter,
};
