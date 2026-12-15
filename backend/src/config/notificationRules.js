/**
 * Module 8 — Notification & Workflow routing rules.
 *
 * Routing is deterministic: an event category and a severity select the
 * channels, and each site contact declares which channels they accept plus the
 * minimum severity they want to receive. Nothing is inferred about a person.
 */

export const NOTIFICATION_CHANNELS = ['email', 'sms', 'slack', 'teams'];

export const CHANNEL_LABELS = {
  email: 'Email',
  sms: 'SMS',
  slack: 'Slack',
  teams: 'Microsoft Teams',
};

export const NOTIFICATION_SEVERITY_RANK = { Low: 1, Medium: 2, High: 3, Critical: 4 };
export const DEFAULT_CONTACT_SEVERITY = 'High';

export const NOTIFICATION_STATUSES = ['Pending', 'Sent', 'Failed', 'Skipped'];

export const CONTACT_ROLES = ['Manager', 'Supervisor', 'Safety Officer', 'Insurer', 'Other'];

/**
 * Event routing. `escalateAt` controls when the second-level escalation for an
 * unacknowledged alert is dispatched; the first dispatch always uses
 * `defaultChannels`.
 */
export const NOTIFICATION_EVENTS = {
  safety_alert: {
    label: 'Safety alert',
    defaultChannels: ['email'],
    escalateAt: 'High',
    description: 'A PPE violation or repeat offence detected by the Safety Agent.',
  },
  executive_alert: {
    label: 'Project risk alert',
    defaultChannels: ['email', 'slack'],
    escalateAt: 'High',
    description: 'A consolidated project-level condition raised by the Intelligence Engine.',
  },
  incident: {
    label: 'Incident escalation',
    defaultChannels: ['email', 'sms'],
    escalateAt: 'High',
    description: 'A recorded safety incident, routed by severity.',
  },
  escalation: {
    label: 'Escalation',
    defaultChannels: ['email', 'sms', 'teams'],
    escalateAt: 'Medium',
    description: 'A second-level notice for an alert that was not acknowledged in time.',
  },
  mitigation: {
    label: 'Risk mitigation task',
    defaultChannels: ['email'],
    escalateAt: 'Critical',
    description: 'A newly created corrective action with an owner and due date.',
  },
  inspection: {
    label: 'Inspection',
    defaultChannels: ['email'],
    escalateAt: 'High',
    description: 'An overdue or scheduled statutory inspection.',
  },
  test: {
    label: 'Test notification',
    defaultChannels: ['email', 'slack', 'teams'],
    escalateAt: 'Critical',
    description: 'A manual verification of the configured transports.',
  },
};

export const NOTIFICATION_CATEGORIES = Object.keys(NOTIFICATION_EVENTS);

export function severityAtLeast(severity, threshold) {
  return (
    (NOTIFICATION_SEVERITY_RANK[severity] || 0) >=
    (NOTIFICATION_SEVERITY_RANK[threshold] || DEFAULT_CONTACT_SEVERITY)
  );
}

export function eventRule(category) {
  return NOTIFICATION_EVENTS[category] || NOTIFICATION_EVENTS.test;
}

export function defaultChannelsFor(category, severity) {
  const rule = eventRule(category);
  const channels = [...rule.defaultChannels];
  // Critical events always reach every configured channel so a stand-down is
  // never limited to one inbox.
  if (severity === 'Critical') {
    for (const channel of NOTIFICATION_CHANNELS) {
      if (!channels.includes(channel)) channels.push(channel);
    }
  }
  return channels;
}

/** Channels a single contact accepts for a given severity. */
export function channelsForContact(contact, severity) {
  if (!contact) return [];
  const accepted = Array.isArray(contact.channels) && contact.channels.length
    ? contact.channels
    : ['email'];
  const minimum = contact.minSeverity || DEFAULT_CONTACT_SEVERITY;
  if (!severityAtLeast(severity, minimum)) return [];
  return accepted.filter((channel) => NOTIFICATION_CHANNELS.includes(channel));
}

/** Normalise an arbitrary contact payload into the stored shape. */
export function normaliseContact(input = {}) {
  const name = String(input.name ?? '').trim().slice(0, 120);
  const email = String(input.email ?? '').trim().slice(0, 200);
  const phone = String(input.phone ?? '').trim().slice(0, 40);
  if (!name && !email && !phone) return null;
  const roles = CONTACT_ROLES;
  const role = roles.includes(input.role) ? input.role : 'Supervisor';
  const channels = Array.isArray(input.channels)
    ? input.channels.filter((channel) => NOTIFICATION_CHANNELS.includes(channel))
    : [];
  const minSeverity = NOTIFICATION_SEVERITY_RANK[input.minSeverity]
    ? input.minSeverity
    : DEFAULT_CONTACT_SEVERITY;
  return {
    name,
    role,
    email,
    phone,
    channels: channels.length ? channels : ['email'],
    minSeverity,
  };
}

export default {
  NOTIFICATION_CHANNELS,
  CHANNEL_LABELS,
  NOTIFICATION_EVENTS,
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_SEVERITY_RANK,
  DEFAULT_CONTACT_SEVERITY,
  CONTACT_ROLES,
  severityAtLeast,
  eventRule,
  defaultChannelsFor,
  channelsForContact,
  normaliseContact,
};
