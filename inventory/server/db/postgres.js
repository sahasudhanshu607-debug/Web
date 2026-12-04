'use strict';

/**
 * Postgres dialect (Supabase). Used when DATABASE_URL is set — on Vercel the
 * pool is cached across warm invocations so lambda reuse does not open new
 * connections.
 *
 * The app's SQL is written once with `?` placeholders; they are rewritten to
 * `$n` here so the services stay dialect-agnostic. Never put a literal question
 * mark inside SQL text, it would be rewritten too.
 */

const fs = require('node:fs');
const path = require('node:path');

let Pool;
try {
  ({ Pool } = require('pg'));
} catch {
  throw new Error('The "pg" package is required when DATABASE_URL is set. Run npm install.');
}

const connectionString = process.env.DATABASE_URL;
const sslDisabled = /[?&]sslmode=disable\b/.test(connectionString || '');
const pool =
  globalThis.__stockroomPool ||
  new Pool({
    connectionString,
    max: Number(process.env.PGPOOL_MAX) || 4,
    ssl: sslDisabled ? false : { rejectUnauthorized: false },
    connectionTimeoutMillis: 15000,
  });
globalThis.__stockroomPool = pool;

pool.on('error', (error) => console.warn('[db] idle client error:', error.message));

const INTEGER_COLUMNS = new Set([
  'id',
  'product_id',
  'user_id',
  'sale_id',
  'stock',
  'min_stock',
  'alert_active',
  'quantity',
  'prev_stock',
  'added',
  'sold',
  'new_stock',
  'remaining_stock',
  'threshold',
  'is_test',
  'cancelled',
  'sort_order',
  'size',
  'n',
  'total',
  'transactions',
  'events',
  'products',
  'units',
  'low',
  'pending',
  'sent',
  'failed',
  'simulated',
  'out_of_stock',
  'limit',
  'offset',
]);

/** Coerce integer columns back to numbers; pg returns BIGINT/COUNT as strings. */
function normalise(row) {
  if (!row) return row;
  for (const key of Object.keys(row)) {
    const value = row[key];
    if (typeof value === 'string' && INTEGER_COLUMNS.has(key) && /^-?\d+$/.test(value)) {
      row[key] = Number(value);
    } else if (typeof value === 'string' && /_at$|^date$|_date$/.test(key)) {
      // ISO timestamps stay strings; the app compares and formats them itself.
      row[key] = value;
    }
  }
  return row;
}

function toPg(sql) {
  let index = 0;
  return sql.replace(/\?/g, () => `$${(index += 1)}`);
}

const clean = (params) => params.map((value) => (value === undefined ? null : value));

/* ------------------------- transaction-aware helpers ---------------------- */

let txClient = null;
let txDepth = 0;

const runner = () => txClient || pool;

async function get(sql, ...params) {
  const result = await runner().query(toPg(sql), clean(params));
  return normalise(result.rows[0]);
}

async function all(sql, ...params) {
  const result = await runner().query(toPg(sql), clean(params));
  return result.rows.map(normalise);
}

/** Tables whose primary key is a generated integer `id`. */
let idTablesPromise = null;
function tablesWithId() {
  if (!idTablesPromise) {
    idTablesPromise = pool
      .query(
        `SELECT table_name FROM information_schema.columns
          WHERE table_schema = 'public' AND column_name = 'id'`,
      )
      .then((result) => new Set(result.rows.map((row) => row.table_name)))
      .catch(() => {
        idTablesPromise = null;
        return new Set(['products', 'product_photos', 'sales', 'stock_movements', 'low_stock_alerts', 'users']);
      });
  }
  return idTablesPromise;
}

async function run(sql, ...params) {
  let text = toPg(sql);
  const insert = /^\s*insert\s+into\s+"?(\w+)"?/i.exec(text);
  // Appending RETURNING id is only valid for tables that actually have that
  // column (settings and sessions key on text columns instead).
  let wantsId = false;
  if (insert && !/returning\s/i.test(text) && !/on\s+conflict/i.test(text)) {
    const known = await tablesWithId();
    wantsId = known.has(insert[1].toLowerCase());
  }
  if (wantsId) text += ' RETURNING id';
  const result = await runner().query(text, clean(params));
  return {
    changes: result.rowCount,
    lastInsertRowid: wantsId ? Number(result.rows[0]?.id ?? 0) : 0,
  };
}

async function exec(sql) {
  await runner().query(sql);
}

/** Transaction; nested calls join the outer transaction like the SQLite driver. */
async function transaction(fn) {
  if (txDepth > 0) {
    txDepth += 1;
    try {
      return await fn();
    } finally {
      txDepth -= 1;
    }
  }
  txClient = await pool.connect();
  txDepth = 1;
  try {
    await txClient.query('BEGIN');
    const result = await fn();
    await txClient.query('COMMIT');
    return result;
  } catch (error) {
    try {
      await txClient.query('ROLLBACK');
    } catch {
      /* connection already broken */
    }
    throw error;
  } finally {
    txDepth = 0;
    const finished = txClient;
    txClient = null;
    finished.release();
  }
}

/** Creates tables on first use (and caches the promise on the lambda global). */
const schema = fs.readFileSync(path.join(__dirname, 'schema.postgres.sql'), 'utf8');
function ready() {
  if (!globalThis.__stockroomSchema) {
    globalThis.__stockroomSchema = pool.query(schema).catch((error) => {
      globalThis.__stockroomSchema = null;
      throw error;
    });
  }
  return globalThis.__stockroomSchema;
}

module.exports = { kind: 'postgres', pool, get, all, run, exec, transaction, ready };
