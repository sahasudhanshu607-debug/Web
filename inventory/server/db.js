'use strict';

/**
 * Turns the synchronous SQLite-style helpers into promise-returning ones so the
 * same services can run on SQLite (local server) or on the Postgres adapter
 * (Vercel + Supabase). The dialect itself is chosen in server/db.js.
 */

const driver = require('./db/dialect');

const get = async (sql, ...params) => driver.get(sql, ...params);
const all = async (sql, ...params) => driver.all(sql, ...params);
const run = async (sql, ...params) => driver.run(sql, ...params);
const exec = async (sql) => driver.exec(sql);
const transaction = async (fn) => driver.transaction(fn);
const nowIso = () => new Date().toISOString();

/* ------------------------------- settings -------------------------------- */

const SETTING_DEFAULTS = {
  'shop.name': 'StockRoom',
  'shop.owner': '',
  'shop.phone': '8900381647',
  'shop.address': '',
  'shop.timezone': 'Asia/Kolkata',
  'shop.currency': 'INR',
  'shop.default_min_stock': 12,
  'alerts.enabled': true,
  'alerts.phone': '8900381647',
  'alerts.channel': 'msg91',
  integrations: {},
  storage: { driver: 'local', supabaseUrl: '', supabaseKey: '', bucket: 'product-photos' },
  backup: { autoDaily: true, includeImages: false },
  onboarded: false,
};

async function getSetting(key) {
  const row = await get('SELECT value FROM settings WHERE key = ?', key);
  if (!row) return SETTING_DEFAULTS[key];
  try {
    return JSON.parse(row.value);
  } catch {
    return row.value;
  }
}

async function setSetting(key, value) {
  await run(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    key,
    JSON.stringify(value),
    nowIso(),
  );
  return value;
}

async function getSettings() {
  const out = { ...SETTING_DEFAULTS };
  for (const key of Object.keys(SETTING_DEFAULTS)) out[key] = await getSetting(key);
  return out;
}

module.exports = {
  driver,
  get,
  all,
  run,
  exec,
  transaction,
  nowIso,
  getSetting,
  setSetting,
  getSettings,
  SETTING_DEFAULTS,
};
