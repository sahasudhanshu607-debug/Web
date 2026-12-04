'use strict';

/**
 * Low-stock notifications.
 *
 * Supported outbound channels:
 *   msg91     — MSG91 SMS (India, DLT template or Flow API)
 *   msg91wa   — MSG91 WhatsApp Business API
 *   twilio    — Twilio Programmable SMS
 *   twiliowa  — Twilio WhatsApp (media message: the product photo is attached)
 *   test      — placeholder/Gateway simulator used when no provider is configured.
 *               Deliveries through this channel are recorded as `simulated`,
 *               never as `sent`.
 *
 * Every attempt is written to `low_stock_alerts` with its real outcome so the
 * UI can never claim a message was delivered when the provider rejected it.
 */

const db = require('../db');
const config = require('../config');
const time = require('../lib/time');
const storage = require('./storage');

const CHANNELS = [
  {
    id: 'msg91',
    label: 'MSG91 · SMS',
    kind: 'sms',
    media: false,
    fields: ['authKey', 'senderId', 'templateId'],
  },
  {
    id: 'msg91wa',
    label: 'MSG91 · WhatsApp',
    kind: 'whatsapp',
    media: true,
    fields: ['authKey', 'whatsappNumber', 'whatsappTemplate'],
  },
  {
    id: 'twilio',
    label: 'Twilio · SMS',
    kind: 'sms',
    media: false,
    fields: ['accountSid', 'authToken', 'from'],
  },
  {
    id: 'twiliowa',
    label: 'Twilio · WhatsApp (photo attached)',
    kind: 'whatsapp',
    media: true,
    fields: ['accountSid', 'authToken', 'whatsappFrom'],
  },
  {
    id: 'test',
    label: 'Simulator (no provider configured)',
    kind: 'simulator',
    media: false,
    fields: [],
  },
];

function channelMeta(id) {
  return CHANNELS.find((c) => c.id === id) || CHANNELS[CHANNELS.length - 1];
}

/* ------------------------------ message text ----------------------------- */

