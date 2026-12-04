'use strict';

const db = require('../db');
const storage = require('./storage');
const notify = require('./notifications');
const { bad, notFound, conflict, text, number, integer } = require('../lib/validate');
const time = require('../lib/time');
const { round2 } = require('./products');

const MAX_LIMIT = 1000;

function serializeSale(row, tz) {
  return {
    id: row.id,
    productId: row.product_id,
    productName: row.product_name,
    producer: row.producer,
    photo: row.photo_key ? storage.publicUrl(row.photo_key) : null,
    quantity: row.quantity,
    unitPrice: row.unit_price,
    total: row.total,
    purchasePrice: row.purchase_price,
    profit: round2(row.total - row.purchase_price * row.quantity),
    note: row.note,
    soldAt: row.sold_at,
    saleDate: row.sale_date,
    cancelled: Boolean(row.cancelled),
    cancelledAt: row.cancelled_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    time: time.shopTime(row.sold_at, tz || time.DEFAULT_TZ),
  };
}

/** Serialises sale rows; the shop time zone is read once per batch. */
async function hydrate(rows) {
  if (!rows.length) return [];
  const tz = (await db.getSetting('shop.timezone')) || time.DEFAULT_TZ;
  return rows.map((row) => serializeSale(row, tz));
}

async function getSale(id) {
  const row = await db.get('SELECT * FROM sales WHERE id = ?', id);
  if (!row) throw notFound('Sale');
  const tz = (await db.getSetting('shop.timezone')) || time.DEFAULT_TZ;
  return serializeSale(row, tz);
}

/* -------------------------------- create -------------------------------- */

