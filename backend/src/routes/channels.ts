import { Router, Response } from 'express';
import { withTenantClient } from '../db';
import { CustomRequest, authenticateToken } from '../middleware/auth';
import { auditRequest } from '../middleware/audit';
import { isValidUuid, validateExternalUrl } from '../utils/validation';
import {
  AlertNotification,
  sendCustomWebhookAlert,
  sendDiscordAlert,
  sendMSTeamsAlert,
  sendPagerDutyAlert,
  sendSlackAlert,
  sendTelegramAlert,
} from '../services/notifier';

const router = Router();

const VALID_CHANNEL_TYPES = [
  'slack',
  'discord',
  'telegram',
  'webhook',
  'whatsapp',
  'email',
  'pagerduty',
  'msteams',
] as const;

type ChannelType = (typeof VALID_CHANNEL_TYPES)[number];

/**
 * Validates channel-specific configuration fields and guards webhook URLs against SSRF.
 */
function validateChannelConfig(
  channelType: ChannelType,
  configJson: Record<string, any>
): { valid: boolean; error?: string } {
  if (!configJson || typeof configJson !== 'object') {
    return { valid: false, error: 'config_json object is required.' };
  }

  if (channelType === 'slack' || channelType === 'discord' || channelType === 'msteams') {
    const check = validateExternalUrl(configJson.webhook_url);
    if (!check.valid) return { valid: false, error: `Invalid ${channelType} webhook_url: ${check.error}` };
  } else if (channelType === 'webhook') {
    const check = validateExternalUrl(configJson.url);
    if (!check.valid) return { valid: false, error: `Invalid webhook url: ${check.error}` };
  } else if (channelType === 'telegram') {
    if (!configJson.bot_token || !configJson.chat_id) {
      return { valid: false, error: 'Telegram channel requires bot_token and chat_id.' };
    }
  } else if (channelType === 'pagerduty') {
    if (!configJson.routing_key) {
      return { valid: false, error: 'PagerDuty channel requires routing_key.' };
    }
  }

  return { valid: true };
}

// GET /api/channels
router.get('/', authenticateToken, async (req: CustomRequest, res: Response) => {
  const user = req.user!;
  try {
    const channels = await withTenantClient(user.tenantId, async (client) => {
      const dbRes = await client.query(
        'SELECT id, tenant_id, name, channel_type, config_json, is_enabled, created_at FROM notification_channels ORDER BY created_at DESC'
      );
      return dbRes.rows;
    });
    return res.status(200).json(channels);
  } catch (err) {
    console.error('[Channels] Failed to list notification channels:', err);
    return res.status(500).json({ error: 'Internal server error.' });
  }
});

// POST /api/channels
router.post('/', authenticateToken, async (req: CustomRequest, res: Response) => {
  const user = req.user!;
  const { name, channel_type, config_json = {}, is_enabled = true } = req.body;

  if (!name || !channel_type) {
    return res.status(400).json({ error: 'name and channel_type are required.' });
  }

  if (!(VALID_CHANNEL_TYPES as readonly string[]).includes(channel_type)) {
    return res.status(400).json({ error: 'Unsupported notification channel type.' });
  }

  const check = validateChannelConfig(channel_type as ChannelType, config_json);
  if (!check.valid) {
    return res.status(400).json({ error: check.error });
  }

  try {
    const channel = await withTenantClient(user.tenantId, async (client) => {
      const dbRes = await client.query(
        `INSERT INTO notification_channels (tenant_id, name, channel_type, config_json, is_enabled)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING *`,
        [user.tenantId, String(name).trim(), channel_type, JSON.stringify(config_json), Boolean(is_enabled)]
      );
      return dbRes.rows[0];
    });

    await auditRequest(req, 'CREATE_NOTIFICATION_CHANNEL', 'channel', channel.id, {
      name: channel.name,
      channel_type: channel.channel_type,
    });

    return res.status(201).json({ status: 'success', channel });
  } catch (err) {
    console.error('[Channels] Failed to create notification channel:', err);
    return res.status(500).json({ error: 'Internal server error.' });
  }
});

