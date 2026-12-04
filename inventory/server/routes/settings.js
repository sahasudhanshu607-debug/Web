'use strict';

const express = require('express');
const db = require('../db');
const config = require('../config');
const notify = require('../services/notifications');
const storage = require('../services/storage');
const reports = require('../services/reports');
const backup = require('../services/backup');
const auth = require('../services/auth');
const { text, integer, oneOf, bool, HttpError } = require('../lib/validate');

const router = express.Router();

const SECRET_FIELDS = ['authKey', 'accountSid', 'authToken', 'supabaseKey'];

function mask(value) {
  const str = String(value || '');
  if (!str) return '';
  if (str.length <= 6) return '••••••';
  return `${str.slice(0, 3)}••••${str.slice(-3)}`;
}

function publicIntegrations(saved) {
  const merged = { ...config.ENV, ...saved };
  const out = { ...merged };
  for (const field of SECRET_FIELDS) {
    if (out[field]) out[`${field}Configured`] = true;
    if (out[field]) out[field] = mask(out[field]);
  }
  for (const envKey of ['MSG91_AUTH_KEY', 'TWILIO_ACCOUNT_SID', 'TWILIO_AUTH_TOKEN']) {
    if (out[envKey]) out[`${envKey.toLowerCase()}Configured`] = true;
    if (out[envKey]) out[envKey] = mask(out[envKey]);
  }
  return out;
}

router.get('/', async (req, res) => {
  const settings = await db.getSettings();
  const storageInfo = storage.storageStatus();
  const currentChannel = await notify.activeChannel(settings);
  const recipients = await notify.alertRecipients(settings);
  const channels = notify.CHANNELS.map((c) => ({
    ...c,
    configured: notify.isConfigured(c.id, settings.integrations || {}),
    active: currentChannel === c.id,
  }));
  res.json({
    shop: settings['shop'],
    alerts: settings['alerts'],
    integrations: publicIntegrations(settings.integrations || {}),
    storage: { ...settings.storage, key: settings.storage?.supabaseKey ? mask(settings.storage.supabaseKey) : '' },
    storageStatus: storageInfo,
    backup: settings['backup'],
    backupStatus: backup.automaticBackupStatus(),
    channels,
    activeChannel: currentChannel,
    recipients,
    storageUsage: await reports.storageBreakdown(),
    defaults: db.SETTING_DEFAULTS,
    user: auth.publicUser(req.user),
    environment: {
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      node: process.version,
      dataDir: config.DATA_DIR,
      database: 'SQLite (WAL)',
      maxPhotoMb: Math.round(config.MAX_PHOTO_BYTES / 1024 / 1024),
      publicBaseUrl: process.env.PUBLIC_BASE_URL || null,
    },
  });
});

router.patch('/shop', async (req, res) => {
  const current = await db.getSetting('shop') || {};
  const next = {
    ...current,
    name: text(req.body.name ?? current.name, 'Shop name', { max: 80, required: true }),
    owner: text(req.body.owner ?? current.owner, 'Owner', { max: 80 }),
    phone: text(req.body.phone ?? current.phone, 'Phone', { max: 20 }),
    address: text(req.body.address ?? current.address, 'Address', { max: 300 }),
    timezone: text(req.body.timezone ?? current.timezone, 'Time zone', { max: 60 }),
    currency: oneOf(req.body.currency ?? current.currency, 'Currency', ['INR', 'USD', 'EUR', 'GBP', 'AED', 'NPR', 'BDT']),
    default_min_stock: integer(req.body.defaultMinStock ?? current.default_min_stock, 'Default minimum stock', {
      min: 0,
      max: 100000,
    }),
  };
  await db.setSetting('shop', next);
  res.json({ shop: next });
});

router.patch('/alerts', async (req, res) => {
  const current = await db.getSetting('alerts') || {};
  const channels = notify.CHANNELS.map((c) => c.id);
  const recipients = Array.isArray(req.body.recipients)
    ? req.body.recipients
    : String(req.body.recipients ?? (current.recipients || []).join(','))
        .split(/[,\s;]+/)
        .filter(Boolean);
  for (const phone of recipients) {
    if (!/^\+?[\d\s-]{8,18}$/.test(String(phone))) {
      throw new HttpError(400, `"${phone}" does not look like a valid mobile number.`);
    }
  }
  const next = {
    enabled: req.body.enabled === undefined ? current.enabled !== false : bool(req.body.enabled, true),
    channel: oneOf(req.body.channel ?? current.channel, 'Notification channel', channels),
    phone: text(req.body.phone ?? current.phone ?? recipients[0], 'Alert mobile number', { max: 20 }),
    recipients: recipients.length ? recipients.map((r) => String(r).trim()) : [String(current.phone || '8900381647')],
    notifyOwnerWhatsApp: bool(req.body.notifyOwnerWhatsApp, current.notifyOwnerWhatsApp || false),
  };
  await db.setSetting('alerts', next);
  res.json({ alerts: next, activeChannel: await notify.activeChannel(await db.getSettings()) });
});