async function createSale(body, { req, actor = '' } = {}) {
  const productId = integer(body.productId, 'Product', { min: 1 });
  const quantity = integer(body.quantity, 'Quantity', { min: 1, max: 1e6 });
  const product = await db.get('SELECT * FROM products WHERE id = ?', productId);
  if (!product) throw notFound('Product');

  const unitPrice =
    body.unitPrice === undefined || body.unitPrice === null || body.unitPrice === ''
      ? product.selling_price
      : number(body.unitPrice, 'Selling price', { min: 0, max: 1e9 });
  const note = text(body.note, 'Note', { max: 500 });
  const tz = await db.getSetting('shop.timezone') || time.DEFAULT_TZ;

  if (quantity > product.stock) {
    throw conflict(
      product.stock === 0
        ? `${product.name} is out of stock. Restock it before selling.`
        : `Only ${product.stock} piece${product.stock === 1 ? '' : 's'} of ${product.name} are in stock.`,
      { available: product.stock, requested: quantity },
    );
  }

  const soldAt = body.soldAt ? new Date(body.soldAt) : new Date();
  if (Number.isNaN(soldAt.getTime())) throw bad('Sale date/time is invalid');
  const total = round2(quantity * unitPrice);
  const now = db.nowIso();
  const photo = await db.get(
    'SELECT storage_key FROM product_photos WHERE product_id = ? ORDER BY sort_order ASC, id ASC LIMIT 1',
    productId,
  );
  let saleId;

  await db.transaction(async () => {
    const fresh = await db.get('SELECT stock FROM products WHERE id = ?', productId);
    if (fresh.stock < quantity) {
      throw conflict(`Only ${fresh.stock} in stock right now. Refresh and try again.`, {
        available: fresh.stock,
        requested: quantity,
      });
    }
    const info = await db.run(
      `INSERT INTO sales
        (product_id, product_name, producer, photo_key, quantity, unit_price, total, purchase_price,
         note, sold_at, sale_date, cancelled, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      product.id,
      product.name,
      product.producer,
      photo?.storage_key || null,
      quantity,
      unitPrice,
      total,
      product.purchase_price,
      note,
      soldAt.toISOString(),
      time.shopDate(soldAt, tz),
      now,
      now,
    );
    saleId = Number(info.lastInsertRowid);

    const prev = fresh.stock;
    await db.run('UPDATE products SET stock = ?, updated_at = ? WHERE id = ?', prev - quantity, now, productId);
    await db.run(
      `INSERT INTO stock_movements
        (product_id, product_name, type, prev_stock, added, sold, new_stock, note, sale_id, moved_at, moved_date, created_by)
       VALUES (?, ?, 'sale', ?, 0, ?, ?, ?, ?, ?, ?, ?)`,
      product.id,
      product.name,
      prev,
      quantity,
      prev - quantity,
      note || `Sold ${quantity} × ${product.name}`,
      saleId,
      soldAt.toISOString(),
      time.shopDate(soldAt, tz),
      actor,
    );
  });

  const sale = await getSale(saleId);
  const alert = await notify
    .evaluateProduct(productId, { req, reason: 'sale' })
    .catch((error) => ({ skipped: 'error', error: error.message }));
  const after = await db.get('SELECT stock FROM products WHERE id = ?', productId);
  return { sale, stock: after?.stock ?? null, alert };
}

/* --------------------------------- update -------------------------------- */

async function updateSale(id, body, { req, actor = '' } = {}) {
  const row = await db.get('SELECT * FROM sales WHERE id = ?', id);
  if (!row) throw notFound('Sale');
  if (row.cancelled) throw conflict('This sale was cancelled. Restore it first to edit it.');
  if (!row.product_id) throw conflict('The product for this sale no longer exists, so it cannot be edited.');

  const product = await db.get('SELECT * FROM products WHERE id = ?', row.product_id);
  if (!product) throw conflict('The product for this sale no longer exists.');

  const quantity = integer(body.quantity ?? row.quantity, 'Quantity', { min: 1, max: 1e6 });
  const unitPrice = number(body.unitPrice ?? row.unit_price, 'Selling price', { min: 0, max: 1e9 });
  const note = text(body.note ?? row.note, 'Note', { max: 500 });
  const delta = quantity - row.quantity; // >0 means more sold, stock must cover it
  const tz = await db.getSetting('shop.timezone') || time.DEFAULT_TZ;
  const total = round2(quantity * unitPrice);
  const now = db.nowIso();

  if (delta > 0 && delta > product.stock) {
    throw conflict(
      `Only ${product.stock} extra piece${product.stock === 1 ? '' : 's'} available. Increase stock or reduce the quantity.`,
      { available: product.stock, extraNeeded: delta },
    );
  }

  await db.transaction(async () => {
    const fresh = await db.get('SELECT stock FROM products WHERE id = ?', row.product_id);
    if (delta > 0 && fresh.stock < delta) {
      throw conflict(`Only ${fresh.stock} extra in stock. Refresh and try again.`);
    }
    if (delta !== 0) {
      const prev = fresh.stock;
      const next = prev - delta;
      await db.run('UPDATE products SET stock = ?, updated_at = ? WHERE id = ?', next, now, row.product_id);
      await db.run(
        `INSERT INTO stock_movements
          (product_id, product_name, type, prev_stock, added, sold, new_stock, note, sale_id, moved_at, moved_date, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        row.product_id,
        row.product_name,
        delta > 0 ? 'sale_edit' : 'sale_edit_return',
        prev,
        delta < 0 ? Math.abs(delta) : 0,
        delta > 0 ? delta : 0,
        next,
        `Sale #${id} edited: ${row.quantity} → ${quantity} pcs`,
        id,
        now,
        time.shopDate(new Date(), tz),
        actor,
      );
    }
    await db.run(
      'UPDATE sales SET quantity = ?, unit_price = ?, total = ?, note = ?, updated_at = ? WHERE id = ?',
      quantity,
      unitPrice,
      total,
      note,
      now,
      id,
    );
  });

  const sale = await getSale(id);
  const alert = await notify
    .evaluateProduct(row.product_id, { req, reason: 'sale edited' })
    .catch((error) => ({ skipped: 'error', error: error.message }));
  return { sale, alert };
}

/* --------------------------------- cancel -------------------------------- */

async function cancelSale(id, { req, actor = '', reason = '' } = {}) {
  const row = await db.get('SELECT * FROM sales WHERE id = ?', id);
  if (!row) throw notFound('Sale');
  if (row.cancelled) throw conflict('This sale is already cancelled.');
  const tz = await db.getSetting('shop.timezone') || time.DEFAULT_TZ;
  const now = db.nowIso();

  await db.transaction(async () => {
    if (row.product_id) {
      const product = await db.get('SELECT * FROM products WHERE id = ?', row.product_id);
      if (product) {
        const prev = product.stock;
        const next = prev + row.quantity;
        await db.run('UPDATE products SET stock = ?, updated_at = ? WHERE id = ?', next, now, row.product_id);
        await db.run(
          `INSERT INTO stock_movements
            (product_id, product_name, type, prev_stock, added, sold, new_stock, note, sale_id, moved_at, moved_date, created_by)
           VALUES (?, ?, 'sale_cancelled', ?, ?, 0, ?, ?, ?, ?, ?, ?)`,
          row.product_id,
          row.product_name,
          prev,
          row.quantity,
          next,
          reason ? `Sale #${id} cancelled — ${reason}` : `Sale #${id} cancelled, stock returned`,
          id,
          now,
          time.shopDate(new Date(), tz),
          actor,
        );
      }
    }
    await db.run(
      'UPDATE sales SET cancelled = 1, cancelled_at = ?, updated_at = ? WHERE id = ?',
      now,
      now,
      id,
    );
  });

  const sale = await getSale(id);
  const alert = row.product_id
    ? await notify
        .evaluateProduct(row.product_id, { req, reason: 'sale cancelled' })
        .catch((error) => ({ skipped: 'error', error: error.message }))
    : { skipped: 'no_product' };
  return { sale, alert };
}