function lowStockMessage({ productName, producer, stock, threshold, shopName }) {
  return [
    'LOW STOCK ALERT!',
    `Product: ${productName}`,
    `Producer: ${producer || '—'}`,
    `Remaining Stock: ${stock} Pieces.`,
    `Threshold: ${threshold} pieces.`,
    `Please restock this product.`,
    shopName ? `— ${shopName}` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

/* --------------------------- provider settings --------------------------- */

async function integrationSettings() {
  const saved = await db.getSetting('integrations') || {};
  return { ...config.ENV, ...saved };
}

function normalisePhone(value) {
  const digits = String(value || '').replace(/[^\d+]/g, '');
  if (!digits) return '';
  if (digits.startsWith('+')) return digits;
  if (digits.startsWith('91') && digits.length >= 12) return `+${digits}`;
  return `+91${digits}`;
}

function digitsOnly(value) {
  return String(value || '').replace(/\D/g, '');
}

function isConfigured(channel, settings = integrationSettings()) {
  const s = settings;
  switch (channel) {
    case 'msg91':
    case 'msg91wa':
      return Boolean(s.MSG91_AUTH_KEY || s.authKey);
    case 'twilio':
    case 'twiliowa':
      return Boolean((s.TWILIO_ACCOUNT_SID || s.accountSid) && (s.TWILIO_AUTH_TOKEN || s.authToken));
    case 'test':
      return true;
    default:
      return false;
  }
}

async function activeChannel(settings = null) {
  settings = settings || (await db.getSettings());
  const alerts = settings['alerts'] || {};
  const requested = alerts.channel || 'msg91';
  const integrations = settings.integrations || {};
  if (requested !== 'test' && isConfigured(requested, { ...config.ENV, ...integrations })) return requested;
  // Fall back to any configured channel rather than silently dropping alerts.
  for (const ch of ['msg91', 'twilio', 'msg91wa', 'twiliowa']) {
    if (isConfigured(ch, { ...config.ENV, ...integrations })) return ch;
  }
  return 'test';
}

async function alertRecipients(settings = null) {
  settings = settings || (await db.getSettings());
  const alerts = settings['alerts'] || {};
  const list = Array.isArray(alerts.recipients) ? alerts.recipients : [];
  const fallback = alerts.phone || (settings['shop'] || {}).phone || '8900381647';
  const numbers = (list.length ? list : [fallback])
    .map((n) => String(n || '').trim())
    .filter(Boolean);
  return [...new Set(numbers)];
}

async function photoAbsoluteUrl(photoKey, req) {
  if (!photoKey) return null;
  const rel = storage.publicUrl(photoKey);
  if (!rel) return null;
  if (/^https?:\/\//.test(rel)) return rel;
  const base = process.env.PUBLIC_BASE_URL || (req ? `${req.protocol}://${req.get('host')}` : '');
  if (!base) return rel; // relative — provider may need a public host, caller records the limitation
  return `${base.replace(/\/+$/, '')}${rel}`;
}

/* ------------------------------- providers ------------------------------- */

async function sendMsg91Sms({ to, text, settings }) {
  const authKey = settings.MSG91_AUTH_KEY || settings.authKey;
  const sender = settings.MSG91_SENDER_ID || settings.senderId;
  const templateId = settings.MSG91_TEMPLATE_ID || settings.templateId;
  const phone = digitsOnly(to);
  if (!authKey) return { ok: false, error: 'MSG91 auth key is not configured.' };

  const headers = { 'Content-Type': 'application/json', authkey: authKey };

  // DLT template flow (required for SMS in India). Variables fill the template.
  if (templateId) {
    const body = {
      template_id: templateId,
      recipients: [{ mobiles: phone, ...(sender ? { sender } : {}) }],
    };
    const response = await fetch('https://control.msg91.com/api/v5/flow/', {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
    });
    const raw = await response.text();
    const parsed = safeJson(raw);
    const ok = response.ok && (parsed?.type === 'success' || parsed?.message === 'success' || /success/i.test(raw));
    return {
      ok,
      providerId: parsed?.message ?? null,
      error: ok ? null : handleMsg91Error(raw, response.status, 'flow'),
      response: raw.slice(0, 400),
    };
  }

  // Plain transactional send (works without DLT where allowed).
  const form = new URLSearchParams({
    authkey: authKey,
    mobiles: phone,
    message: text,
    ...(sender ? { sender } : {}),
    route: '4',
    country: '91',
  });
  const response = await fetch('https://control.msg91.com/api/sendhttp.php', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  });
  const raw = (await response.text()).trim();
  const ok = response.ok && /^\d{6,}$/.test(raw);
  return {
    ok,
    providerId: ok ? raw : null,
    error: ok ? null : handleMsg91Error(raw, response.status, 'sendhttp'),
    response: raw.slice(0, 400),
  };
}

async function sendMsg91WhatsApp({ to, text, mediaUrl, settings }) {
  const authKey = settings.MSG91_AUTH_KEY || settings.authKey;
  const integratedNumber = settings.MSG91_WHATSAPP_NUMBER || settings.whatsappNumber;
  const template = settings.MSG91_WHATSAPP_TEMPLATE || settings.whatsappTemplate;
  if (!authKey) return { ok: false, error: 'MSG91 auth key is not configured.' };
  if (!integratedNumber) return { ok: false, error: 'MSG91 integrated WhatsApp number is not configured.' };

  const phone = digitsOnly(to);
  const payload = template
    ? {
        integrated_number: digitsOnly(integratedNumber),
        content_type: 'template',
        payload: {
          messaging_product: 'whatsapp',
          type: 'template',
          template: {
            name: template,
            language: { code: 'en', policy: 'deterministic' },
            to_and_components: [
              {
                to: [phone],
                components: {
                  body_1: { type: 'text', value: text.slice(0, 1000) },
                },
              },
            ],
          },
        },
      }
    : {
        integrated_number: digitsOnly(integratedNumber),
        content_type: 'text',
        payload: { messaging_product: 'whatsapp', type: 'text', to: phone, text: { body: text } },
      };

  if (mediaUrl && !template && /^https?:\/\//.test(mediaUrl)) {
    payload.content_type = 'image';
    payload.payload = { messaging_product: 'whatsapp', type: 'image', to: phone, image: { link: mediaUrl } };
  }

  const response = await fetch('https://api.msg91.com/api/v5/whatsapp/whatsapp-outbound-message/bulk/', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', authkey: authKey },
    body: JSON.stringify(payload),
  });
  const raw = await response.text();
  const parsed = safeJson(raw);
  const ok = response.ok && parsed?.status !== 'error';
  return {
    ok,
    providerId: parsed?.data?.message_id || parsed?.message_id || null,
    error: ok ? null : raw.slice(0, 300) || `HTTP ${response.status}`,
    response: raw.slice(0, 400),
  };
}

async function sendTwilio({ to, text, mediaUrl, settings, whatsapp }) {
  const sid = settings.TWILIO_ACCOUNT_SID || settings.accountSid;
  const token = settings.TWILIO_AUTH_TOKEN || settings.authToken;
  const from = whatsapp
    ? settings.TWILIO_WHATSAPP_FROM || settings.whatsappFrom
    : settings.TWILIO_FROM || settings.from;
  if (!sid || !token) return { ok: false, error: 'Twilio account SID / auth token are not configured.' };
  if (!from) return { ok: false, error: `Twilio ${whatsapp ? 'WhatsApp ' : ''}sender number is not configured.` };

  const body = new URLSearchParams({
    To: whatsapp ? `whatsapp:${normalisePhone(to)}` : normalisePhone(to),
    From: whatsapp ? `whatsapp:${normalisePhone(from)}` : normalisePhone(from),
    Body: text,
  });
  if (whatsapp && mediaUrl && /^https?:\/\//.test(mediaUrl)) body.set('MediaUrl', mediaUrl);

  const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${Buffer.from(`${sid}:${token}`).toString('base64')}`,
      'Content-Type': 'application/x-www-form-urlencoded',
    },
    body: body.toString(),
  });
  const raw = await response.text();
  const parsed = safeJson(raw);
  if (response.ok) return { ok: true, providerId: parsed?.sid || null, error: null };
  return {
    ok: false,
    error: parsed?.message ? `${parsed.message} (${parsed.code || response.status})` : `HTTP ${response.status}`,
    response: raw.slice(0, 400),
  };
}

function safeJson(raw) {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function handleMsg91Error(raw, status, mode) {
  const hint = mode === 'flow' && /template|dlt/i.test(raw) ? ' Check the DLT template ID.' : '';
  return `MSG91 rejected the message (HTTP ${status}): ${String(raw).slice(0, 240) || 'no response body'}.${hint}`;
}

/** Send through the given channel; never throws. */
async function deliver({ channel, to, text, mediaUrl, settings }) {
  const s = settings || integrationSettings();
  try {
    if (channel === 'msg91') return await sendMsg91Sms({ to, text, settings: s });
    if (channel === 'msg91wa') return await sendMsg91WhatsApp({ to, text, mediaUrl, settings: s });
    if (channel === 'twilio') return await sendTwilio({ to, text, settings: s, whatsapp: false });
    if (channel === 'twiliowa') return await sendTwilio({ to, text, mediaUrl, settings: s, whatsapp: true });
    return {
      ok: false,
      simulated: true,
      error:
        'No SMS/WhatsApp provider is configured. Add MSG91 or Twilio keys in Settings → Alerts & integrations.',
    };
  } catch (error) {
    return { ok: false, error: `Network error: ${error.message}` };
  }
}

/* ------------------------------ alert records ---------------------------- */

async function recordAlert({
  product,
  photoKey,
  photoUrl,
  channel,
  to,
  result,
  text,
  isTest = false,
  remaining,
  threshold,
}) {
  const now = new Date().toISOString();
  const status = result.ok ? (result.simulated ? 'simulated' : 'sent') : 'failed';
  const info = await db.run(
    `INSERT INTO low_stock_alerts
      (product_id, product_name, producer, photo_key, photo_url, remaining_stock, threshold,
       channel, phone, status, provider, provider_message_id, error, message, is_test, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    product?.id ?? null,
    product?.name ?? 'Test product',
    product?.producer ?? '',
    photoKey || null,
    photoUrl || null,
    remaining ?? 0,
    threshold ?? 0,
    channel,
    to,
    status,
    channel,
    result.providerId || null,
    result.error ? String(result.error).slice(0, 1000) : null,
    text,
    isTest ? 1 : 0,
    now,
  );
  return { id: Number(info.lastInsertRowid), status, error: result.error || null };
}

/**
 * Called after every stock change. Sends at most one alert per low-stock
 * episode: `products.alert_active` is set when the first alert goes out and is
 * only cleared when stock is replenished to/above the threshold.
 */
async function evaluateProduct(productId, { req, reason = 'stock change' } = {}) {
  const settings = await db.getSettings();
  if (settings['alerts']?.enabled === false) return { skipped: 'alerts_disabled' };

  const product = await db.get('SELECT * FROM products WHERE id = ?', productId);
  if (!product) return { skipped: 'product_missing' };

  if (product.stock >= product.min_stock) {
    if (product.alert_active) {
      await db.run('UPDATE products SET alert_active = 0, updated_at = ? WHERE id = ?', db.nowIso(), productId);
      await db.run(
        `UPDATE low_stock_alerts SET resolved_at = ?
          WHERE product_id = ? AND resolved_at IS NULL AND is_test = 0`,
        db.nowIso(),
        productId,
      );
    }
    return { skipped: 'stock_ok', stock: product.stock };
  }

  if (product.alert_active) return { skipped: 'already_alerted', stock: product.stock };

  return sendAlert(product, { req, reason, isTest: false });
}

async function sendAlert(product, { req, reason = '', isTest = false, channelOverride = null } = {}) {
  const settings = await db.getSettings();
  const channel = channelOverride || (await activeChannel(settings));
  const recipients = await alertRecipients(settings);
  const photo = await db.get(
    'SELECT storage_key, url FROM product_photos WHERE product_id = ? ORDER BY sort_order ASC, id ASC LIMIT 1',
    product.id,
  );
  const photoKey = photo?.storage_key || null;
  const photoUrl = await photoAbsoluteUrl(photoKey, req);
  const text = lowStockMessage({
    productName: product.name,
    producer: product.producer,
    stock: product.stock,
    threshold: product.min_stock,
    shopName: settings['shop']?.name || 'StockRoom',
  });

  const results = [];
  for (const to of recipients) {
    const result = await deliver({ channel, to, text, mediaUrl: photoUrl, settings: settings.integrations });
    const recorded = await recordAlert({
      product,
      photoKey,
      photoUrl,
      channel,
      to,
      result,
      text,
      isTest,
      remaining: product.stock,
      threshold: product.min_stock,
    });
    results.push({ to, ...recorded, provider: channel });
    logSend({ product, channel, to, result, reason });
  }

  const anySent = results.some((r) => r.status === 'sent');
  if (anySent && !isTest) {
    await db.run('UPDATE products SET alert_active = 1, updated_at = ? WHERE id = ?', db.nowIso(), product.id);
  }

  return { attempts: results, channel, recipients, sent: anySent, text, photoUrl };
}

function logSend({ product, channel, to, result }) {
  const line = `[alerts] ${new Date().toISOString()} ${product?.name ?? '-'} -> ${to} via ${channel}: ${
    result.ok ? 'sent' : 'FAILED'
  }${result.error ? ` — ${result.error}` : ''}`;
  if (config.IS_PROD) console.log(line);
  else console.log(line);
}

/**
 * Manual "send test message" from Settings. Always an explicit user action and
 * always stored with is_test = 1.
 */
async function sendTest({ to, channel, req }) {
  const settings = await db.getSettings();
  const useChannel = channel || (await activeChannel(settings));
  const recipient = to || (await alertRecipients(settings))[0];
  const text = lowStockMessage({
    productName: 'Sample Product (test message)',
    producer: 'StockRoom test',
    stock: 8,
    threshold: 12,
    shopName: settings['shop']?.name || 'StockRoom',
  });
  const result = await deliver({ channel: useChannel, to: recipient, text, mediaUrl: null, settings: settings.integrations });
  const record = await recordAlert({
    product: null,
    channel: useChannel,
    to: recipient,
    result,
    text,
    isTest: true,
    remaining: 8,
    threshold: 12,
  });
  return {
    ok: result.ok,
    status: record.status,
    error: result.error || null,
    channel: useChannel,
    to: recipient,
    text,
    alertId: record.id,
  };
}

/** Full "send this alert again" action for a product currently low on stock. */
async function resend(productId, { req, channel }) {
  const product = await db.get('SELECT * FROM products WHERE id = ?', productId);
  if (!product) return null;
  return sendAlert(product, { req, reason: 'manual resend', isTest: true, channelOverride: channel });
}

module.exports = {
  CHANNELS,
  channelMeta,
  lowStockMessage,
  evaluateProduct,
  sendAlert,
  sendTest,
  resend,
  deliver,
  normalisePhone,
  alertRecipients,
  activeChannel,
  isConfigured,
  integrationSettings,
  photoAbsoluteUrl,
};
