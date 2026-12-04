'use strict';

const express = require('express');
const db = require('../db');
const config = require('../config');
const storage = require('../services/storage');
const reports = require('../services/reports');
const backup = require('../services/backup');
const auth = require('../services/auth');
const { text, integer, oneOf, bool, HttpError } = require('../lib/validate');

const router = express.Router();

const SECRET_FIELDS = ['supabaseKey'];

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
  return out;
}

router.get('/', async (req, res) => {
  const settings = await db.getSettings();
  const storageInfo = storage.storageStatus();
  res.json({
    shop: settings['shop'],
    integrations: publicIntegrations(settings.integrations || {}),
    storage: { ...settings.storage, key: settings.storage?.supabaseKey ? mask(settings.storage.supabaseKey) : '' },
    storageStatus: storageInfo,
    backup: settings['backup'],
    backupStatus: backup.automaticBackupStatus(),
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

/**
 * The old SMS/WhatsApp alert settings endpoint is gone. The shop's default
 * minimum stock lives in /shop, and low stock is shown in the app.
 */
router.patch('/alerts', (req, res) => {
  res.status(410).json({
    error: 'SMS and WhatsApp alerts have been removed from StockRoom. Low stock is shown on the dashboard and the Low stock page.',
    code: 'alerts_removed',
  });
});

router.patch('/integrations', async (req, res) => {
  const allowed = ['SUPABASE_URL', 'SUPABASE_BUCKET'];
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
  res.json({ integrations: publicIntegrations(saved) });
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
