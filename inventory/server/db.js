'use strict';

const { DatabaseSync } = require('node:sqlite');
const config = require('./config');

const db = new DatabaseSync(config.DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
  PRAGMA synchronous = NORMAL;
`);

db.exec(`
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name TEXT NOT NULL DEFAULT '',
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    user_agent TEXT DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    sku TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    producer TEXT NOT NULL DEFAULT '',
    description TEXT NOT NULL DEFAULT '',
    purchase_price REAL NOT NULL DEFAULT 0,
    selling_price REAL NOT NULL DEFAULT 0,
    stock INTEGER NOT NULL DEFAULT 0,
    min_stock INTEGER NOT NULL DEFAULT 12,
    alert_active INTEGER NOT NULL DEFAULT 0,
    added_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS product_photos (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    storage_key TEXT NOT NULL,
    url TEXT,
    mime TEXT NOT NULL DEFAULT 'image/jpeg',
    size INTEGER NOT NULL DEFAULT 0,
    original_name TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_photos_product ON product_photos(product_id);

  CREATE TABLE IF NOT EXISTS sales (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
    product_name TEXT NOT NULL,
    producer TEXT NOT NULL DEFAULT '',
    photo_key TEXT,
    quantity INTEGER NOT NULL,
    unit_price REAL NOT NULL,
    total REAL NOT NULL,
    purchase_price REAL NOT NULL DEFAULT 0,
    note TEXT NOT NULL DEFAULT '',
    sold_at TEXT NOT NULL,
    sale_date TEXT NOT NULL,
    cancelled INTEGER NOT NULL DEFAULT 0,
    cancelled_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_sales_date ON sales(sale_date);
  CREATE INDEX IF NOT EXISTS idx_sales_product ON sales(product_id);

  CREATE TABLE IF NOT EXISTS stock_movements (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
    product_name TEXT NOT NULL,
    type TEXT NOT NULL,
    prev_stock INTEGER NOT NULL,
    added INTEGER NOT NULL DEFAULT 0,
    sold INTEGER NOT NULL DEFAULT 0,
    new_stock INTEGER NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    sale_id INTEGER,
    moved_at TEXT NOT NULL,
    moved_date TEXT NOT NULL,
    created_by TEXT NOT NULL DEFAULT ''
  );
  CREATE INDEX IF NOT EXISTS idx_moves_date ON stock_movements(moved_date);
  CREATE INDEX IF NOT EXISTS idx_moves_product ON stock_movements(product_id);

  CREATE TABLE IF NOT EXISTS low_stock_alerts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,
    product_name TEXT NOT NULL,
    producer TEXT NOT NULL DEFAULT '',
    photo_key TEXT,
    photo_url TEXT,
    remaining_stock INTEGER NOT NULL,
    threshold INTEGER NOT NULL,
    channel TEXT NOT NULL,
    phone TEXT NOT NULL,
    status TEXT NOT NULL,
    provider TEXT NOT NULL DEFAULT '',
    provider_message_id TEXT,
    error TEXT,
    message TEXT NOT NULL DEFAULT '',
    is_test INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    resolved_at TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_alerts_created ON low_stock_alerts(created_at);
`);

/** Run a query returning one row (or undefined). */
const get = (sql, ...params) => db.prepare(sql).get(...params);
/** Run a query returning all rows. */
const all = (sql, ...params) => db.prepare(sql).all(...params);
/** Execute a statement; returns { changes, lastInsertRowid }. */
const run = (sql, ...params) => db.prepare(sql).run(...params);
/** Execute raw SQL (multiple statements). */
const exec = (sql) => db.exec(sql);

/** Synchronous transaction. Rolls back on any thrown error. */
function transaction(fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* already rolled back */
    }
    throw error;
  }
}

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
  'integrations': {},
  'storage': { driver: 'local', supabaseUrl: '', supabaseKey: '', bucket: 'product-photos' },
  'backup': { autoDaily: true, includeImages: false },
  'onboarded': false,
};

function getSetting(key) {
  const row = get('SELECT value FROM settings WHERE key = ?', key);
  if (!row) return SETTING_DEFAULTS[key];
  try {
    return JSON.parse(row.value);
  } catch {
    return row.value;
  }
}

function setSetting(key, value) {
  run(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    key,
    JSON.stringify(value),
    nowIso(),
  );
  return value;
}

function getSettings() {
  const out = { ...SETTING_DEFAULTS };
  for (const key of Object.keys(SETTING_DEFAULTS)) out[key] = getSetting(key);
  return out;
}

function unreadable() {
  // A tiny guard so a corrupted settings row cannot crash the whole app.
  return new Map();
}
void unreadable;

module.exports = {
  db,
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
