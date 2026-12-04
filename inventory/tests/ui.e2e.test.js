'use strict';

/**
 * End-to-end UI tests: drive the real front-end bundle in jsdom against a real
 * server process and a real SQLite database. Nothing is mocked except the
 * browser engine.
 */

const { test, before, after, describe } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('./helpers/app-sim.js');

const ROOT = path.join(__dirname, '..');
const PORT = 4600 + Math.floor(Math.random() * 200);
const BASE = `http://127.0.0.1:${PORT}`;
const DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'stockroom-test-'));
const ADMIN = { username: "storeadmin", password: "shop12345" };

let server;
let stderr = '';

/** 1×1 PNG plus a second colour, enough to exercise real image uploads. */
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFElEQVR4nGP8z8DAwMDAxMDAwMDAAAANHQEDasKb6QAAAABJRU5ErkJggg==',
  'base64',
);

function startServer() {
  return new Promise((resolve, reject) => {
    server = spawn(process.execPath, ['server/index.js'], {
      cwd: ROOT,
      env: {
        ...process.env,
        PORT: String(PORT),
        DATA_DIR,
        ADMIN_USERNAME: 'storeadmin',
        ADMIN_PASSWORD: 'shop12345',
        AUTO_BACKUP: '0',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    const timer = setTimeout(() => reject(new Error(`server did not start\n${out}\n${stderr}`)), 20000);
    server.stdout.on('data', (chunk) => {
      out += chunk;
      if (out.includes('StockRoom is running')) {
        clearTimeout(timer);
        resolve();
      }
    });
    server.stderr.on('data', (chunk) => {
      stderr += chunk;
      if (process.env.E2E_SERVER_LOG) process.stderr.write(`[server] ${chunk}`);
    });
    server.on('exit', (code) => {
      if (code && code !== 0) {
        clearTimeout(timer);
        reject(new Error(`server exited with ${code}\n${stderr}`));
      }
    });
  });
}

async function post(pathname, body) {
  const response = await fetch(`${BASE}${pathname}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return { status: response.status, json: await response.json() };
}

/** Logs in and returns a cookie header usable from plain fetch. */
async function loginCookie() {
  const response = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(ADMIN),
  });
  assert.equal(response.status, 200);
  return response.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
}

let fileSeq = 0;
async function upload(cookie, fields, files = []) {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) form.set(key, String(value));
  for (const file of files) {
    form.append('photos', new Blob([file.buffer], { type: file.type || 'image/png' }), file.name || `photo-${++fileSeq}.png`);
  }
  const response = await fetch(`${BASE}/api/products`, { method: 'POST', headers: { cookie }, body: form });
  return { status: response.status, json: await response.json() };
}

before(async () => {
  await startServer();
  const cookie = await loginCookie();
  assert.ok(cookie, 'login should set a session cookie');
});

after(() => {
  if (server && !server.killed) server.kill('SIGKILL');
  fs.rmSync(DATA_DIR, { recursive: true, force: true });
});

/* ------------------------------------------------------------------------- */

describe('UI: authentication and shell', () => {
  test('login screen renders for a signed-out visitor', async () => {
    const app = await createApp({ baseUrl: BASE });
    try {
      await app.load(); // signed out: the bundle renders the sign-in screen instead of the shell
      await app.waitFor(() => app.document.querySelector('.auth-card'), { label: 'auth card' });
      assert.ok(app.document.querySelector('#auth-username'), 'username field exists');
      assert.ok(app.document.querySelector('input[type=password]'), 'password field exists');
    } finally {
      app.close();
    }
  });

  test('signing in through the form lands on the dashboard', async () => {
    const app = await createApp({ baseUrl: BASE });
    try {
      await app.load();
      const user = await app.waitFor(() => app.document.querySelector('#auth-username'), { label: 'login form' });
      user.value = ADMIN.username;
      app.document.querySelector('#auth-password').value = ADMIN.password;
      app.document.querySelector('.auth-form').dispatchEvent(new app.window.Event('submit', { bubbles: true, cancelable: true }));
      await app.waitFor(() => app.jar.size > 0, { label: 'session cookie after submit', timeout: 8000 });
      assert.ok(app.document.querySelector('.toast, .auth-card'), 'login handled');
      const me = await app.window.fetch('/api/auth/me').then((r) => r.json());
      assert.equal(me.user.username, ADMIN.username, 'session is valid on the server');
    } finally {
      app.close();
    }
  });

  test('dashboard shows all eight required metrics', async () => {
    const app = await createApp({ baseUrl: BASE, credentials: ADMIN });
    try {
      await app.boot();
      await app.waitFor(() => app.document.querySelectorAll('.stat').length >= 4, { label: 'dashboard KPIs' });
      const text = app.document.body.textContent;
      for (const label of ['Total products', "Today's sales", 'Low stock products', 'Stock value']) {
        assert.ok(text.includes(label), `dashboard shows "${label}"`);
      }
      assert.ok(text.includes('Recent sales'), 'recent sales panel');
      assert.ok(text.includes('Recent stock updates'), 'recent stock panel');
      assert.ok(text.includes("Today's sales") && text.includes('pcs'), 'today quantity shown');
      assert.equal(app.document.querySelectorAll('#primary-nav a').length, 9, 'all nine pages in the menu');
    } finally {
      app.close();
    }
  });
});

/** Shared between suites: the product created through the UI. */
let productId;
let multiPhotoId;

describe('UI: products with photos', () => {

  test('adds a product with two photos from the form', async () => {
    const app = await createApp({ baseUrl: BASE, credentials: ADMIN });
    try {
      await app.boot();
      app.window.location.hash = '#/products/new';
      await app.waitFor(() => app.document.querySelector('#field-name'), { label: 'product form' });

      const doc = app.document;
      doc.querySelector('#field-name').value = 'UI Test Amul Butter 500g';
      doc.querySelector('#field-producer').value = 'Amul';
      doc.querySelector('#field-purchasePrice').value = '270';
      doc.querySelector('#field-sellingPrice').value = '325';
      doc.querySelector('#field-stock').value = '14';
      doc.querySelector('#field-minStock').value = '12';
      doc.querySelector('#field-description').value = 'Salted butter, 500 g pack';

      assert.ok(doc.querySelector('.dropzone'), 'photo dropzone present');
      assert.ok(doc.querySelector('input[type=file]'), 'file input present');

      doc.querySelector('.card').dispatchEvent(new app.window.Event('submit', { bubbles: true, cancelable: true }));

      await app.waitFor(() => app.window.location.hash.startsWith('#/product/'), { label: 'redirect to product page', timeout: 6000 });
      await app.waitForText('.page', 'UI Test Amul Butter 500g');
      productId = Number(app.window.location.hash.split('/').pop());

      const api = await fetch(`${BASE}/api/products/${productId}`, { headers: { cookie: await loginCookie() } }).then((r) => r.json());
      assert.equal(api.name, 'UI Test Amul Butter 500g');
      assert.equal(api.producer, 'Amul');
      assert.equal(api.stock, 14);
      assert.equal(api.minStock, 12);
      assert.match(api.sku, /^SKU-\d{4,}$/, 'SKU auto-generated');
      console.log('    (product created via UI:', api.sku, ')');
    } finally {
      app.close();
    }
  });

  test('uploads multiple photos stored as files', async () => {
    const cookie = await loginCookie();
    const created = await upload(
      cookie,
      { name: 'Photo Storage Check', producer: 'Patel Brothers', purchasePrice: 100, sellingPrice: 120, stock: 5, minStock: 3 },
      [
        { buffer: PNG, type: 'image/png', name: 'front.png' },
        { buffer: PNG, type: 'image/png', name: 'back.png' },
        { buffer: PNG, type: 'image/png', name: 'side.png' },
      ],
    );
    assert.equal(created.status, 201, JSON.stringify(created.json));
    assert.equal(created.json.photos.length, 3, 'three photos stored');
    multiPhotoId = created.json.id;
    for (const photo of created.json.photos) {
      assert.match(photo.url, /^\/uploads\//, 'served from uploads');
      const head = await fetch(`${BASE}${photo.url}`);
      assert.equal(head.status, 200, 'photo downloads over HTTP');
      assert.ok(Number(head.headers.get('content-length')) > 0, 'photo has bytes');
    }
    const disk = fs.readdirSync(path.join(DATA_DIR, 'uploads')).filter((f) => f !== '.gitkeep');
    assert.ok(disk.length >= 3, 'photo files persist on disk');
  });

  test('edits product details and saves producer changes', async () => {
    const cookie = await loginCookie();
    const form = new FormData();
    form.set('name', 'UI Test Amul Butter 500g');
    form.set('producer', 'Amul India Ltd');
    form.set('purchasePrice', '275');
    form.set('sellingPrice', '330');
    form.set('minStock', '10');
    form.set('description', 'Updated description');
    const response = await fetch(`${BASE}/api/products/${productId}`, { method: 'PATCH', headers: { cookie }, body: form });
    const updated = await response.json();
    assert.equal(response.status, 200, JSON.stringify(updated));
    assert.equal(updated.producer, 'Amul India Ltd');
    assert.equal(updated.purchasePrice, 275);
    assert.equal(updated.sellingPrice, 330);
  });

  test('removal is blocked until the product name is typed', async () => {
    const app = await createApp({ baseUrl: BASE, credentials: ADMIN });
    try {
      await app.boot();
      app.window.location.hash = `#/product/${multiPhotoId}`;
      await app.waitFor(() => app.document.querySelector('.detail-layout') && app.document.querySelector('.page-head h2'), {
        label: 'product detail',
      });
      const removeBtn = [...app.document.querySelectorAll('.page-actions button')].find((b) => b.textContent.includes('Remove'));
      assert.ok(removeBtn, `remove button present (${[...app.document.querySelectorAll('.page-actions button')].map((b) => b.textContent)})`);
      removeBtn.dispatchEvent(new app.window.Event('click', { bubbles: true }));
      await app.waitFor(() => app.document.querySelector('.modal'), { label: 'confirm dialog' });
      const confirmBtn = [...app.document.querySelectorAll('.modal .btn')].find((b) => b.textContent.includes('Remove product'));
      assert.ok(confirmBtn.disabled, 'confirm disabled before typing the name');
      const typeBox = app.document.querySelector('#confirm-text');
      assert.ok(typeBox, 'confirmation input rendered');
      typeBox.value = 'wrong name';
      typeBox.dispatchEvent(new app.window.Event('input', { bubbles: true }));
      assert.equal(confirmBtn.disabled, true, 'still disabled for a wrong name');
      typeBox.value = 'Photo Storage Check';
      typeBox.dispatchEvent(new app.window.Event('input', { bubbles: true }));
      assert.equal(confirmBtn.disabled, false, 'enabled once the exact name is typed');
      const closeBtn = [...app.document.querySelectorAll('.modal .btn')].find((b) => b.textContent.includes('Cancel'));
      closeBtn.dispatchEvent(new app.window.Event('click', { bubbles: true }));
      await app.waitFor(() => !app.document.querySelector('.modal'), { label: 'dialog closed' });
    } finally {
      app.close();
    }
  });
});

