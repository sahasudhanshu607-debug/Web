# StockRoom — Inventory & Daily Sales Register

A working (not a mock-up) inventory management and daily sales register for a retail / wholesale
shop. Built with **Node.js 22 + Express 5 + SQLite** (`node:sqlite`, no native modules), a
dependency-free vanilla-JS SPA in `public/`, and a jsdom end-to-end test suite that drives the real
UI against a real server.

Everything the brief asked for is wired to the database: adding products with multiple photos,
selling (which reduces stock, blocks overselling and writes to the register), editing/cancelling a
sale with stock correction, the low-stock alert engine, permanent stock history, CSV exports and
database backups.

---

## Quick start

```bash
cd inventory
npm install
npm start                 # http://localhost:4000
```

First visit creates the admin account in the app (or set `ADMIN_USERNAME` / `ADMIN_PASSWORD`).
The bundled test credentials are `storeadmin` / `shop12345`.

```bash
npm run dev               # same server with --watch
npm test                  # unit + UI end-to-end suites (isolated temp DB)
npm run test:unit         # business rules only
npm run test:ui           # full browser-level flow (jsdom)
npm run backup            # snapshot data/inventory.db → data/backups/
npm run backup -- --photos --list
```

Requirements: **Node ≥ 22.5** (for `node:sqlite`). No build step, no bundler, no native addons.

### Tests

```bash
npm run test:unit        # business rules on SQLite
npm run test:postgres    # the same services on the Postgres dialect (pg-mem)
npm run test:ui          # full browser-level flow (jsdom)
npm test                 # all three (57 tests)
```

---

## Deploying to Vercel with Supabase (persistent data)

The app runs unchanged on Vercel's serverless runtime when `DATABASE_URL` points at Postgres —
`server/db.js` picks the Postgres driver automatically. The Vercel project uses `inventory/` as its
**root directory** (`inventory/vercel.json` sets `outputDirectory: public` and routes `/api/*` to
`api/index.js`).

1. **Create a Supabase project** and run `server/db/schema.postgres.sql` in the SQL editor.
2. **In Vercel → Project → Settings → Environment Variables** set:
   - `DATABASE_URL` — Supabase *connection pooler* string:
     `postgresql://postgres.<ref>:<password>@aws-0-<region>.pooler.supabase.com:6543/postgres`
   - `ADMIN_USERNAME` / `ADMIN_PASSWORD` — first-run admin (default `storeadmin` / `shop12345`)
   - `PUBLIC_BASE_URL` — the public origin, e.g. `https://stockroom-shop.vercel.app`
   - optional `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` for cloud photo storage
3. **Deploy** with root directory `inventory/`. The schema is created on the first `/api` request
   (`db.driver.ready()`), so a fresh database works immediately.

**Photos on serverless:** the Vercel filesystem is read-only/ephemeral, so uploads only survive in
Supabase Storage. Create a public bucket named `product-photos`, then in **Settings → Storage**
choose the Supabase driver (or set `SUPABASE_URL` / `SUPABASE_SERVICE_ROLE_KEY`). Sales, products,
stock history and alerts always persist in Postgres.

---

## What is implemented

### Dashboard (`#/dashboard`)
Total products, total stock quantity, low-stock count, today's sales total, today's units sold,
total stock value (purchase cost basis), plus recent sales and recent stock movements. Seven-day
revenue sparkline and a top-products list.

### Products (`#/products`)
* Add / edit / remove. Removal requires typing the exact product name in the confirm dialog, so a
  mis-click cannot delete a product.
* Fields: name, **multiple photos** (drag/drop or file picker; downscaled in the browser before
  upload), auto **SKU**, editable **producer/manufacturer**, purchase price, selling price, stock
  quantity, **minimum stock alert (default 12)**, description, added date.
* Search by product name / producer / SKU, filters for low stock and in-stock, and sorting by
  newest, oldest or stock level.
* Product page → **Sell** dialog, stock adjust, threshold change, photo gallery, full sales and
  movement history for that product.

### Selling (`Sell` on the product page)
Quantity stepper + optional actual selling price, live total, live "stock after sale" preview.
The server re-checks stock inside a transaction and rejects overselling with HTTP 409; the modal
surfaces the error. A sale stores date, exact time, product name, photo, producer, quantity, unit
price and total, and reduces stock immediately.

