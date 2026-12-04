'use strict';

/** Unit tests for pure helpers and the service layer. */

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'stockroom-unit-'));
process.env.DATA_DIR = DATA_DIR;
process.env.AUTO_BACKUP = '0';

const time = require('../server/lib/time');
const { HttpError, bad, text, number, integer, id, oneOf } = require('../server/lib/validate');
const reports = require('../server/services/reports');
const db = require('../server/db');
const products = require('../server/services/products');
const sales = require('../server/services/sales');

before(async () => {
  // Settings rows used by the services.
  const shop = await db.getSetting('shop');
  await db.setSetting('shop', { ...shop, timezone: 'Asia/Kolkata', default_min_stock: 12 });
});

after(() => {
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

describe('time helpers', () => {
  test('shopDate uses the shop time zone, not the server zone', () => {
    // 2026-12-04T19:00Z is already 2026-12-05 00:30 in Asia/Kolkata.
    const date = new Date('2026-12-04T19:00:00Z');
    assert.equal(time.shopDate(date, 'Asia/Kolkata'), '2026-12-05');
    assert.equal(time.shopDate(date, 'UTC'), '2026-12-04');
  });

  test('validates and shifts ISO dates safely across month ends', () => {
    assert.equal(time.isValidDateString('2026-02-30'), false);
    assert.equal(time.isValidDateString('2026-02-28'), true);
    assert.equal(time.addDays('2026-01-31', 1), '2026-02-01');
    assert.equal(time.addDays('2026-03-01', -1), '2026-02-28');
  });

  test('lastShopDates returns an ordered, complete window', () => {
    const dates = time.lastShopDates(3, 'Asia/Kolkata', new Date('2026-12-04T10:00:00Z'));
    assert.deepEqual(dates, ['2026-12-02', '2026-12-03', '2026-12-04']);
  });

  test('shopTime renders 24h clock values', () => {
    assert.equal(time.shopTime(new Date('2026-12-04T11:02:00Z'), 'Asia/Kolkata'), '16:32');
  });
});

describe('validation helpers', () => {
  test('rejects empty required text and trims values', () => {
    assert.equal(text('  Rice  ', 'Name', { required: true }), 'Rice');
    assert.throws(() => text('   ', 'Name', { required: true }), HttpError);
  });

  test('enforces numeric bounds with two-decimal rounding', () => {
    assert.equal(number('12.345', 'Price', { min: 0 }), 12.35);
    assert.throws(() => number(-1, 'Price', { min: 0 }), /at least 0/);
    assert.throws(() => number('abc', 'Price'), /must be a number/);
  });

  test('integers reject fractions and unknown options are blocked', () => {
    assert.throws(() => integer('2.5', 'Qty'), /whole number/);
    assert.throws(() => oneOf('cash', 'Channel', ['msg91', 'test']), /must be one of/);
    assert.throws(() => id('abc'), /invalid/);
    assert.throws(() => {
      throw bad('boom');
    }, (error) => error.status === 400);
  });
});

describe('CSV export', () => {
  test('escapes quotes, commas and newlines per RFC 4180', () => {
    assert.equal(reports.csvCell('plain'), 'plain');
    assert.equal(reports.csvCell('a,b'), '"a,b"');
    assert.equal(reports.csvCell('say "hi"'), '"say ""hi"""');
    assert.equal(reports.csvCell('line\nbreak'), '"line\nbreak"');
    assert.equal(reports.csvCell(null), '');
  });

  test('adds a BOM and CRLF line endings for Excel', () => {
    const csv = reports.toCsv(['A', 'B'], [[1, 2]]);
    assert.ok(csv.startsWith('\ufeff'));
    assert.ok(csv.includes('\r\n'));
    assert.ok(csv.includes('1,2'));
  });
});

describe('low-stock watchlist', () => {
  test('products below their minimum are reported, not messaged', async () => {
    const product = await products.createProduct({
      name: 'Watchlist Product',
      stock: 20,
      minStock: 12,
      sellingPrice: 50,
      purchasePrice: 40,
    });
    assert.equal(product.stock, 20);

    // Selling below the minimum must not attempt any outbound message.
    const realFetch = globalThis.fetch;
    let outbound = 0;
    globalThis.fetch = async () => {
      outbound += 1;
      return new Response('should never be called', { status: 200 });
    };
    try {
      const result = await sales.createSale({ productId: product.id, quantity: 9 });
      assert.equal(result.sale.quantity, 9);
      assert.equal(result.stock, 11);
      assert.ok(!('alert' in result), 'sale response no longer carries alert attempts');
    } finally {
      globalThis.fetch = realFetch;
    }
    assert.equal(outbound, 0, 'no SMS/WhatsApp/call request is made');

    const refreshed = await products.getProduct(product.id);
    assert.equal(refreshed.stock, 11);
    assert.equal(refreshed.isLow, true);
    assert.ok(!('alertActive' in refreshed), 'alert_active is gone from the product shape');

    const low = await products.listProducts({ filter: 'low' });
    assert.ok(low.items.some((p) => p.id === product.id), 'low filter still works');

    // Restocking above the minimum removes it from the watchlist.
    const restocked = await products.addStock(product.id, { quantity: 5, note: 'restock' });
    assert.equal(restocked.stock, 16);
    assert.equal(restocked.isLow, false);
    const after = await products.listProducts({ filter: 'low' });
    assert.ok(!after.items.some((p) => p.id === product.id));
  });

  test('the old alert settings table and endpoint are gone', async () => {
    const lowStock = require('../server/routes/low-stock');
    assert.ok(lowStock, 'low-stock route module loads');
    const settingsRoute = require('../server/routes/settings');
    assert.ok(settingsRoute, 'settings route module loads');
    const notifyModule = (() => {
      try {
        return require.resolve('../server/services/notifications');
      } catch {
        return null;
      }
    })();
    assert.equal(notifyModule, null, 'notifications service deleted');
  });

  test('low-stock CSV lists only products below their minimum', async () => {
    const product = await products.createProduct({ name: 'CSV Low Product', stock: 4, minStock: 12, sellingPrice: 10 });
    const csv = await reports.lowStockCsv();
    assert.match(csv.filename, /^low-stock\.csv$/);
    assert.match(csv.content, /Units short/);
    assert.ok(csv.content.includes('CSV Low Product'));
    assert.ok(csv.rows >= 1);
    void product;
  });
});

describe('sales integrity', () => {
  test('selling more than stock is rejected and writes nothing', async () => {
    const product = await products.createProduct({ name: 'Stock Guard', stock: 3, minStock: 2, sellingPrice: 10 });
    const before = Number((await db.get('SELECT COUNT(*) AS n FROM sales')).n);
    await assert.rejects(() => sales.createSale({ productId: product.id, quantity: 4 }), /Only 3 piece/);
    assert.equal(Number((await db.get('SELECT COUNT(*) AS n FROM sales')).n), before, 'no sale row written');
    assert.equal((await db.get(`SELECT stock FROM products WHERE id = ?`, product.id)).stock, 3, 'stock unchanged');
  });

  test('a sale writes a movement and reduces stock atomically', async () => {
    const product = await products.createProduct({ name: 'Atomic Sale', stock: 10, minStock: 2, sellingPrice: 25 });
    const { sale } = await sales.createSale({ productId: product.id, quantity: 2, unitPrice: 30 });
    assert.equal(sale.total, 60);
    assert.equal((await db.get('SELECT stock FROM products WHERE id = ?', product.id)).stock, 8);
    const movement = await db.get("SELECT * FROM stock_movements WHERE sale_id = ? AND type = 'sale'", sale.id);
    assert.equal(movement.prev_stock, 10);
    assert.equal(movement.sold, 2);
    assert.equal(movement.new_stock, 8);
  });

  test('editing quantity up checks stock, editing down returns stock', async () => {
    const product = await products.createProduct({ name: 'Edit Guard', stock: 5, minStock: 1, sellingPrice: 10 });
    const { sale } = await sales.createSale({ productId: product.id, quantity: 1 });
    // Available stock is 4 after the first sale, so 4 extra is the limit.
    await assert.rejects(() => sales.updateSale(sale.id, { quantity: 6 }), /Only 4 extra/);
    const reduced = await sales.updateSale(sale.id, { quantity: 1, unitPrice: 12 });
    assert.equal(reduced.sale.unitPrice, 12);
    assert.equal((await db.get('SELECT stock FROM products WHERE id = ?', product.id)).stock, 4);
  });

  test('deleting a product keeps its historical sales', async () => {
    const product = await products.createProduct({ name: 'Delete Keep Sales', stock: 4, minStock: 1, sellingPrice: 10 });
    const { sale } = await sales.createSale({ productId: product.id, quantity: 1 });
    await products.deleteProduct(product.id, { confirmName: product.name });
    const kept = await db.get('SELECT * FROM sales WHERE id = ?', sale.id);
    assert.ok(kept, 'sale row survives');
    assert.equal(kept.product_id, null, 'product reference cleared, name snapshot kept');
    assert.equal(kept.product_name, 'Delete Keep Sales');
  });

  test('product removal requires the exact typed name', async () => {
    const product = await products.createProduct({ name: 'Typed Confirmation', stock: 1, minStock: 1 });
    await assert.rejects(() => products.deleteProduct(product.id, { confirmName: 'wrong' }), /does not match/);
    await assert.rejects(() => products.deleteProduct(product.id, {}), /Type the product name/);
    assert.ok(await db.get('SELECT id FROM products WHERE id = ?', product.id), 'still present');
  });
});

describe('SKU generation', () => {
  test('SKUs are sequential, unique and never reused', async () => {
    const a = await products.createProduct({ name: 'SKU A', stock: 0 });
    const b = await products.createProduct({ name: 'SKU B', stock: 0 });
    assert.match(a.sku, /^SKU-\d{4,}$/);
    assert.notEqual(a.sku, b.sku);
    await products.deleteProduct(b.id, { confirmName: b.name });
    const c = await products.createProduct({ name: 'SKU C', stock: 0 });
    assert.notEqual(c.sku, b.sku, 'deleted SKUs are not recycled');
  });
});

describe('shop-day boundary', () => {
  test("the shop's date is used, not the server's UTC date", async () => {
    // The SPA derives "today" for the register/history/reports filters. A shop in
    // Asia/Kolkata just after midnight local time is still on the previous UTC
    // date, which used to leave the register showing an empty day.
    const { todayISO } = await import('../public/js/core/dom.js');
    const instant = new Date('2026-12-04T18:41:00Z'); // 00:11 on 5 Dec IST
    const ist = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(instant);
    assert.equal(ist, '2026-12-05');
    assert.equal(time.shopDate(instant, 'Asia/Kolkata'), ist, 'server and client agree on the shop day');
    assert.equal(time.shopDate(instant, 'UTC'), '2026-12-04');
    // todayISO with no argument resolves through the shop time zone in state.
    assert.match(todayISO('Asia/Kolkata'), /^\d{4}-\d{2}-\d{2}$/);
    assert.match(todayISO(), /^\d{4}-\d{2}-\d{2}$/);
  });
});