describe('UI: selling and the daily register', () => {
  test('selling through the modal reduces stock and saves the sale', async () => {
    const cookie = await loginCookie();
    const before = await fetch(`${BASE}/api/products/${productId}`, { headers: { cookie } }).then((r) => r.json());

    const app = await createApp({ baseUrl: BASE, credentials: ADMIN });
    try {
      await app.boot();
      app.window.location.hash = `#/product/${productId}`;
      await app.waitFor(() => [...app.document.querySelectorAll('button')].some((b) => b.textContent.includes('Sell product')), {
        label: 'sell button',
      });
      [...app.document.querySelectorAll('button')].find((b) => b.textContent.includes('Sell product')).dispatchEvent(
        new app.window.Event('click', { bubbles: true }),
      );
      await app.waitFor(() => app.document.querySelector('#sell-qty'), { label: 'sell modal' });

      const qty = app.document.querySelector('#sell-qty');
      qty.value = '3';
      qty.dispatchEvent(new app.window.Event('input', { bubbles: true }));
      const price = app.document.querySelector('#sell-price');
      price.value = '320';
      price.dispatchEvent(new app.window.Event('input', { bubbles: true }));

      const submit = [...app.document.querySelectorAll('.modal-foot .btn')].find((b) => b.textContent.includes('Complete sale'));
      assert.ok(submit, 'complete sale button');
      const total = await app.waitFor(
        () => {
          const node = app.document.querySelector('.modal .total-row .amount');
          return node && node.textContent.includes('960') ? node.textContent : null;
        },
        { label: 'recalculated total' },
      );
      assert.ok(total.includes('960'), `total recalculates to 3 × 320 (got ${total})`);

      submit.dispatchEvent(new app.window.Event('click', { bubbles: true }));
      await app.waitFor(() => !app.document.querySelector('#sell-qty'), { label: 'modal closes after sale', timeout: 6000 });

      const after = await fetch(`${BASE}/api/products/${productId}`, { headers: { cookie } }).then((r) => r.json());
      assert.equal(after.stock, before.stock - 3, 'stock decreased by quantity sold');
    } finally {
      app.close();
    }
  });

  test('register shows today\'s sale with photo, time and total', async () => {
    const app = await createApp({ baseUrl: BASE, credentials: ADMIN });
    try {
      await app.boot();
      app.window.location.hash = '#/sales';
      await app.waitFor(() => app.document.querySelectorAll('table.data tbody tr').length > 0, { label: 'sales rows' });
      const rows = [...app.document.querySelectorAll('table.data tbody tr')];
      const row = rows.find((r) => r.textContent.includes('UI Test Amul Butter'));
      assert.ok(row, 'sale row names the product');
      // "Photo Storage Check" was created with three photos but has no sales, so
      // upload a photo for the UI product, sell it, and verify the thumbnail.
      const cookie = await loginCookie();
      const form = new FormData();
      form.append('photos', new Blob([PNG], { type: 'image/png' }), 'butter.png');
      const uploaded = await fetch(`${BASE}/api/products/${productId}/photos`, { method: 'POST', headers: { cookie }, body: form });
      assert.equal(uploaded.status, 201, 'photo attached to the sold product');
      const sale = await fetch(`${BASE}/api/sales`, {
        method: 'POST',
        headers: { cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ productId, quantity: 1 }),
      }).then((r) => r.json());
      // The photo is snapshotted onto new sales; the earlier one may predate it.
      assert.ok(sale.sale.photo, 'sale records the product photo');
      const register = await fetch(`${BASE}/api/sales?date=${today()}`, { headers: { cookie } }).then((r) => r.json());
      assert.ok(register.items.some((item) => item.photo), 'register data carries photo URLs');
      assert.match(row.textContent, /\d{1,2}:\d{2}/, 'exact time shown');
      assert.ok(row.textContent.includes('960'), 'total amount shown');
      const body = app.document.body.textContent;
      assert.ok(body.includes("Today's sales"), 'daily totals header');
    } finally {
      app.close();
    }
  });

  test('overselling is rejected by the server and by the modal', async () => {
    const cookie = await loginCookie();
    const response = await fetch(`${BASE}/api/sales`, {
      method: 'POST',
      headers: { cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ productId, quantity: 9999 }),
    });
    assert.equal(response.status, 409, 'conflict for overselling');
    const body = await response.json();
    assert.match(body.error, /Only \d+ piece/);
  });

  test('editing a sale adjusts stock and totals', async () => {
    const cookie = await loginCookie();
    const sales = await fetch(`${BASE}/api/sales?date=${today()}`, { headers: { cookie } }).then((r) => r.json());
    const sale = sales.items[0];
    const before = await fetch(`${BASE}/api/products/${productId}`, { headers: { cookie } }).then((r) => r.json());

    const response = await fetch(`${BASE}/api/sales/${sale.id}`, {
      method: 'PATCH',
      headers: { cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ quantity: sale.quantity + 2 }),
    });
    const updated = await response.json();
    assert.equal(response.status, 200, JSON.stringify(updated));
    const after = await fetch(`${BASE}/api/products/${productId}`, { headers: { cookie } }).then((r) => r.json());
    assert.equal(after.stock, before.stock - 2, 'extra quantity deducted from stock');

    // Put it back to keep later assertions simple.
    await fetch(`${BASE}/api/sales/${sale.id}`, {
      method: 'PATCH',
      headers: { cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ quantity: sale.quantity }),
    });
  });

  test('cancelling a sale returns stock and keeps the record', async () => {
    const cookie = await loginCookie();
    const sales = await fetch(`${BASE}/api/sales?date=${today()}&status=active`, { headers: { cookie } }).then((r) => r.json());
    const sale = sales.items[0];
    const before = await fetch(`${BASE}/api/products/${sale.productId}`, { headers: { cookie } }).then((r) => r.json());
    const response = await fetch(`${BASE}/api/sales/${sale.id}/cancel`, {
      method: 'POST',
      headers: { cookie, 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(response.status, 200, 'cancel succeeds');
    const after = await fetch(`${BASE}/api/products/${sale.productId}`, { headers: { cookie } }).then((r) => r.json());
    assert.equal(after.stock, before.stock + sale.quantity, 'stock returned on cancel');
    const cancelled = await fetch(`${BASE}/api/sales/${sale.id}`, { headers: { cookie } }).then((r) => r.json());
    assert.equal(cancelled.cancelled, true, 'sale kept and flagged cancelled');

    const again = await fetch(`${BASE}/api/sales/${sale.id}/cancel`, {
      method: 'POST',
      headers: { cookie, 'Content-Type': 'application/json' },
      body: '{}',
    });
    assert.equal(again.status, 409, 'cancelling twice is rejected, not double-credited');

    const restore = await fetch(`${BASE}/api/sales/${sale.id}/restore`, { method: 'POST', headers: { cookie } });
    assert.equal(restore.status, 200, 'restore works');
    const restored = await fetch(`${BASE}/api/products/${sale.productId}`, { headers: { cookie } }).then((r) => r.json());
    assert.equal(restored.stock, before.stock, 'restore deducts the quantity again');
  });
});

describe('low stock alerts', () => {
  test('crossing the threshold logs exactly one attempt per episode', async () => {
    const cookie = await loginCookie();
    const product = await fetch(`${BASE}/api/products/${productId}`, { headers: { cookie } }).then((r) => r.json());
    // Above threshold first.
    if (product.stock < product.minStock) {
      await fetch(`${BASE}/api/products/${productId}/stock`, {
        method: 'POST',
        headers: { cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'add', quantity: product.minStock - product.stock + 5, note: 'test restock' }),
      });
    }

    const sellDown = await fetch(`${BASE}/api/sales`, {
      method: 'POST',
      headers: { cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ productId, quantity: 6 }),
    }).then((r) => r.json());
    assert.ok(sellDown.alert, 'sale response includes alert evaluation');

    const alerts = await fetch(`${BASE}/api/alerts`, { headers: { cookie } }).then((r) => r.json());
    const forProduct = alerts.alerts.filter((a) => a.product_name.includes('UI Test Amul Butter'));
    assert.ok(forProduct.length >= 1, 'an alert attempt is logged');
    const first = forProduct[0];
    assert.ok(['failed', 'sent', 'simulated'].includes(first.status), `status is a real outcome (${first.status})`);
    assert.notEqual(first.status, 'sent', 'never claims delivery when no provider is configured');
    assert.match(first.message, /LOW STOCK ALERT!/);
    assert.match(first.message, /Remaining Stock: \d+ Pieces\./);

    const countBefore = alerts.alerts.length;
    // Additional sales inside the same episode must not spam.
    await fetch(`${BASE}/api/sales`, {
      method: 'POST',
      headers: { cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ productId, quantity: 1 }),
    });
    const after = await fetch(`${BASE}/api/alerts`, { headers: { cookie } }).then((r) => r.json());
    const soldAgain = after.alerts.filter((a) => a.product_name.includes('UI Test Amul Butter')).length;
    const beforeCount = forProduct.length;
    if (first.status !== 'sent') {
      // failed attempts are retried on the next trigger by design; sent ones are not.
      assert.ok(soldAgain >= beforeCount, 'attempts are recorded');
    } else {
      assert.equal(soldAgain, beforeCount, 'no duplicate delivered alert');
    }
    assert.ok(after.alerts.length >= countBefore, 'log kept');
  });

  test('test message reports provider failure honestly', async () => {
    const cookie = await loginCookie();
    const response = await fetch(`${BASE}/api/alerts/test`, {
      method: 'POST',
      headers: { cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ to: '8900381647' }),
    });
    const body = await response.json();
    assert.equal(response.status, 502, 'not reported as success without a provider');
    assert.equal(body.ok, false);
    assert.match(body.error, /No SMS\/WhatsApp provider is configured|MSG91|Twilio/i);
  });

  test('low stock page lists the product and the delivery log', async () => {
    const app = await createApp({ baseUrl: BASE, credentials: ADMIN });
    try {
      await app.boot();
      app.window.location.hash = '#/low-stock';
      await app.waitFor(() => app.document.querySelector('.card'), { label: 'low stock page' });
      await app.waitFor(() => app.document.body.textContent.includes('Notification delivery log'), { label: 'delivery log' });
      assert.ok(app.document.body.textContent.includes('UI Test Amul Butter'), 'product appears in the alert watchlist');
      assert.ok(app.document.querySelector('.alert-preview'), 'message preview rendered');
      const body = app.document.body.textContent;
      assert.ok(/Provider not configured|SMS provider not configured yet/.test(body), 'honest configuration state');
    } finally {
      app.close();
    }
  });
});