/** Restore a previously cancelled sale (re-deducts stock if available). */
async function restoreSale(id, { req, actor = '' } = {}) {
  const row = await db.get('SELECT * FROM sales WHERE id = ?', id);
  if (!row) throw notFound('Sale');
  if (!row.cancelled) throw conflict('This sale is not cancelled.');
  if (!row.product_id) throw conflict('The product for this sale no longer exists.');
  const product = await db.get('SELECT * FROM products WHERE id = ?', row.product_id);
  if (!product) throw conflict('The product for this sale no longer exists.');
  if (product.stock < row.quantity) {
    throw conflict(`Only ${product.stock} in stock — not enough to restore this ${row.quantity}-piece sale.`, {
      available: product.stock,
      requested: row.quantity,
    });
  }
  const tz = await db.getSetting('shop.timezone') || time.DEFAULT_TZ;
  const now = db.nowIso();

  await db.transaction(async () => {
    const prev = product.stock;
    const next = prev - row.quantity;
    await db.run('UPDATE products SET stock = ?, updated_at = ? WHERE id = ?', next, now, row.product_id);
    await db.run(
      `INSERT INTO stock_movements
        (product_id, product_name, type, prev_stock, added, sold, new_stock, note, sale_id, moved_at, moved_date, created_by)
       VALUES (?, ?, 'sale_restored', ?, 0, ?, ?, ?, ?, ?, ?, ?)`,
      row.product_id,
      row.product_name,
      prev,
      row.quantity,
      next,
      `Sale #${id} restored`,
      id,
      now,
      time.shopDate(new Date(), tz),
      actor,
    );
    await db.run('UPDATE sales SET cancelled = 0, cancelled_at = NULL, updated_at = ? WHERE id = ?', now, id);
  });

  const sale = await getSale(id);
  const alert = await notify
    .evaluateProduct(row.product_id, { req, reason: 'sale restored' })
    .catch((error) => ({ skipped: 'error', error: error.message }));
  return { sale, alert };
}

/* ------------------------------- querying ------------------------------- */

async function buildFilters(query) {
  const where = [];
  const params = [];
  const tz = await db.getSetting('shop.timezone') || time.DEFAULT_TZ;
  const today = time.shopDate(new Date(), tz);

  if (query.date) {
    if (!time.isValidDateString(query.date)) throw bad('Date must be in YYYY-MM-DD format');
    where.push('s.sale_date = ?');
    params.push(query.date);
  }
  if (query.from) {
    if (!time.isValidDateString(query.from)) throw bad('"from" must be in YYYY-MM-DD format');
    where.push('s.sale_date >= ?');
    params.push(query.from);
  }
  if (query.to) {
    if (!time.isValidDateString(query.to)) throw bad('"to" must be in YYYY-MM-DD format');
    where.push('s.sale_date <= ?');
    params.push(query.to);
  }
  if (query.q) {
    where.push('(s.product_name LIKE ? OR s.producer LIKE ?)');
    params.push(`%${String(query.q).trim()}%`, `%${String(query.q).trim()}%`);
  }
  if (query.productId) {
    where.push('s.product_id = ?');
    params.push(Number(query.productId));
  }
  if (String(query.status || 'all') === 'active') where.push('s.cancelled = 0');
  if (String(query.status || 'all') === 'cancelled') where.push('s.cancelled = 1');

  return { where, params, today };
}

async function listSales(query = {}) {
  const { where, params } = await buildFilters(query);
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const limit = Math.min(Math.max(Number(query.limit) || 100, 1), MAX_LIMIT);
  const offset = Math.max(Number(query.offset) || 0, 0);
  const rows = await db.all(
    `SELECT s.* FROM sales s ${whereSql} ORDER BY s.sold_at DESC, s.id DESC LIMIT ? OFFSET ?`,
    ...params,
    limit,
    offset,
  );
  const total = Number((await db.get(`SELECT COUNT(*) AS n FROM sales s ${whereSql}`, ...params)).n);
  return { items: await hydrate(rows), total, limit, offset };
}

