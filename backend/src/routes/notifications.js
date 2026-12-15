import express from 'express';
import mongoose from 'mongoose';
import Notification from '../models/Notification.js';
import Site from '../models/Site.js';
import ApiError from '../utils/ApiError.js';
import logger from '../utils/logger.js';
import {
  channelStatus,
  listNotifications,
  notificationSummary,
  dispatchNotification,
  transportConfigured,
  transportAdapters,
} from '../services/notifications.js';
import {
  NOTIFICATION_EVENTS,
  NOTIFICATION_CHANNELS,
  CHANNEL_LABELS,
} from '../config/notificationRules.js';

export const notificationsRouter = express.Router();

function validObjectId(value, label) {
  if (!mongoose.isValidObjectId(value)) throw ApiError.badRequest(`Invalid ${label}`);
  return value;
}

/** Channel configuration and routing rules for the workflow screen. */
notificationsRouter.get('/config', async (req, res) => {
  const status = channelStatus();
  const sites = await Site.find({ status: { $ne: 'Archived' } })
    .select('name location notificationContacts escalationMinutes')
    .lean();

  res.json({
    ...status,
    channels: status.channels.map((channel) => ({
      ...channel,
      configured: transportConfigured(channel.key),
    })),
    events: Object.entries(NOTIFICATION_EVENTS).map(([key, rule]) => ({
      key,
      label: rule.label,
      description: rule.description,
      defaultChannels: rule.defaultChannels,
      escalateAt: rule.escalateAt,
    })),
    contacts: sites.map((site) => ({
      siteId: site._id,
      siteName: site.name,
      escalationMinutes: site.escalationMinutes,
      contacts: (site.notificationContacts || []).map((contact) => ({
        name: contact.name,
        role: contact.role,
        email: contact.email,
        phone: contact.phone,
        channels: contact.channels,
        minSeverity: contact.minSeverity,
      })),
    })),
  });
});

notificationsRouter.get('/', async (req, res) => {
  if (req.query.siteId) validObjectId(req.query.siteId, 'siteId');
  const result = await listNotifications({
    siteId: req.query.siteId,
    channel: req.query.channel,
    category: req.query.category,
    status: req.query.status,
    sourceType: req.query.sourceType,
    sourceId: req.query.sourceId,
    page: req.query.page,
    limit: req.query.limit,
  });
  res.json(result);
});

notificationsRouter.get('/summary', async (req, res) => {
  if (req.query.siteId) validObjectId(req.query.siteId, 'siteId');
  res.json(await notificationSummary(req.query.siteId || null));
});

/** Send a test notification through every configured channel. */
notificationsRouter.post('/test', async (req, res) => {
  const { siteId } = req.body || {};
  let site = null;
  if (siteId) {
    validObjectId(siteId, 'siteId');
    site = await Site.findById(siteId);
    if (!site) throw ApiError.notFound('Site not found');
  }

  const result = await dispatchNotification({
    site,
    category: 'test',
    severity: 'High',
    subject: 'Test notification from the Construction Risk Intelligence Platform',
    message:
      'If you can read this, the channel is configured correctly. No incident, hazard or score was created by this message.',
    channels: NOTIFICATION_CHANNELS,
    sourceType: 'test',
    dedupeKey: `test:${Date.now()}`,
  });
  res.status(201).json({
    ...result,
    channels: result.notifications.map((item) => ({
      channel: item.channel,
      label: CHANNEL_LABELS[item.channel],
      recipient: item.recipient,
      status: item.status,
      detail: item.detail,
    })),
  });
});

/** Re-send one failed or skipped notification. */
notificationsRouter.post('/:id/retry', async (req, res) => {
  validObjectId(req.params.id, 'notification id');
  const notification = await Notification.findById(req.params.id);
  if (!notification) throw ApiError.notFound('Notification not found');
  if (notification.status === 'Sent') {
    return res.json({ ...notification.toObject(), retried: false });
  }
  if (!transportConfigured(notification.channel)) {
    throw ApiError.badRequest(
      `${CHANNEL_LABELS[notification.channel]} is not configured. Set the transport environment variables first.`,
    );
  }

  try {
    const providerMessageId = await transportAdapters[notification.channel]({
      to: notification.recipient,
      subject: notification.subject,
      text: notification.message,
      channel: notification.channel,
      category: notification.category,
      severity: notification.severity,
    });
    notification.status = 'Sent';
    notification.sentAt = new Date();
    notification.providerMessageId = String(providerMessageId || '').slice(0, 200);
    notification.detail = '';
    await notification.save();
    res.json({ ...notification.toObject(), retried: true });
  } catch (error) {
    notification.status = 'Failed';
    notification.detail = String(error.message || error).slice(0, 2000);
    await notification.save();
    logger.warn('Notification retry failed', {
      notificationId: String(notification._id),
      channel: notification.channel,
      error: notification.detail,
    });
    res.status(502).json({
      ...notification.toObject(),
      retried: true,
      error: notification.detail,
    });
  }
});

export default notificationsRouter;