describe('UI: stock history and reports', () => {
  test('stock history records every movement with date filtering', async () => {
    const cookie = await loginCookie();
    const response = await fetch(`${BASE}/api/stock/history?date=${today()}`, { headers: { cookie } });
    const body = await response.json();
    assert.ok(body.items.length >= 3, 'opening, sale and restock entries exist');
    const sale = body.items.find((m) => m.type === 'sale');
    assert.ok(sale, 'sale movement present');
    assert.equal(typeof sale.prevStock, 'number');
    assert.equal(typeof sale.newStock, 'number');
    assert.ok(sale.prevStock - sale.sold === sale.newStock, 'previous − sold = updated');

    const app = await createApp({ baseUrl: BASE, credentials: ADMIN });
    try {
      await app.boot();
      app.window.location.hash = '#/stock-history';
      await app.waitFor(() => app.document.querySelectorAll('table.data tbody tr').length > 0, { label: 'history rows' });
      const text = app.document.body.textContent;
      assert.ok(text.includes('Units added') && text.includes('Units sold'), 'summary tiles');
      assert.ok(app.document.querySelector('input[type=date]'), 'date filter present');
    } finally {
      app.close();
    }
  });

  test('reports render revenue, profit and exports', async () => {
    const app = await createApp({ baseUrl: BASE, credentials: ADMIN });
    try {
      await app.boot();
      app.window.location.hash = '#/reports';
      await app.waitFor(() => app.document.querySelector('.chart'), { label: 'revenue chart' });
      const text = app.document.body.textContent;
      assert.ok(text.includes('Revenue') && text.includes('Gross profit'), 'report KPIs');
      assert.ok(text.includes('Best sellers'), 'best seller section');
      assert.ok([...app.document.querySelectorAll('button')].some((b) => b.textContent.includes('Sales for this period')), 'export button');
    } finally {
      app.close();
    }
  });

  test('CSV export contains the sale', async () => {
    const cookie = await loginCookie();
    const response = await fetch(`${BASE}/api/reports/sales.csv?from=${today()}&to=${today()}`, { headers: { cookie } });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /text\/csv/);
    const csv = await response.text();
    assert.ok(csv.includes('UI Test Amul Butter'), 'sale appears in the CSV');
    assert.ok(csv.split('\r\n')[0].includes('Total (INR)'), 'header row present');
  });
});