async function summary(query = {}) {
  const { where, params, today } = await buildFilters({ ...query, status: query.status || "active" });
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const totals = await db.get(
    `SELECT COUNT(*) AS transactions,
            COALESCE(SUM(quantity), 0) AS quantity,
            COALESCE(SUM(total), 0) AS revenue,
            COALESCE(SUM(total - purchase_price * quantity), 0) AS profit
       FROM sales s ${whereSql}`,
    ...params,
  );

  const byDay = query.date
    ? []
    : (
        await db.all(
          `SELECT sale_date AS date, COUNT(*) AS transactions, COALESCE(SUM(quantity),0) AS quantity,
                  COALESCE(SUM(total),0) AS revenue
             FROM sales s ${whereSql}${whereSql ? ' AND' : 'WHERE'} s.cancelled = 0
            GROUP BY sale_date ORDER BY sale_date DESC LIMIT 60`,
          ...params,
        )
      ).map((r) => ({ ...r, revenue: round2(r.revenue) }));

  const top = (
    await db.all(
      `SELECT product_name AS name, COALESCE(SUM(quantity),0) AS quantity, COALESCE(SUM(total),0) AS revenue
         FROM sales s ${whereSql}${whereSql ? ' AND' : 'WHERE'} s.cancelled = 0
        GROUP BY product_name ORDER BY revenue DESC LIMIT 5`,
      ...params,
    )
  ).map((r) => ({ ...r, revenue: round2(r.revenue) }));

  const todayTotals = await db.get(
    `SELECT COUNT(*) AS transactions, COALESCE(SUM(quantity),0) AS quantity, COALESCE(SUM(total),0) AS revenue
       FROM sales WHERE sale_date = ? AND cancelled = 0`,
    today,
  );

  return {
    transactions: totals.transactions,
    quantity: totals.quantity,
    revenue: round2(totals.revenue),
    profit: round2(totals.profit),
    avgSale: totals.transactions ? round2(totals.revenue / totals.transactions) : 0,
    today: {
      date: today,
      transactions: todayTotals.transactions,
      quantity: todayTotals.quantity,
      revenue: round2(todayTotals.revenue),
    },
    byDay,
    topProducts: top,
  };
}

/** Group today's (or a filtered range's) sales by date for the register UI. */
async function dailyRegister(query = {}) {
  const tz = (await db.getSetting('shop.timezone')) || time.DEFAULT_TZ;
  const date = query.date || time.shopDate(new Date(), tz);
  const list = await listSales({ ...query, date, limit: query.limit || 500 });
  const sum = await summary({ date, q: query.q || '', productId: query.productId || '' });
  return { date, ...list, summary: sum };
}

async function productHistory(productId, query = {}) {
  const product = await db.get('SELECT * FROM products WHERE id = ?', productId);
  if (!product) throw notFound('Product');
  const sales = await listSales({ productId, from: query.from, to: query.to, limit: query.limit || 200 });
  const agg = await db.get(
    `SELECT COUNT(*) AS transactions, COALESCE(SUM(quantity),0) AS quantity,
            COALESCE(SUM(total),0) AS revenue
       FROM sales WHERE product_id = ? AND cancelled = 0`,
    productId,
  );
  const movements = await db.all(
    'SELECT * FROM stock_movements WHERE product_id = ? ORDER BY moved_at DESC, id DESC LIMIT 100',
    productId,
  );
  return {
    product: {
      id: product.id,
      name: product.name,
      sku: product.sku,
      producer: product.producer,
      stock: product.stock,
      minStock: product.min_stock,
      sellingPrice: product.selling_price,
      purchasePrice: product.purchase_price,
    },
    sales: sales.items,
    totals: { ...agg, revenue: round2(agg.revenue) },
    movements,
  };
}

async function todaySales(limit = 8) {
  const tz = await db.getSetting('shop.timezone') || time.DEFAULT_TZ;
  const today = time.shopDate(new Date(), tz);
  return await hydrate(
    await db.all(
      'SELECT * FROM sales WHERE sale_date = ? AND cancelled = 0 ORDER BY sold_at DESC, id DESC LIMIT ?',
      today,
      limit,
    ),
  );
}

async function recentSales(limit = 8) {
  return await hydrate(
    await db.all('SELECT * FROM sales WHERE cancelled = 0 ORDER BY sold_at DESC, id DESC LIMIT ?', Math.min(limit, 50)),
  );
}

async function salesForExport(query = {}) {
  const { where, params } = await buildFilters(query);
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  return await hydrate(
    await db.all(`SELECT s.* FROM sales s ${whereSql} ORDER BY s.sold_at DESC, s.id DESC LIMIT 50000`, ...params),
  );
}

module.exports = {
  createSale,
  updateSale,
  cancelSale,
  restoreSale,
  getSale,
  listSales,
  summary,
  dailyRegister,
  productHistory,
  todaySales,
  recentSales,
  salesForExport,
  serializeSale,
  round2,
};
