'use strict';

const express = require('express');
const db = require('../db');
const notify = require('../services/notifications');
const products = require('../services/products');
const storage = require('../services/storage');
const { id } = require('../lib/validate');

const router = express.Router();

router.get('/', async (req, res) => {
  const settings = await db.getSettings();
  const lowRows = await db.all('SELECT * FROM products WHERE stock < min_stock ORDER BY (min_stock - stock) DESC, stock ASC');
  const photoMap = await products.photosForMany(lowRows.map((r) => r.id));
  const recentlyRestocked = await db.all(
    `SELECT * FROM products WHERE alert_active = 0 AND stock >= min_stock ORDER BY updated_at DESC LIMIT 6`,
  );
  const recipients = await notify.alertRecipients(settings);
  const channel = await notify.activeChannel(settings);
  const lastSent = await db.get("SELECT * FROM low_stock_alerts WHERE status = 'sent' ORDER BY created_at DESC LIMIT 1");

  res.json({
    lowStock: lowRows.map((p) => products.serialize(p, photoMap.get(p.id) || [], settings)),
    recentlyRestocked: recentlyRestocked.map((p) => products.serialize(p, photoMap.get(p.id) || [], settings)),
    alerts: await db.all(
      `SELECT * FROM low_stock_alerts ORDER BY created_at DESC LIMIT ${Math.min(Number(req.query.limit) || 60, 300)}`,
    ),
    totals: {
      low: lowRows.length,
      pending: lowRows.filter((r) => !r.alert_active).length,
      sent: Number((await db.get("SELECT COUNT(*) AS n FROM low_stock_alerts WHERE status = 'sent'")).n),
      failed: Number((await db.get("SELECT COUNT(*) AS n FROM low_stock_alerts WHERE status = 'failed'")).n),
      simulated: Number((await db.get("SELECT COUNT(*) AS n FROM low_stock_alerts WHERE status = 'simulated'")).n),
    },
    alertSettings: {
      enabled: settings['alerts']?.enabled !== false,
      channel,
      channelLabel: notify.channelMeta(channel).label,
      configured: notify.isConfigured(channel, { ...settings.integrations }),
      recipients,
      thresholdDefault: settings['shop']?.default_min_stock ?? 12,
      provider: notify.integrationSettings().MSG91_AUTH_KEY || notify.integrationSettings().TWILIO_ACCOUNT_SID
        ? 'configured'
        : 'not configured',
      storage: storage.storageStatus(),
    },
    lastSent: lastSent || null,
  });
});

router.post('/test', async (req, res, next) => {
  try {
    const result = await notify.sendTest({ to: req.body?.to, channel: req.body?.channel, req });
    res.status(result.ok ? 200 : 502).json(result);
  } catch (error) {
    next(error);
  }
});

router.post('/:productId/send', async (req, res, next) => {
  try {
    const result = await notify.resend(id(req.params.productId, 'productId'), {
      req,
      channel: req.body?.channel,
    });
    if (!result) return res.status(404).json({ error: 'Product not found' });
    res.status(result.sent ? 200 : 502).json(result);
  } catch (error) {
    next(error);
  }
});

router.post('/recheck', async (req, res, next) => {
  try {
    const rows = await db.all('SELECT id FROM products WHERE stock < min_stock');
    const results = [];
    for (const row of rows) {
      results.push({ productId: row.id, ...(await notify.evaluateProduct(row.id, { req, reason: 'manual recheck' })) });
    }
    res.json({ checked: rows.length, results });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
