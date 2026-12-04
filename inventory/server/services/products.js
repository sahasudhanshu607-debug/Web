'use strict';

const db = require('../db');
const storage = require('./storage');
const notify = require('./notifications');
const { HttpError, bad, notFound, conflict, text, number, integer } = require('../lib/validate');
const time = require('../lib/time');

/* ------------------------------- helpers -------------------------------- */

function photoRow(row) {
  return {
    id: row.id,
    key: row.storage_key,
    url: storage.publicUrl(row.storage_key),
    mime: row.mime,
    size: row.size,
    name: row.original_name,
    sortOrder: row.sort_order,
    createdAt: row.created_at,
  };
}

function serialize(row, photos, settings) {
  const list = (photos || []).map(photoRow);
  const threshold = settings?.['shop']?.default_min_stock ?? 12;
  void threshold;
  const isLow = row.stock < row.min_stock;
  const out = row.stock <= 0;
  return {
    id: row.id,
    sku: row.sku,
    name: row.name,
    producer: row.producer,
    description: row.description,
    purchasePrice: row.purchase_price,
    sellingPrice: row.selling_price,
    stock: row.stock,
    minStock: row.min_stock,
    alertActive: Boolean(row.alert_active),
    addedAt: row.added_at,
    updatedAt: row.updated_at,
    photos: list,
    photo: list[0]?.url || null,
    photoKey: list[0]?.key || null,
    isLow,
    isOut: out,
    stockStatus: out ? 'out' : isLow ? 'low' : 'ok',
    stockValue: round2(row.stock * row.purchase_price),
    retailValue: round2(row.stock * row.selling_price),
    margin: round2(row.selling_price - row.purchase_price),
    marginPercent:
      row.purchase_price > 0 ? round2(((row.selling_price - row.purchase_price) / row.purchase_price) * 100) : null,
  };
}

function round2(n) {
  return Math.round(Number(n || 0) * 100) / 100;
}

async function photosFor(productId) {
  return await db.all(
    'SELECT * FROM product_photos WHERE product_id = ? ORDER BY sort_order ASC, id ASC',
    productId,
  );
}

async function photosForMany(ids) {
  if (!ids.length) return new Map();
  const placeholders = ids.map(() => '?').join(',');
  const rows = await db.all(
    `SELECT * FROM product_photos WHERE product_id IN (${placeholders}) ORDER BY sort_order ASC, id ASC`,
    ...ids,
  );
  const map = new Map();
  for (const row of rows) {
    if (!map.has(row.product_id)) map.set(row.product_id, []);
    map.get(row.product_id).push(row);
  }
  return map;
}

async function getProduct(id) {
  const row = await db.get('SELECT * FROM products WHERE id = ?', id);
  if (!row) throw notFound('Product');
  return serialize(row, await photosFor(id), await db.getSettings());
}

async function listProducts(query = {}) {
  const settings = await db.getSettings();
  const where = [];
  const params = [];

  const q = String(query.q || '').trim();
  if (q) {
    where.push('(p.name ILIKE ? OR p.producer ILIKE ? OR p.sku ILIKE ?)');
    const like = `%${q}%`;
    params.push(like, like, like);
  }
  if (query.producer) {
    where.push('p.producer ILIKE ?');
    params.push(`%${query.producer}%`);
  }

  const filter = String(query.filter || 'all');
  if (filter === 'low') where.push('p.stock < p.min_stock');
  else if (filter === 'out') where.push('p.stock <= 0');
  else if (filter === 'available') where.push('p.stock >= p.min_stock');
  else if (filter === 'alerted') where.push('p.alert_active = 1');

  if (query.category) {
    // reserved for future categories — accepted but ignored when unknown
    where.push('0');
  }

  const sorts = {
    newest: 'p.added_at DESC, p.id DESC',
    oldest: 'p.added_at ASC, p.id ASC',
    stock_desc: 'p.stock DESC, p.name ASC',
    stock_asc: 'p.stock ASC, p.name ASC',
    name_asc: 'p.name ASC',
    name_desc: 'p.name DESC',
    price_desc: 'p.selling_price DESC',
    price_asc: 'p.selling_price ASC',
    updated: 'p.updated_at DESC',
  };
  const orderBy = sorts[String(query.sort || 'newest')] || sorts.newest;

  const limit = Math.min(Math.max(Number(query.limit) || 200, 1), 1000);
  const offset = Math.max(Number(query.offset) || 0, 0);
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const rows = await db.all(
    `SELECT p.* FROM products p ${whereSql} ORDER BY ${orderBy} LIMIT ? OFFSET ?`,
    ...params,
    limit,
    offset,
  );
  const totalRow = await db.get(`SELECT COUNT(*) AS n FROM products p ${whereSql}`, ...params);
  const total = Number(totalRow.n);
  const photoMap = await photosForMany(rows.map((r) => r.id));
  const producers = (
    await db.all("SELECT DISTINCT producer FROM products WHERE producer != '' ORDER BY producer")
  ).map((r) => r.producer);

  return {
    items: rows.map((row) => serialize(row, photoMap.get(row.id) || [], settings)),
    total,
    producers,
    limit,
    offset,
  };
}