### Daily Sales Register (`#/sales`)
Every sale for a chosen date with time, product, photo, producer, quantity, unit price and total,
plus the day's totals. Filter by date, search by product name, edit a sale (quantity/price — stock
is corrected), cancel a sale (stock returned, record kept and flagged), restore it again, and export
the day (or any range) to CSV.

### Low-stock alerts (`#/alerts`)
Fires automatically when stock drops **below 12** (threshold configurable per product). The message
carries product name, producer, remaining quantity and a warning; the first product photo is sent as
media on WhatsApp channels. One alert per low-stock episode — a new alert is only possible after the
product is restocked to/above the threshold. Every attempt is logged with its real outcome.

Supported providers: **MSG91 SMS** (Flow/DLT template or plain send), **MSG91 WhatsApp**, **Twilio
SMS**, **Twilio WhatsApp**, plus a **test** channel. Configure in
*Settings → Alerts & integrations* or through environment variables (`MSG91_AUTH_KEY`,
`MSG91_TEMPLATE_ID`, `MSG91_SENDER_ID`, `TWILIO_ACCOUNT_SID`, …).

> **Honesty guarantee:** if no provider is configured, or the provider rejects the request, the
> delivery row is written as `failed` with the provider's error. The UI never shows "sent" for a
> message that was not accepted by the provider.

### Stock history (`#/stock-history`)
Every activity with date/time, product, previous stock, added stock, sold quantity, resulting stock
and activity type (stock in, sale, edit, correction, delete/restore). Filter by date range and type.

### Reports (`#/reports`)
Revenue, profit, units and sale counts for any range; revenue by day; best sellers; four CSV
downloads (sales, register, stock movements, products) that open cleanly in Excel.

### Settings & backup (`#/settings`)
Shop profile (name, address, phone, timezone, currency), alert recipients and provider keys, admin
password change, storage status, and database backups: create a snapshot, download it, import one
back, plus health information. `npm run backup` does the same from a terminal.

### Design
Mobile-first white / light-grey surfaces with a professional blue accent, green "sufficient" and red
"low stock" states, product cards, dashboards, bottom navigation on phones and a sidebar on desktop.
Installable PWA manifest and icons.

---

## Persistence

Everything lives in `data/`:

```
data/inventory.db      SQLite database (products, photos, sales, movements, alerts, settings, users, sessions)
data/uploads/          product photos served from /uploads/…
data/backups/          database snapshots
```

Data survives refresh, sign-out and server restarts (covered by the restart test). Use
`npm run backup` or *Settings → Backup* to keep copies. To reset the shop, stop the server and delete
`data/inventory.db*`, `data/uploads/*` and `data/backups/*`.

Environment variables: `PORT` (default 4000), `HOST` (default 0.0.0.0), `DATA_DIR`, `DB_PATH`,
`AUTO_BACKUP=0`, `NODE_ENV=production`, plus the provider keys listed in `.env.example`.

---

## Tests

```bash
npm test
```

* `tests/unit.test.js` — time zones, validation, CSV escaping, alert message contents, the one-alert
  per episode state machine, honest failure recording, oversell/atomicity, sale edit guards, SKU
  sequencing, and "delete product keeps its historical sales".
* `tests/ui.e2e.test.js` — boots a real server on a temporary database and drives the app with
  jsdom: sign-in, all eight dashboard metrics, product creation with two photos, multi-photo upload,
  edit, name-typed removal guard, selling through the modal, register rendering, oversell rejection,
  sale edit, cancel/restore, threshold alerts, stock history, reports, CSV download, restock re-arm,
  stock management, every settings tab, backup download and **persistence across a server restart**.

The suite never touches the development database: each run creates its own temp `DATA_DIR` and port.

---

## Project layout

```
inventory/
  server/
    index.js            Express app, static hosting, error handling
    config.js db.js     data paths, schema and migrations
    lib/                time (Asia/Kolkata), validation, upload handling
    services/           auth, storage, products, sales, stock, notifications, reports, backup
    routes/             thin HTTP layer for each area
  public/
    index.html          SPA shell + manifest + icons
    css/app.css         design system
    js/core/            dom, ui (toasts/modals/confirm), api, store, router, layout
    js/pages/           dashboard, products, product form/detail, sales, stock, history, alerts, reports, settings
    js/components/      sell modal
  tests/                unit + jsdom end-to-end suites
  scripts/backup.js     CLI backup
```
