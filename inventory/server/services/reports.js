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

async function tz() {
  return (await db.getSetting('shop.timezone')) || time.DEFAULT_TZ;
}

async function resolveRange(query = {}) {
  const today = time.shopDate(new Date(), await tz());
  if (query.date) {
    return { from: query.date, to: query.date, label: query.date };
  }
  const from = query.from || time.addDays(today, -29);
  const to = query.to || today;
  return { from, to, label: from === to ? from : `${from} to ${to}` };
}

async function salesCsv(query = {}) {
  const { from, to } = await resolveRange(query);
  const rows = await db.all(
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
  const skus = new Map(
    (await db.all('SELECT id, sku FROM products')).map((p) => [p.id, p.sku]),
  );
  const clock = await tz();
  const body = rows.map((r) => {
    const sku = r.product_id ? skus.get(r.product_id) || '' : '';
    return [
      r.id,
      r.sale_date,
      time.shopClock(r.sold_at, clock),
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

async function productsCsv() {
  const rows = await db.all('SELECT * FROM products ORDER BY sku');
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

async function stockHistoryCsv(query = {}) {
  const { from, to } = await resolveRange(query);
  const rows = await db.all(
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
  const clock = await tz();
  const body = rows.map((r) => [
    r.id,
    r.moved_date,
    time.shopClock(r.moved_at, clock),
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

async function lowStockCsv() {
  const rows = await db.all(
    `SELECT sku, name, producer, stock, min_stock, purchase_price, selling_price, updated_at
       FROM products WHERE stock < min_stock ORDER BY (min_stock - stock) DESC, name ASC`,
  );
  const headers = [
    'SKU',
    'Product',
    'Producer',
    'Stock',
    'Min stock',
    'Units short',
    'Purchase price (INR)',
    'Selling price (INR)',
    'Stock value (INR)',
    'Last updated',
  ];
  const body = rows.map((r) => [
    r.sku,
    r.name,
    r.producer,
    r.stock,
    r.min_stock,
    Math.max(r.min_stock - r.stock, 0),
    Number(r.purchase_price).toFixed(2),
    Number(r.selling_price).toFixed(2),
    (r.stock * r.purchase_price).toFixed(2),
    r.updated_at,
  ]);
  return { filename: 'low-stock.csv', content: toCsv(headers, body), rows: rows.length };
}

/** Revenue by date, top products, margins and stock valuation for Reports. */
async function report(query = {}) {
  const { from, to, label } = await resolveRange(query);
  const dayRows = await db.all(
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

  const topProducts = (
    await db.all(
      `SELECT product_name AS name, producer, SUM(quantity) AS quantity, SUM(total) AS revenue,
              SUM(total - purchase_price*quantity) AS profit
         FROM sales WHERE sale_date >= ? AND sale_date <= ? AND cancelled = 0
        GROUP BY product_name ORDER BY revenue DESC LIMIT 10`,
      from,
      to,
    )
  ).map((r) => ({ ...r, revenue: round2(r.revenue), profit: round2(r.profit) }));

  // Units sold per product in the range, joined once (portable across engines).
  const soldRows = await db.all(
    `SELECT product_id, COALESCE(SUM(quantity), 0) AS sold
       FROM sales
      WHERE cancelled = 0 AND sale_date >= ? AND sale_date <= ? AND product_id IS NOT NULL
      GROUP BY product_id`,
    from,
    to,
  );
  const soldByProduct = new Map(soldRows.map((r) => [Number(r.product_id), Number(r.sold)]));
  const allProducts = await db.all(
    'SELECT id, name, sku, stock, min_stock, purchase_price FROM products',
  );
  const slowMovers = allProducts
    .map((r) => ({
      ...r,
      sold: soldByProduct.get(Number(r.id)) || 0,
      value: round2(r.stock * r.purchase_price),
      isLow: r.stock < r.min_stock,
    }))
    .sort((a, b) => a.sold - b.sold || b.stock - a.stock)
    .slice(0, 8);

  const valuation = await db.get(
    `SELECT COUNT(*) AS products, COALESCE(SUM(stock),0) AS units,
            COALESCE(SUM(stock*purchase_price),0) AS cost_value,
            COALESCE(SUM(stock*selling_price),0) AS retail_value
       FROM products`,
  );

  const cancelled = await db.get(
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
    cancelled: { count: Number(cancelled.n), value: round2(cancelled.value) },
    generatedAt: new Date().toISOString(),
  };
}

/** Storage health figures shown in Settings. */
async function storageBreakdown() {
  const rows = await db.all('SELECT storage_key, size FROM product_photos');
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
  lowStockCsv,
  report,
  resolveRange,
  storageBreakdown,
};