// PATCH /api/channels/:id/toggle
router.patch('/:id/toggle', authenticateToken, async (req: CustomRequest, res: Response) => {
  const user = req.user!;
  const { id } = req.params;
  if (!isValidUuid(id)) {
    return res.status(400).json({ error: 'Invalid channel ID.' });
  }

  try {
    const channel = await withTenantClient(user.tenantId, async (client) => {
      const dbRes = await client.query(
        `UPDATE notification_channels
         SET is_enabled = NOT is_enabled
         WHERE id = $1
         RETURNING *`,
        [id]
      );
      return dbRes.rows[0];
    });

    if (!channel) {
      return res.status(404).json({ error: 'Notification channel not found or unauthorized.' });
    }

    await auditRequest(req, 'UPDATE_NOTIFICATION_CHANNEL', 'channel', channel.id, {
      is_enabled: channel.is_enabled,
    });

    return res.status(200).json({ status: 'success', channel });
  } catch (err) {
    console.error('[Channels] Failed to toggle channel:', err);
    return res.status(500).json({ error: 'Internal server error.' });
  }
});

// DELETE /api/channels/:id
router.delete('/:id', authenticateToken, async (req: CustomRequest, res: Response) => {
  const user = req.user!;
  const { id } = req.params;
  if (!isValidUuid(id)) {
    return res.status(400).json({ error: 'Invalid channel ID.' });
  }

  try {
    const deleted = await withTenantClient(user.tenantId, async (client) => {
      const dbRes = await client.query(
        'DELETE FROM notification_channels WHERE id = $1 RETURNING *',
        [id]
      );
      return dbRes.rows[0];
    });

    if (!deleted) {
      return res.status(404).json({ error: 'Notification channel not found or unauthorized.' });
    }

    await auditRequest(req, 'DELETE_NOTIFICATION_CHANNEL', 'channel', deleted.id, {
      name: deleted.name,
      channel_type: deleted.channel_type,
    });

    return res.status(200).json({ message: 'Notification channel removed.' });
  } catch (err) {
    console.error('[Channels] Failed to delete channel:', err);
    return res.status(500).json({ error: 'Internal server error.' });
  }
});

// POST /api/channels/:id/test
router.post('/:id/test', authenticateToken, async (req: CustomRequest, res: Response) => {
  const user = req.user!;
  const { id } = req.params;
  if (!isValidUuid(id)) {
    return res.status(400).json({ error: 'Invalid channel ID.' });
  }

  try {
    const channel = await withTenantClient(user.tenantId, async (client) => {
      const dbRes = await client.query(
        'SELECT * FROM notification_channels WHERE id = $1',
        [id]
      );
      return dbRes.rows[0];
    });

    if (!channel) {
      return res.status(404).json({ error: 'Notification channel not found or unauthorized.' });
    }

    const testNotice: AlertNotification = {
      alertName: 'AllClearDiagnosticTest',
      monitoredItemName: 'allclear-radar-test-probe',
      status: 'resolved',
      severity: 'warning',
      timestamp: new Date().toISOString(),
    };

    const cfg = channel.config_json || {};
    let dispatched = false;
    if (channel.channel_type === 'slack' && cfg.webhook_url) {
      dispatched = await sendSlackAlert(cfg.webhook_url, testNotice);
    } else if (channel.channel_type === 'discord' && cfg.webhook_url) {
      dispatched = await sendDiscordAlert(cfg.webhook_url, testNotice);
    } else if (channel.channel_type === 'webhook' && cfg.url) {
      dispatched = await sendCustomWebhookAlert(cfg.url, cfg.secret, testNotice);
    } else if (channel.channel_type === 'telegram' && cfg.bot_token && cfg.chat_id) {
      dispatched = await sendTelegramAlert(cfg.bot_token, cfg.chat_id, testNotice);
    } else if (channel.channel_type === 'pagerduty' && cfg.routing_key) {
      dispatched = await sendPagerDutyAlert(cfg.routing_key, testNotice);
    } else if (channel.channel_type === 'msteams' && cfg.webhook_url) {
      dispatched = await sendMSTeamsAlert(cfg.webhook_url, testNotice);
    }

    return res.status(200).json({
      status: dispatched ? 'delivered' : 'attempted',
      channel: channel.name,
      delivered: dispatched,
    });
  } catch (err) {
    console.error('[Channels] Test dispatch failed:', err);
    return res.status(500).json({ error: 'Internal server error.' });
  }
});

export default router;