router.patch('/integrations', async (req, res) => {
  const allowed = [
    'MSG91_AUTH_KEY',
    'MSG91_SENDER_ID',
    'MSG91_TEMPLATE_ID',
    'MSG91_WHATSAPP_NUMBER',
    'MSG91_WHATSAPP_TEMPLATE',
    'TWILIO_ACCOUNT_SID',
    'TWILIO_AUTH_TOKEN',
    'TWILIO_FROM',
    'TWILIO_WHATSAPP_FROM',
    'SUPABASE_URL',
    'SUPABASE_BUCKET',
  ];
  const saved = { ...(await db.getSetting('integrations') || {}) };
  for (const key of allowed) {
    if (req.body[key] === undefined) continue;
    const value = String(req.body[key]).trim();
    if (/^•+$/.test(value) || value.includes('••••')) continue; // masked placeholder left untouched
    if (value === '') delete saved[key];
    else saved[key] = value.slice(0, 400);
  }
  const secret = req.body.SUPABASE_SERVICE_ROLE_KEY;
  if (secret !== undefined && !String(secret).includes('••••')) {
    saved.SUPABASE_SERVICE_ROLE_KEY = String(secret).trim().slice(0, 800) || undefined;
    if (!saved.SUPABASE_SERVICE_ROLE_KEY) delete saved.SUPABASE_SERVICE_ROLE_KEY;
  }
  await db.setSetting('integrations', saved);
  res.json({ integrations: publicIntegrations(saved), activeChannel: notify.activeChannel(await db.getSettings()) });
});

router.patch('/storage', async (req, res, next) => {
  try {
    const current = await db.getSetting('storage') || {};
    const driver = oneOf(req.body.driver ?? current.driver, 'Storage driver', ['local', 'supabase']);
    let supabaseKey = current.supabaseKey || '';
    if (req.body.supabaseKey !== undefined && !String(req.body.supabaseKey).includes('••••')) {
      supabaseKey = String(req.body.supabaseKey).trim();
    }
    const next = {
      driver,
      supabaseUrl: text(req.body.supabaseUrl ?? current.supabaseUrl, 'Supabase URL', { max: 300 }),
      supabaseKey,
      bucket: text(req.body.bucket ?? current.bucket ?? 'product-photos', 'Bucket', { max: 80 }) || 'product-photos',
    };
    if (next.supabaseUrl && !/^https?:\/\/.+/.test(next.supabaseUrl)) {
      throw new HttpError(400, 'Supabase URL must start with https://');
    }
    await db.setSetting('storage', next);
    const status = storage.storageStatus();
    let test = null;
    if (driver === 'supabase' && next.supabaseUrl && next.supabaseKey) {
      test = await storage.testSupabase(next);
    }
    res.json({ storage: { ...next, supabaseKey: next.supabaseKey ? mask(next.supabaseKey) : '' }, storageStatus: status, test });
  } catch (error) {
    next(error);
  }
});

router.post('/storage/test', async (req, res, next) => {
  try {
    const current = await db.getSetting('storage') || {};
    const cfg = {
      driver: 'supabase',
      supabaseUrl: req.body?.supabaseUrl || current.supabaseUrl || config.ENV.SUPABASE_URL,
      supabaseKey:
        req.body?.supabaseKey && !String(req.body.supabaseKey).includes('••••')
          ? req.body.supabaseKey
          : current.supabaseKey || config.ENV.SUPABASE_SERVICE_ROLE_KEY,
      bucket: req.body?.bucket || current.bucket || 'product-photos',
    };
    res.json(await storage.testSupabase(cfg));
  } catch (error) {
    next(error);
  }
});

router.patch('/backup', async (req, res) => {
  const current = await db.getSetting('backup') || {};
  const next = {
    autoDaily: req.body.autoDaily === undefined ? current.autoDaily !== false : bool(req.body.autoDaily, true),
    includeImages: req.body.includeImages === undefined ? Boolean(current.includeImages) : bool(req.body.includeImages),
  };
  await db.setSetting('backup', next);
  res.json({ backup: next, backupStatus: backup.automaticBackupStatus() });
});

router.post('/password', async (req, res, next) => {
  try {
    const current = text(req.body.currentPassword, 'Current password', { required: true, trim: false });
    const nextPassword = text(req.body.newPassword, 'New password', { required: true, min: 6, trim: false, max: 200 });
    const row = await db.get('SELECT * FROM users WHERE id = ?', req.user.id);
    if (!(await auth.verifyPassword(current, row.password_hash))) {
      throw new HttpError(400, 'Your current password is incorrect.');
    }
    await db.run('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', await auth.hashPassword(nextPassword), db.nowIso(), req.user.id);
    await auth.destroyUserSessions(req.user.id, req.sessionToken);
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

router.get('/snapshot', (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Content-Disposition', `attachment; filename="stockroom-snapshot-${new Date().toISOString().slice(0, 10)}.json"`);
  res.send(JSON.stringify(backup.exportSnapshot(), null, 2));
});

module.exports = router;