async function suggestSku() {
  const last = await db.get("SELECT id FROM products WHERE id = (SELECT MAX(id) FROM products)");
  return `SKU-${String((last?.id || 0) + 1).padStart(4, '0')}`;
}

async function normaliseProductInput(body, existing = null) {
  const settings = await db.getSettings();
  const defaultMin = settings['shop']?.default_min_stock ?? 12;
  return {
    name: text(body.name ?? existing?.name, 'Product name', { required: true, max: 160 }),
    producer: text(body.producer ?? existing?.producer, 'Producer / manufacturer', { max: 160 }),
    description: text(body.description ?? existing?.description ?? '', 'Description', { max: 4000 }),
    purchasePrice: number(body.purchasePrice ?? existing?.purchase_price, 'Purchase price', { min: 0, max: 1e9 }),
    sellingPrice: number(body.sellingPrice ?? existing?.selling_price, 'Selling price', { min: 0, max: 1e9 }),
    stock: integer(body.stock ?? existing?.stock, 'Opening stock', { min: 0, max: 1e7, fallback: 0 }),
    minStock: integer(body.minStock ?? existing?.min_stock, 'Minimum stock alert', {
      min: 0,
      max: 1e6,
      fallback: defaultMin,
    }),
  };
}

async function createProduct(body, photos = []) {
  const input = await normaliseProductInput(body);
  if (!input.name) throw bad('Product name is required');

  const now = db.nowIso();
  let productId;
  await db.transaction(async () => {
    const info = await db.run(
      `INSERT INTO products (sku, name, producer, description, purchase_price, selling_price, stock, min_stock, added_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      `TMP-${Date.now()}`,
      input.name,
      input.producer,
      input.description,
      input.purchasePrice,
      input.sellingPrice,
      input.stock,
      input.minStock,
      now,
      now,
    );
    productId = Number(info.lastInsertRowid);
    await db.run(
      'UPDATE products SET sku = ?, added_at = ? WHERE id = ?',
      `SKU-${String(productId).padStart(4, '0')}`,
      body.addedAt ? new Date(body.addedAt).toISOString() : now,
      productId,
    );
    if (input.stock > 0) {
      await db.run(
        `INSERT INTO stock_movements (product_id, product_name, type, prev_stock, added, sold, new_stock, note, moved_at, moved_date)
         VALUES (?, ?, 'opening', 0, ?, 0, ?, 'Opening stock', ?, ?)`,
        productId,
        input.name,
        input.stock,
        input.stock,
        now,
        time.shopDate(new Date(now), await db.getSetting('shop.timezone') || time.DEFAULT_TZ),
      );
    }
  });

  if (photos.length) await attachPhotos(productId, photos);
  const product = await getProduct(productId);
  // Adding a product already below threshold should alert immediately.
  await notify.evaluateProduct(productId, { reason: 'product created' }).catch((error) => {
    console.error('[alerts] evaluation failed', error.message);
  });
  return product;
}

async function attachPhotos(productId, files) {
  const existing = Number((await db.get('SELECT COUNT(*) AS n FROM product_photos WHERE product_id = ?', productId)).n);
  const max = Math.max(0, 8 - existing);
  const use = files.slice(0, max);
  let order = existing;
  const saved = [];
  for (const file of use) {
    const stored = await storage.save(file.buffer, { originalName: file.originalname, mime: file.mimetype });
    const info = await db.run(
      `INSERT INTO product_photos (product_id, storage_key, url, mime, size, original_name, sort_order, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      productId,
      stored.key,
      stored.url,
      file.mimetype || 'image/jpeg',
      file.size || file.buffer.length,
      file.originalname || '',
      order,
      db.nowIso(),
    );
    saved.push(Number(info.lastInsertRowid));
    order += 1;
  }
  return saved;
}

async function updateProduct(id, body, newPhotos = []) {
  const row = await db.get('SELECT * FROM products WHERE id = ?', id);
  if (!row) throw notFound('Product');
  const input = await normaliseProductInput(body, row);
  const now = db.nowIso();

  const removeIds = (Array.isArray(body.removePhotoIds)
    ? body.removePhotoIds
    : String(body.removePhotoIds || '')
        .split(',')
        .filter(Boolean)
  )
    .map(Number)
    .filter((n) => Number.isInteger(n) && n > 0);

  if (removeIds.length) {
    const placeholders = removeIds.map(() => '?').join(',');
    const owned = await db.all(
      `SELECT id, storage_key FROM product_photos WHERE product_id = ? AND id IN (${placeholders})`,
      id,
      ...removeIds,
    );
    for (const photo of owned) {
      await db.run('DELETE FROM product_photos WHERE id = ?', photo.id);
      // Keep files referenced by historical sales receipts; otherwise clean up.
      const used = await db.get('SELECT id FROM sales WHERE photo_key = ? LIMIT 1', photo.storage_key);
      if (!used) await storage.remove(photo.storage_key);
    }
  }

  await db.run(
    `UPDATE products SET name = ?, producer = ?, description = ?, purchase_price = ?, selling_price = ?,
       min_stock = ?, updated_at = ? WHERE id = ?`,
    input.name,
    input.producer,
    input.description,
    input.purchasePrice,
    input.sellingPrice,
    input.minStock,
    now,
    id,
  );

  if (newPhotos.length) await attachPhotos(id, newPhotos);

  // Stock is changed through stock operations, but allow an explicit correction here.
  if (body.stock !== undefined && body.stock !== '' && Number(body.stock) !== row.stock) {
    const target = integer(body.stock, 'Stock quantity', { min: 0, max: 1e7 });
    await applyStockChange(id, {
      target,
      type: 'adjustment',
      note: body.stockNote || 'Stock corrected while editing product',
      actor: body.actor || '',
    });
  }

  // Editing the threshold can push an existing product into the low-stock state.
  await notify.evaluateProduct(id, { reason: 'product updated' }).catch((error) => {
    console.error('[alerts] evaluation failed', error.message);
  });
  return await getProduct(id);
}

/**
 * Central stock mutation used by stock management. Always writes a movement
 * row inside the same transaction, then re-evaluates low-stock alerts.
 */
async function applyStockChange(productId, { target, add, type = 'adjustment', note = '', actor = '', movedAt = null }) {
  const row = await db.get('SELECT * FROM products WHERE id = ?', productId);
  if (!row) throw notFound('Product');

  const prev = row.stock;
  const next = target !== undefined && target !== null ? target : prev + Number(add || 0);
  if (!Number.isInteger(next) || next < 0) throw bad('Updated stock must be a whole number of 0 or more');
  if (next === prev) throw bad('Stock quantity is unchanged');
  const added = Math.max(next - prev, 0);
  const removed = Math.max(prev - next, 0);
  const at = movedAt || db.nowIso();
  const tz = await db.getSetting('shop.timezone') || time.DEFAULT_TZ;

  await db.transaction(async () => {
    await db.run('UPDATE products SET stock = ?, updated_at = ? WHERE id = ?', next, db.nowIso(), productId);
    await db.run(
      `INSERT INTO stock_movements
        (product_id, product_name, type, prev_stock, added, sold, new_stock, note, moved_at, moved_date, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      productId,
      row.name,
      type,
      prev,
      added,
      removed,
      next,
      String(note || '').slice(0, 500),
      at,
      time.shopDate(at, tz),
      String(actor || '').slice(0, 120),
    );
  });

  return { prev, next, added, removed };
}

async function addStock(productId, { quantity, note, actor }) {
  const qty = integer(quantity, 'Quantity to add', { min: 1, max: 1e6 });
  const result = await applyStockChange(productId, { add: qty, type: 'stock_in', note, actor });
  await notify.evaluateProduct(productId, { reason: 'stock added' }).catch((e) => console.error(e.message));
  return { ...(await getProduct(productId)), change: result };
}

async function correctStock(productId, { target, note, actor }) {
  const next = integer(target, 'New stock quantity', { min: 0, max: 1e7 });
  const result = await applyStockChange(productId, { target: next, type: 'adjustment', note, actor });
  await notify.evaluateProduct(productId, { reason: 'stock adjusted' }).catch((e) => console.error(e.message));
  return { ...(await getProduct(productId)), change: result };
}

async function deleteProduct(productId, { confirmName, actor = '' }) {
  const row = await db.get('SELECT * FROM products WHERE id = ?', productId);
  if (!row) throw notFound('Product');
  const provided = String(confirmName || '').trim().toLowerCase();
  if (provided && provided !== row.name.trim().toLowerCase()) {
    throw bad('The product name you typed does not match. Nothing was deleted.');
  }
  if (!provided) throw bad('Type the product name to confirm removal.');

  const salesCount = Number((await db.get('SELECT COUNT(*) AS n FROM sales WHERE product_id = ?', productId)).n);

  await db.transaction(async () => {
    // Photo files stay on disk so old sale receipts keep their pictures.
    await db.run('UPDATE sales SET product_id = NULL WHERE product_id = ?', productId);
    await db.run('UPDATE stock_movements SET product_id = NULL WHERE product_id = ?', productId);
    await db.run('UPDATE low_stock_alerts SET product_id = NULL WHERE product_id = ?', productId);
    await db.run('DELETE FROM products WHERE id = ?', productId);
  });

  void actor;
  return { deleted: true, id: productId, name: row.name, historicalSalesKept: salesCount };
}

async function setMinStock(productId, minStock) {
  const next = integer(minStock, 'Minimum stock alert', { min: 0, max: 1e6 });
  const row = await db.get('SELECT id FROM products WHERE id = ?', productId);
  if (!row) throw notFound('Product');
  await db.run('UPDATE products SET min_stock = ?, updated_at = ? WHERE id = ?', next, db.nowIso(), productId);
  await notify.evaluateProduct(productId, { reason: 'threshold changed' }).catch(() => {});
  return await getProduct(productId);
}

async function stats() {
  const tz = await db.getSetting('shop.timezone') || time.DEFAULT_TZ;
  const today = time.shopDate(new Date(), tz);
  const totals = await db.get(
    `SELECT COUNT(*) AS products,
            COALESCE(SUM(stock), 0) AS stock,
            COALESCE(SUM(stock * purchase_price), 0) AS stock_value,
            COALESCE(SUM(stock * selling_price), 0) AS retail_value,
            COALESCE(SUM(CASE WHEN stock > 0 AND stock < min_stock THEN 1 ELSE 0 END), 0) AS low,
            COALESCE(SUM(CASE WHEN stock <= 0 THEN 1 ELSE 0 END), 0) AS out
       FROM products`,
  );
  const todays = await db.get(
    `SELECT COUNT(*) AS sales, COALESCE(SUM(quantity), 0) AS qty, COALESCE(SUM(total), 0) AS revenue
       FROM sales WHERE sale_date = ? AND cancelled = 0`,
    today,
  );
  const salesCount = Number((await db.get('SELECT COUNT(*) AS n FROM sales WHERE cancelled = 0')).n);
  const lastMovement = await db.get('SELECT MAX(updated_at) AS at FROM products');
  return {
    products: totals.products,
    stock: totals.stock,
    stockValue: round2(totals.stock_value),
    retailValue: round2(totals.retail_value),
    lowStock: totals.low,
    outOfStock: totals.out,
    today,
    todaySales: round2(todays.revenue),
    todaySoldQty: todays.qty,
    todayTransactions: todays.sales,
    totalSales: salesCount,
    lastUpdated: lastMovement?.at || null,
    alertsSent: Number((await db.get("SELECT COUNT(*) AS n FROM low_stock_alerts WHERE status = 'sent'")).n),
    alertsFailed: Number((await db.get("SELECT COUNT(*) AS n FROM low_stock_alerts WHERE status = 'failed'")).n),
  };
}

module.exports = {
  serialize,
  photoRow,
  photosFor,
  photosForMany,
  getProduct,
  listProducts,
  createProduct,
  updateProduct,
  attachPhotos,
  applyStockChange,
  addStock,
  correctStock,
  deleteProduct,
  setMinStock,
  stats,
  suggestSku,
  round2,
  HttpError,
  conflict,
};
