'use strict';

const db = require('../db');
const time = require('../lib/time');
const { round2 } = require('./products');
const storage = require('./storage');

/** CSV escaping per RFC 4180. */
function csvCell(value) {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\r\n]/.test(str)) return `"${str.replace(/"/g, '""')}"`;
  return str;
}

function toCsv(headers, rows) {
  const lines = [headers.map(csvCell).join(',')];
  for (const row of rows) lines.push(row.map(csvCell).join(','));
  return `\ufeff${lines.join('\r\n')}\r\n`;
}

const tz = () => db.getSetting('shop.timezone') || time.DEFAULT_TZ;

function resolveRange(query = {}) {
  const today = time.shopDate(new Date(), tz());
  if (query.date) {
    return { from: query.date, to: query.date, label: query.date };
  }
  const from = query.from || time.addDays(today, -29);
  const to = query.to || today;
  return { from, to, label: from === to ? from : `${from} to ${to}` };
}

function salesCsv(query = {}) {
  const { from, to } = resolveRange(query);
  const rows = db.all(
    `SELECT * FROM sales WHERE sale_date >= ? AND sale_date <= ? ORDER BY sold_at DESC, id DESC`,
    from,
    to,
  );
  const headers = [
    'Sale ID',
    'Date',
    'Time',
    'Product',
    'Producer',
    'SKU',
    'Quantity',
    'Unit price (INR)',
    'Total (INR)',
    'Cost price (INR)',
    'Profit (INR)',
    'Status',
    'Note',
  ];
  const body = rows.map((r) => {
    const sku = r.product_id
      ? db.get('SELECT sku FROM products WHERE id = ?', r.product_id)?.sku || ''
      : '';
    return [
      r.id,
      r.sale_date,
      time.shopClock(r.sold_at, tz()),
      r.product_name,
      r.producer,
      sku,
      r.quantity,
      r.unit_price.toFixed(2),
      r.total.toFixed(2),
      (r.purchase_price * r.quantity).toFixed(2),
      (r.total - r.purchase_price * r.quantity).toFixed(2),
      r.cancelled ? 'Cancelled' : 'Completed',
      r.note,
    ];
  });
  const csv = toCsv(headers, body);
  const revenue = rows.filter((r) => !r.cancelled).reduce((s, r) => s + r.total, 0);
  return {
    filename: `sales-${from}-to-${to}.csv`,
    content: csv,
    rows: rows.length,
    revenue: round2(revenue),
    from,
    to,
  };
}

function productsCsv() {
  const rows = db.all('SELECT * FROM products ORDER BY sku');
  const headers = [
    'SKU',
    'Product',
    'Producer',
    'Purchase price (INR)',
    'Selling price (INR)',
    'Stock',
    'Min stock alert',
    'Stock status',
    'Stock value (INR)',
    'Description',
    'Added',
  ];
  const body = rows.map((p) => [
    p.sku,
    p.name,
    p.producer,
    p.purchase_price.toFixed(2),
    p.selling_price.toFixed(2),
    p.stock,
    p.min_stock,
    p.stock <= 0 ? 'Out of stock' : p.stock < p.min_stock ? 'Low stock' : 'In stock',
    (p.stock * p.purchase_price).toFixed(2),
    p.description,
    p.added_at,
  ]);
  return { filename: 'products.csv', content: toCsv(headers, body), rows: rows.length };
}

function stockHistoryCsv(query = {}) {
  const { from, to } = resolveRange(query);
  const rows = db.all(
    `SELECT * FROM stock_movements WHERE moved_date >= ? AND moved_date <= ? ORDER BY moved_at DESC, id DESC`,
    from,
    to,
  );
  const headers = [
    'Movement ID',
    'Date',
    'Time',
    'Product',
    'Activity',
    'Previous stock',
    'Added',
    'Sold',
    'Updated stock',
    'Note',
    'By',
  ];
  const body = rows.map((r) => [
    r.id,
    r.moved_date,
    time.shopClock(r.moved_at, tz()),
    r.product_name,
    r.type,
    r.prev_stock,
    r.added,
    r.sold,
    r.new_stock,
    r.note,
    r.created_by,
  ]);
  return { filename: `stock-history-${from}-to-${to}.csv`, content: toCsv(headers, body), rows: rows.length };
}

function alertsCsv() {
  const rows = db.all('SELECT * FROM low_stock_alerts ORDER BY created_at DESC LIMIT 5000');
  const headers = [
    'Alert ID',
    'Created',
    'Product',
    'Producer',
    'Remaining stock',
    'Threshold',
    'Channel',
    'Sent to',
    'Status',
    'Provider message id',
    'Error',
    'Test',
  ];
  const body = rows.map((r) => [
    r.created_at,
    r.created_at,
    r.product_name,
    r.producer,
    r.remaining_stock,
    r.threshold,
    r.channel,
    r.phone,
    r.status,
    r.provider_message_id,
    r.error,
    r.is_test ? 'yes' : 'no',
  ]);
  return { filename: 'low-stock-alerts.csv', content: toCsv(headers, body), rows: rows.length };
}

