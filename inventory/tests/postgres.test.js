'use strict';

/**
 * Runs the real services against an in-memory Postgres (pg-mem) to prove the
 * Vercel/Supabase code path: placeholder rewriting, identity columns, integer
 * vs bigint parsing and every query shape used by the app.
 *
 * The development sandbox cannot reach *.supabase.co, so this suite is the
 * local gate for the Postgres dialect; `tests/ui.e2e.test.js` covers SQLite.
 */

const { test, describe, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const DATA_DIR = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'stockroom-pg-'));
process.env.DATA_DIR = DATA_DIR;
process.env.AUTO_BACKUP = '0';

const { newDb } = require('pg-mem');

let db;
let products;
let sales;
let stock;
let reports;
let notify;
let auth;

before(async () => {
  const memory = newDb({ autoCreateForeignKeyIndices: true });
  const adapter = memory.adapters.createPg();
  globalThis.__stockroomPool = new adapter.Pool();
  process.env.DATABASE_URL = 'postgres://unit-test/stockroom';

  await globalThis.__stockroomPool.query(
    fs.readFileSync(path.join(__dirname, '..', 'server', 'db', 'schema.postgres.sql'), 'utf8'),
  );

  db = require('../server/db');
  products = require('../server/services/products');
  sales = require('../server/services/sales');
  stock = require('../server/services/stock');
  reports = require('../server/services/reports');
  notify = require('../server/services/notifications');
  auth = require('../server/services/auth');
});

describe('Postgres dialect', () => {
  test('selects the Postgres driver when DATABASE_URL is set', () => {
    assert.equal(db.driver.kind, 'postgres');
  });

  test('registers, logs in and resolves sessions', async () => {
    await auth.register({ username: 'pgadmin', password: 'shop12345', name: 'PG Admin' });
    const user = await auth.login({ username: 'pgadmin', password: 'shop12345' });
    assert.equal(user.username, 'pgadmin');
    const session = await auth.createSession(user.id, 'unit-test');
    const resolved = await auth.sessionUser(session.token);
    assert.equal(resolved.username, 'pgadmin');
    assert.equal(await auth.countUsers(), 1);

    // Sessions have no identity column; creating one must not append RETURNING id.
    assert.ok(session.token.length > 20);
  });

  test('creates a product with the generated identity id and SKU', async () => {
    const product = await products.createProduct({
      name: 'Amul Butter',
      producer: 'Amul',
      purchasePrice: 100,
      sellingPrice: 120,
      stock: 20,
      minStock: 12,
    });
    assert.equal(typeof product.id, 'number');
    assert.equal(product.sku, 'SKU-0001');
    assert.equal(product.stock, 20);
  });

  test('search and filters use the case-insensitive rewrite', async () => {
    const byName = await products.listProducts({ q: 'amul' });
    assert.equal(byName.total, 1);
    assert.equal(byName.items[0].name, 'Amul Butter');
    const byProducer = await products.listProducts({ producer: 'AMUL' });
    assert.equal(byProducer.total, 1);
    const low = await products.listProducts({ filter: 'low' });
    assert.equal(low.total, 0, 'stock is above the threshold');
  });

  test('sells, edits, cancels and restores with stock accounting', async () => {
    const product = await products.getProduct(1);
    const created = await sales.createSale({ productId: product.id, quantity: 3, unitPrice: 125 });
    assert.equal(created.sale.total, 375);
    assert.equal(created.stock, 17);

    const edited = await sales.updateSale(created.sale.id, { quantity: 5 });
    assert.equal(edited.sale.quantity, 5);
    assert.equal((await products.getProduct(product.id)).stock, 15);

    const cancelled = await sales.cancelSale(created.sale.id);
    assert.equal(cancelled.sale.cancelled, true);
    assert.equal((await products.getProduct(product.id)).stock, 20);

    const restored = await sales.restoreSale(created.sale.id);
    assert.equal(restored.sale.cancelled, false);
    assert.equal((await products.getProduct(product.id)).stock, 15);
  });

  test('overselling is rejected without writing a sale', async () => {
    const product = await products.getProduct(1);
    const before = (await sales.listSales({})).total;
    await assert.rejects(() => sales.createSale({ productId: product.id, quantity: 9999 }), /in stock/);
    assert.equal((await sales.listSales({})).total, before);
  });

  test('stock history and register serialise with camelCase fields', async () => {
    const history = await stock.list({});
    assert.ok(history.total >= 2);
    const saleRow = history.items.find((m) => m.type === 'sale');
    assert.equal(typeof saleRow.prevStock, 'number');
    assert.equal(typeof saleRow.newStock, 'number');
    assert.equal(saleRow.prevStock - saleRow.sold, saleRow.newStock);
    assert.match(saleRow.time, /^\d{2}:\d{2}$/);

    const register = await sales.dailyRegister({});
    assert.equal(register.items.length, 1);
    assert.equal(register.items[0].productName, 'Amul Butter');
    // 5 units × ₹125 after the edit above (the sale was restored to active).
    assert.equal(register.summary.revenue, 625);
  });

  test('dashboard statistics parse counts as numbers', async () => {
    const stats = await products.stats();
    assert.equal(typeof stats.products, 'number');
    assert.equal(stats.products, 1);
    assert.equal(typeof stats.alertsSent, 'number');
    assert.equal(stats.stockValue, 1500, '15 units × ₹100');
  });

  test('stock overview and reports work without correlated subqueries', async () => {
    const overview = await stock.stockOverview({});
    assert.equal(overview.products.length, 1);
    assert.equal(typeof overview.products[0].totalSold, 'number');

    const report = await reports.report({});
    assert.ok(report.totals.revenue > 0);
    assert.ok(Array.isArray(report.topProducts));
    assert.ok(Array.isArray(report.slowMovers));
  });

  test('all four CSV exports build', async () => {
    for (const build of [reports.salesCsv, reports.productsCsv, reports.stockHistoryCsv, reports.alertsCsv]) {
      const csv = await build({});
      assert.ok(csv.filename.endsWith('.csv'));
      assert.ok(csv.content.startsWith('\ufeff'));
    }
  });

  test('one alert per low-stock episode with honest failure logging', async () => {
    const product = await products.createProduct({
      name: 'Alert On Postgres',
      stock: 15,
      minStock: 12,
      sellingPrice: 20,
    });
    await products.applyStockChange(product.id, { target: 10, type: 'adjustment' });

    const first = await notify.evaluateProduct(product.id, {});
    assert.equal(first.sent, false, 'no provider configured');
    const row = await db.get(
      'SELECT status, error FROM low_stock_alerts WHERE product_id = ? ORDER BY id DESC LIMIT 1',
      product.id,
    );
    assert.equal(row.status, 'failed');
    assert.match(row.error, /No SMS\/WhatsApp provider/);

    // A failed attempt must not mark the episode as alerted.
    assert.equal((await db.get('SELECT alert_active FROM products WHERE id = ?', product.id)).alert_active, 0);
  });

  test('product deletion keeps its historical sales', async () => {
    const product = await products.getProduct(1);
    const saleId = (await sales.listSales({})).items[0].id;
    await products.deleteProduct(product.id, { confirmName: 'Amul Butter' });
    const kept = await sales.getSale(saleId);
    assert.equal(kept.productName, 'Amul Butter');
    assert.equal(kept.productId, null);
  });

  test('backup export is a portable JSON snapshot', async () => {
    const snapshot = await (require('../server/services/backup').exportSnapshot({}));
    assert.equal(snapshot.app, 'StockRoom');
    assert.ok(Array.isArray(snapshot.products));
    assert.ok(snapshot.sales.length >= 1);
  });
});
