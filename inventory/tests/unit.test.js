'use strict';

/** Unit tests for pure helpers and the alert-suppression state machine. */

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
const notify = require('../server/services/notifications');
const db = require('../server/db');
const products = require('../server/services/products');
const sales = require('../server/services/sales');

before(async () => {
  // Settings rows used by the services.
  const shop = await db.getSetting('shop');
  await db.setSetting('shop', { ...shop, timezone: 'Asia/Kolkata', default_min_stock: 12 });
  await db.setSetting('alerts', { enabled: true, channel: 'test', phone: '8900381647', recipients: ['8900381647'] });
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

const realFetch = globalThis.fetch;
const sentMessages = [];

/** Point the shop at a fake MSG91 account and capture outbound sends. */
async function useAcceptingProvider(enabled = true) {
  const base = await db.getSettings();
  await db.setSetting('alerts', { ...base.alerts, enabled: true, channel: enabled ? 'msg91' : 'test' });
  await db.setSetting('integrations', enabled ? { MSG91_AUTH_KEY: 'unit-test-key', MSG91_SENDER_ID: 'SHOP' } : {});
  sentMessages.length = 0;
}

describe('low-stock alert state machine', () => {
  before(() => {
    globalThis.fetch = async (url, options = {}) => {
      sentMessages.push(String(url.includes('sendhttp') ? new URLSearchParams(options.body).get('mobiles') : url));
      return new Response('1234567890', { status: 200 });
    };
  });
  after(() => {
    globalThis.fetch = realFetch;
  });

  test('message contains every required field', () => {
    const message = notify.lowStockMessage({
      productName: 'Amul Butter',
      producer: 'Amul',
      stock: 8,
      threshold: 12,
      shopName: 'Saha Stores',
    });
    assert.match(message, /^LOW STOCK ALERT!/);
    assert.match(message, /Product: Amul Butter/);
    assert.match(message, /Producer: Amul/);
    assert.match(message, /Remaining Stock: 8 Pieces\./);
    assert.match(message, /Please restock this product\./);
    assert.match(message, /Saha Stores/);
  });

  test('phone numbers are normalised to E.164', () => {
    assert.equal(notify.normalisePhone('8900381647'), '+918900381647');
    assert.equal(notify.normalisePhone('+91 89003 81647'), '+918900381647');
    assert.equal(notify.normalisePhone('918900381647'), '+918900381647');
  });

  test('falls back to the simulator when no provider keys exist', async () => {
    const settings = await db.getSettings();
    assert.equal(await notify.activeChannel({ ...settings, integrations: {} }), 'test');
    const configured = await notify.activeChannel({
      ...settings,
      integrations: { MSG91_AUTH_KEY: 'key' },
      alerts: { ...settings.alerts, channel: 'msg91' },
    });
    assert.equal(configured, 'msg91');
  });

  test('one alert per low-stock episode, re-armed only after restocking', async () => {
    await useAcceptingProvider(true);
    const sent = sentMessages;
    const product = await products.createProduct({ name: 'Alert Episode Product', stock: 20, minStock: 12, sellingPrice: 50 });
    assert.equal((await db.get('SELECT alert_active FROM products WHERE id = ?', product.id)).alert_active, 0);

    // Drop from 20 → 10 (below 12): first alert. applyStockChange treats a
    // positive `add` as stock coming in, so removing 10 is a target change.
    const first = await products.applyStockChange(product.id, { target: 10, type: 'adjustment' });
    assert.equal(first.next, 10);
    const r1 = await notify.evaluateProduct(product.id, {});
    assert.equal(r1.sent, true, 'first crossing sends');
    assert.equal(sent.length, 1);

    // Another drop inside the same episode: suppressed.
    await products.applyStockChange(product.id, { target: 8, type: 'adjustment' });
    const r2 = await notify.evaluateProduct(product.id, {});
    assert.equal(r2.skipped, 'already_alerted', 'no duplicate alert');
    assert.equal(sent.length, 1);

    // Restock above threshold: alert re-arms.
    await products.applyStockChange(product.id, { add: 15, type: 'stock_in' });
    const r3 = await notify.evaluateProduct(product.id, {});
    assert.equal(r3.skipped, 'stock_ok');
    assert.equal((await db.get('SELECT alert_active FROM products WHERE id = ?', product.id)).alert_active, 0);

    // Drop again: a new alert is allowed.
    await products.applyStockChange(product.id, { target: 3, type: 'adjustment' });
    const r4 = await notify.evaluateProduct(product.id, {});
    assert.equal(r4.sent, true, 'second episode sends again');
    assert.equal(sent.length, 2);
  });

  test('failed sends are recorded as failed, never as sent', async () => {
    const product = await products.createProduct({ name: 'Offline Provider Product', stock: 15, minStock: 12, sellingPrice: 20 });
    await products.applyStockChange(product.id, { target: 10, type: 'adjustment' });
    await useAcceptingProvider(false);
    const result = await notify.evaluateProduct(product.id, {});
    assert.equal(result.sent, false);
    const row = await db.get('SELECT * FROM low_stock_alerts WHERE product_id = ? ORDER BY id DESC LIMIT 1', product.id);
    assert.equal(row.status, 'failed');
    assert.match(row.error, /No SMS\/WhatsApp provider is configured/);
    // The episode stays un-armed so a later successful send can still happen.
    assert.equal((await db.get('SELECT alert_active FROM products WHERE id = ?', product.id)).alert_active, 0);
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