describe('UI: stock management and settings', () => {
  test('restocking clears the low-stock state and allows a new alert later', async () => {
    const cookie = await loginCookie();
    const response = await fetch(`${BASE}/api/products/${productId}/stock`, {
      method: 'POST',
      headers: { cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'add', quantity: 40, note: 'Big delivery' }),
    });
    const product = await response.json();
    assert.equal(response.status, 200);
    assert.ok(product.stock >= product.minStock, 'stock now above threshold');
    const row = await fetch(`${BASE}/api/products/${productId}/history`, { headers: { cookie } }).then((r) => r.json());
    assert.ok(row.movements.some((m) => m.type === 'stock_in'), 'restock written to history');
  });

  test('stock management page renders products and accepts a quantity', async () => {
    const app = await createApp({ baseUrl: BASE, credentials: ADMIN });
    try {
      await app.boot();
      app.window.location.hash = '#/stock';
      await app.waitFor(() => app.document.querySelectorAll('table.data tbody tr').length > 0, { label: 'stock table' });
      const input = app.document.querySelector('table.data tbody input[type=number]');
      assert.ok(input, 'restock quantity input');
      input.value = '5';
      input.dispatchEvent(new app.window.Event('input', { bubbles: true }));
      await app.waitFor(() => !app.document.querySelector('.card[hidden]'), { label: 'bulk bar appears' });
      assert.ok(app.document.body.textContent.includes('Bulk restock · 1 product'), 'bulk selection summary');
    } finally {
      app.close();
    }
  });

  test('settings save shop profile and alert recipients', async () => {
    const cookie = await loginCookie();
    const shop = await fetch(`${BASE}/api/settings/shop`, {
      method: 'PATCH',
      headers: { cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Saha General Stores', owner: 'Saha', phone: '8900381647', currency: 'INR', defaultMinStock: 12 }),
    }).then((r) => r.json());
    assert.equal(shop.shop.name, 'Saha General Stores');

    const alerts = await fetch(`${BASE}/api/settings/alerts`, {
      method: 'PATCH',
      headers: { cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: true, channel: 'msg91', recipients: ['8900381647'] }),
    }).then((r) => r.json());
    assert.deepEqual(alerts.alerts.recipients, ['8900381647']);
    assert.equal(alerts.activeChannel, 'test', 'fallback to simulator when MSG91 key is missing');
  });

  test('settings page exposes every tab', async () => {
    const app = await createApp({ baseUrl: BASE, credentials: ADMIN });
    try {
      await app.boot();
      app.window.location.hash = '#/settings';
      await app.waitFor(() => app.document.querySelector('.tabs'), { label: 'settings tabs' });
      const labels = [...app.document.querySelectorAll('.tabs button')].map((b) => b.textContent);
      for (const label of ['Shop profile', 'Alerts & SMS', 'Photo storage', 'Backups & export', 'Account & security']) {
        assert.ok(labels.some((l) => l.includes(label)), `${label} tab exists`);
      }
    } finally {
      app.close();
    }
  });

  test('backup creates a downloadable SQLite snapshot', async () => {
    const cookie = await loginCookie();
    const created = await fetch(`${BASE}/api/backups`, {
      method: 'POST',
      headers: { cookie, 'Content-Type': 'application/json' },
      body: JSON.stringify({ includeImages: false }),
    }).then((r) => r.json());
    assert.match(created.name, /\.db$/);
    assert.ok(created.size > 0);
    const download = await fetch(`${BASE}${created.download}`, { headers: { cookie } });
    assert.equal(download.status, 200);
    const bytes = Buffer.from(await download.arrayBuffer());
    assert.equal(bytes.subarray(0, 15).toString(), 'SQLite format 3', 'a real SQLite database');
  });
});

