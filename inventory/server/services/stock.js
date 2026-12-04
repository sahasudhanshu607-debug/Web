'use strict';

const db = require('../db');
const time = require('../lib/time');
const { bad, notFound, integer } = require('../lib/validate');
const storage = require('./storage');
const { round2 } = require('./products');

const TYPE_LABELS = {
  opening: 'Opening stock',
  sale: 'Sale',
  sale_edit: 'Sale edited',
  sale_edit_return: 'Sale quantity reduced',
  sale_cancelled: 'Sale cancelled (stock returned)',
  sale_restored: 'Sale restored',
  stock_in: 'Stock added',
  adjustment: 'Stock corrected',
  import: 'Imported',
};

function serialize(row, tz) {
  return {
    id: row.id,
    productId: row.product_id,
    productName: row.product_name,
    type: row.type,
    typeLabel: TYPE_LABELS[row.type] || row.type,
    prevStock: row.prev_stock,
    added: row.added,
    sold: row.sold,
    newStock: row.new_stock,
    note: row.note,
    saleId: row.sale_id,
    movedAt: row.moved_at,
    movedDate: row.moved_date,
    time: time.shopTime(row.moved_at, tz || time.DEFAULT_TZ),
    createdBy: row.created_by,
    delta: row.new_stock - row.prev_stock,
  };
}

async function list(query = {}) {
  const where = [];
  const params = [];

  if (query.date) {
    if (!time.isValidDateString(query.date)) throw bad('Date must be YYYY-MM-DD');
    where.push('moved_date = ?');
    params.push(query.date);
  }
  if (query.from) {
    if (!time.isValidDateString(query.from)) throw bad('"from" must be YYYY-MM-DD');
    where.push('moved_date >= ?');
    params.push(query.from);
  }
  if (query.to) {
    if (!time.isValidDateString(query.to)) throw bad('"to" must be YYYY-MM-DD');
    where.push('moved_date <= ?');
    params.push(query.to);
  }
  if (query.productId) {
    where.push('product_id = ?');
    params.push(Number(query.productId));
  }
  if (query.type && TYPE_LABELS[query.type]) {
    where.push('type = ?');
    params.push(query.type);
  }
  if (query.q) {
    where.push('product_name ILIKE ?');
    params.push(`%${String(query.q).trim()}%`);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const limit = Math.min(Math.max(Number(query.limit) || 100, 1), 2000);
  const offset = Math.max(Number(query.offset) || 0, 0);
  const rows = await db.all(
    `SELECT * FROM stock_movements ${whereSql} ORDER BY moved_at DESC, id DESC LIMIT ? OFFSET ?`,
    ...params,
    limit,
    offset,
  );
  const total = Number((await db.get(`SELECT COUNT(*) AS n FROM stock_movements ${whereSql}`, ...params)).n);
  const tz = (await db.getSetting('shop.timezone')) || time.DEFAULT_TZ;
  return { items: rows.map((row) => serialize(row, tz)), total, limit, offset };
}

async function recent(limit = 6) {
  const rows = await db.all(
    'SELECT * FROM stock_movements ORDER BY moved_at DESC, id DESC LIMIT ?',
    Math.min(Number(limit) || 6, 50),
  );
  const tz = (await db.getSetting('shop.timezone')) || time.DEFAULT_TZ;
  return rows.map((row) => serialize(row, tz));
}

async function summary(query = {}) {
  const { items } = await list({ ...query, limit: 2000 });
  const added = items.reduce((sum, m) => sum + m.added, 0);
  const sold = items.reduce((sum, m) => sum + m.sold, 0);
  const net = items.reduce((sum, m) => sum + m.delta, 0);
  const byDay = new Map();
  for (const m of items) {
    if (!byDay.has(m.movedDate)) byDay.set(m.movedDate, { date: m.movedDate, added: 0, sold: 0, events: 0 });
    const d = byDay.get(m.movedDate);
    d.added += m.added;
    d.sold += m.sold;
    d.events += 1;
  }
  return {
    events: items.length,
    added,
    sold,
    net,
    byDay: [...byDay.values()].sort((a, b) => (a.date < b.date ? 1 : -1)),
  };
}

async function stockOverview(query = {}) {
  // Aggregated in one pass instead of per-row correlated subqueries, which is
  // both faster on Postgres and identical on SQLite.
  const rows = await db.all('SELECT * FROM products ORDER BY name');
  const aggregates = await db.all(`
    SELECT product_id,
           MAX(moved_at) AS last_moved_at,
           COALESCE(SUM(added), 0) AS total_added,
           COALESCE(SUM(CASE WHEN type LIKE 'sale%' THEN sold ELSE 0 END), 0) AS total_sold
      FROM stock_movements
     GROUP BY product_id
  `);
  const aggByProduct = new Map(aggregates.map((a) => [Number(a.product_id), a]));
  for (const row of rows) {
    const agg = aggByProduct.get(Number(row.id)) || {};
    row.last_moved_at = agg.last_moved_at || null;
    row.total_added = Number(agg.total_added || 0);
    row.total_sold = Number(agg.total_sold || 0);
  }
  const q = String(query.q || '').trim().toLowerCase();
  const filtered = q
    ? rows.filter((r) => r.name.toLowerCase().includes(q) || String(r.sku).toLowerCase().includes(q))
    : rows;
  const photoMap = new Map();
  if (filtered.length) {
    const placeholders = filtered.map(() => '?').join(',');
    const photos = await db.all(
      `SELECT product_id, storage_key FROM product_photos WHERE product_id IN (${placeholders})
        ORDER BY sort_order ASC, id ASC`,
      ...filtered.map((r) => r.id),
    );
    for (const p of photos) if (!photoMap.has(p.product_id)) photoMap.set(p.product_id, p.storage_key);
  }
  const products = filtered.map((p) => ({
    id: p.id,
    sku: p.sku,
    name: p.name,
    producer: p.producer,
    stock: p.stock,
    minStock: p.min_stock,
    purchasePrice: p.purchase_price,
    sellingPrice: p.selling_price,
    photo: photoMap.has(p.id) ? storage.publicUrl(photoMap.get(p.id)) : null,
    isLow: p.stock < p.min_stock,
    isOut: p.stock <= 0,
    lastMovedAt: p.last_moved_at,
    totalAdded: p.total_added,
    totalSold: p.total_sold,
  }));
  return {
    products,
    totals: {
      products: products.length,
      units: products.reduce((s, p) => s + p.stock, 0),
      value: round2(products.reduce((s, p) => s + p.stock * p.purchase_price, 0)),
      low: products.filter((p) => p.isLow && !p.isOut).length,
      out: products.filter((p) => p.isOut).length,
    },
  };
}

module.exports = { list, recent, summary, stockOverview, serialize, TYPE_LABELS, notFound, integer };