/** Revenue by date, top products, margins and stock valuation for Reports. */
function report(query = {}) {
  const { from, to, label } = resolveRange(query);
  const dayRows = db.all(
    `SELECT sale_date AS date, COUNT(*) AS transactions, SUM(quantity) AS quantity,
            SUM(total) AS revenue, SUM(total - purchase_price*quantity) AS profit
       FROM sales WHERE sale_date >= ? AND sale_date <= ? AND cancelled = 0
      GROUP BY sale_date ORDER BY sale_date`,
    from,
    to,
  );

  const totals = dayRows.reduce(
    (acc, r) => ({
      revenue: acc.revenue + r.revenue,
      profit: acc.profit + r.profit,
      quantity: acc.quantity + r.quantity,
      transactions: acc.transactions + r.transactions,
    }),
    { revenue: 0, profit: 0, quantity: 0, transactions: 0 },
  );

  const byDayMap = new Map(dayRows.map((r) => [r.date, r]));
  const series = time.dayRange(from, to).map((date) => {
    const row = byDayMap.get(date);
    return {
      date,
      revenue: round2(row?.revenue || 0),
      profit: round2(row?.profit || 0),
      quantity: row?.quantity || 0,
      transactions: row?.transactions || 0,
    };
  });

  const topProducts = db
    .all(
      `SELECT product_name AS name, producer, SUM(quantity) AS quantity, SUM(total) AS revenue,
              SUM(total - purchase_price*quantity) AS profit
         FROM sales WHERE sale_date >= ? AND sale_date <= ? AND cancelled = 0
        GROUP BY product_name ORDER BY revenue DESC LIMIT 10`,
      from,
      to,
    )
    .map((r) => ({ ...r, revenue: round2(r.revenue), profit: round2(r.profit) }));

  const slowMovers = db
    .all(
      `SELECT p.id, p.name, p.sku, p.stock, p.min_stock, p.purchase_price,
              COALESCE((SELECT SUM(quantity) FROM sales s WHERE s.product_id = p.id AND s.cancelled = 0
                         AND s.sale_date >= ? AND s.sale_date <= ?), 0) AS sold
         FROM products p ORDER BY sold ASC, p.stock DESC LIMIT 8`,
      from,
      to,
    )
    .map((r) => ({
      ...r,
      value: round2(r.stock * r.purchase_price),
      isLow: r.stock < r.min_stock,
    }));

  const valuation = db.get(
    `SELECT COUNT(*) AS products, COALESCE(SUM(stock),0) AS units,
            COALESCE(SUM(stock*purchase_price),0) AS cost_value,
            COALESCE(SUM(stock*selling_price),0) AS retail_value
       FROM products`,
  );

  const cancelled = db.get(
    `SELECT COUNT(*) AS n, COALESCE(SUM(total),0) AS value FROM sales
      WHERE sale_date >= ? AND sale_date <= ? AND cancelled = 1`,
    from,
    to,
  );

  return {
    range: { from, to, label },
    totals: {
      revenue: round2(totals.revenue),
      profit: round2(totals.profit),
      quantity: totals.quantity,
      transactions: totals.transactions,
      avgSale: totals.transactions ? round2(totals.revenue / totals.transactions) : 0,
      marginPercent: totals.revenue ? round2((totals.profit / totals.revenue) * 100) : 0,
    },
    series,
    topProducts,
    slowMovers,
    valuation: {
      products: valuation.products,
      units: valuation.units,
      costValue: round2(valuation.cost_value),
      retailValue: round2(valuation.retail_value),
      potentialProfit: round2(valuation.retail_value - valuation.cost_value),
    },
    cancelled: { count: cancelled.n, value: round2(cancelled.value) },
    generatedAt: new Date().toISOString(),
  };
}

/** Storage health figures shown in Settings. */
function storageBreakdown() {
  const rows = db.all('SELECT storage_key, size FROM product_photos');
  const totalBytes = rows.reduce((s, r) => s + (r.size || 0), 0);
  return {
    photos: rows.length,
    totalBytes,
    localOnly: rows.filter((r) => !/^https?:/.test(storage.publicUrl(r.storage_key))).length,
  };
}

module.exports = {
  csvCell,
  toCsv,
  salesCsv,
  productsCsv,
  stockHistoryCsv,
  alertsCsv,
  report,
  resolveRange,
  storageBreakdown,
};