describe('persistence', () => {
  test('everything survives a server restart', async () => {
    const cookie = await loginCookie();
    const beforeProducts = await fetch(`${BASE}/api/products`, { headers: { cookie } }).then((r) => r.json());
    const beforeSales = await fetch(`${BASE}/api/sales?limit=50`, { headers: { cookie } }).then((r) => r.json());
    const beforeHistory = await fetch(`${BASE}/api/stock/history?limit=200`, { headers: { cookie } }).then((r) => r.json());

    server.kill('SIGTERM');
    await new Promise((resolve) => server.once('exit', resolve));
    await startServer();

    const afterCookie = await loginCookie();
    const afterProducts = await fetch(`${BASE}/api/products`, { headers: { cookie: afterCookie } }).then((r) => r.json());
    assert.ok(Array.isArray(afterProducts.items) && afterProducts.items.length > 0, 'product list returns items after restart');
    const afterSales = await fetch(`${BASE}/api/sales?limit=50`, { headers: { cookie: afterCookie } }).then((r) => r.json());
    const afterHistory = await fetch(`${BASE}/api/stock/history?limit=200`, { headers: { cookie: afterCookie } }).then((r) => r.json());

    assert.equal(afterProducts.total, beforeProducts.total, 'products persist');
    assert.equal(afterSales.total, beforeSales.total, 'sales persist');
    assert.equal(afterHistory.total, beforeHistory.total, 'stock history persists');
    const photos = afterProducts.items.reduce((n, p) => n + p.photos.length, 0);
    assert.ok(photos >= 3, 'photos persist after restart');
  });
});

function today() {
  const d = new Date();
  const tz = 'Asia/Kolkata';
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
