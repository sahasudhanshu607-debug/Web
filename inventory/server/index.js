'use strict';

const express = require('express');
const path = require('node:path');
const fs = require('node:fs');
const config = require('./config');
const db = require('./db');
const auth = require('./services/auth');
const backup = require('./services/backup');
const storage = require('./services/storage');
const { HttpError } = require('./lib/validate');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true);

app.use(express.json({ limit: '2mb' }));
app.use(express.urlencoded({ extended: true, limit: '2mb' }));

/* ------------------------------- security -------------------------------- */
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader(
    'Content-Security-Policy',
    [
      "default-src 'self'",
      "script-src 'self'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https:",
      "font-src 'self' data:",
      "connect-src 'self'",
      "form-action 'self'",
      "frame-ancestors 'self'",
      "object-src 'none'",
      "base-uri 'self'",
    ].join('; '),
  );
  next();
});

/* --------------------------------- uploads -------------------------------- */
app.use(
  '/uploads',
  express.static(config.UPLOADS_DIR, {
    maxAge: '1y',
    immutable: true,
    index: false,
    dotfiles: 'deny',
    setHeaders(res) {
      res.setHeader('X-Content-Type-Options', 'nosniff');
    },
  }),
);

/* ---------------------------------- auth --------------------------------- */
app.use('/api/auth', require('./routes/auth'));

/* ------------------------------- database -------------------------------- */
// On Postgres the schema is created on first use (cold lambda); SQLite already
// has its tables from the driver's boot. Await it before any handler queries.
app.use('/api', async (req, res, next) => {
  try {
    await db.driver.ready();
    next();
  } catch (error) {
    next(error);
  }
});

/* ------------------------------- protected ------------------------------- */
const api = express.Router();
api.use(auth.requireAuth);
api.use('/dashboard', require('./routes/dashboard'));
api.use('/products', require('./routes/products'));
api.use('/sales', require('./routes/sales'));
api.use('/stock', require('./routes/stock'));
api.use('/low-stock', require('./routes/low-stock'));
api.use('/reports', require('./routes/reports'));
api.use('/settings', require('./routes/settings'));
api.use('/backups', require('./routes/backups'));
api.get('/health', (req, res) => {
  res.json({
    ok: true,
    user: auth.publicUser(req.user),
    database: db.driver.kind,
    storage: storage.storageStatus(),
    time: new Date().toISOString(),
  });
});
app.use('/api', api);

/* --------------------------------- static -------------------------------- */
const PUBLIC_DIR = path.join(config.ROOT, 'public');
app.use(
  express.static(PUBLIC_DIR, {
    index: 'index.html',
    extensions: ['html'],
    maxAge: 0,
    setHeaders(res, filePath) {
      if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
    },
  }),
);

app.use('/api', (req, res) => {
  res.status(404).json({ error: `No API route for ${req.method} ${req.originalUrl}` });
});

// Single-page app: every non-asset path serves the shell.
app.get(/.*/, (req, res, next) => {
  if (/\.[a-z0-9]{2,5}$/i.test(req.path)) return next();
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

/* ------------------------------ error handler ---------------------------- */
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  const status = error.status || (error instanceof HttpError ? error.status : 500);
  if (status >= 500) console.error('[error]', error.stack || error.message);
  res.status(status).json({
    error: status >= 500 && config.IS_PROD ? 'Something went wrong. Please try again.' : error.message,
    code: error.code || (status === 500 ? 'server_error' : 'error'),
    details: error.details || undefined,
  });
});

/* ---------------------------------- boot --------------------------------- */
/** Creates the first account when the shop is empty. Safe to call repeatedly. */
async function ensureFirstUser({ quiet = false } = {}) {
  await db.driver.ready();
  if ((await auth.countUsers()) > 0) return;
  const username = process.env.ADMIN_USERNAME || 'storeadmin';
  const password = process.env.ADMIN_PASSWORD || 'shop12345';
  if (quiet) return;
  try {
    await auth.register({ username, password, name: 'Store Admin' });
    console.log(`[boot] created first account — username "${username}", password "${password}" (change it in Settings)`);
  } catch (error) {
    // A concurrent lambda may have won the race; that is fine.
    if (!/already taken/.test(error.message)) throw error;
  }
}

/* ---------------------------------- boot --------------------------------- */
async function boot() {
  await db.driver.ready();
  await ensureFirstUser();

  if (config.IS_PROD && !process.env.VERCEL && !fs.existsSync(path.join(config.DATA_DIR, '.mounted'))) {
    console.log(`[boot] data directory: ${config.DATA_DIR}`);
  }

  const port = config.PORT;
  const server = app.listen(port, config.HOST, async () => {
    console.log(`\n  StockRoom is running at http://localhost:${port}`);
    console.log(`  Data: ${config.DATA_DIR}`);
    console.log(`  Photos: ${storage.storageStatus().location}\n`);
    backup.runScheduledBackup().catch((error) => console.warn('[backup] failed:', error.message));
  });

  const daily = setInterval(() => {
    backup.runScheduledBackup().catch((error) => console.warn('[backup] failed:', error.message));
  }, 6 * 60 * 60 * 1000);
  daily.unref();

  const shutdown = () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);

  return server;
}

if (require.main === module) {
  boot().catch((error) => {
    console.error('Failed to start:', error);
    process.exit(1);
  });
}

module.exports = { app, boot, ensureFirstUser };
