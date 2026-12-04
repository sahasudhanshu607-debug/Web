'use strict';

const express = require('express');
const fs = require('node:fs');
const backup = require('../services/backup');
const db = require('../db');
const config = require('../config');
const { HttpError } = require('../lib/validate');

const router = express.Router();

router.get('/', async (req, res, next) => {
  try {
    res.json({ items: await backup.listBackups(), status: backup.automaticBackupStatus() });
  } catch (error) {
    next(error);
  }
});

router.post('/', async (req, res, next) => {
  try {
    const result = await backup.createBackup({ includeImages: Boolean(req.body?.includeImages) });
    res.status(201).json({
      ...result,
      path: undefined,
      download: `/api/backups/${encodeURIComponent(result.name)}/download`,
      sizeLabel: `${(result.size / 1024 / 1024).toFixed(2)} MB`,
    });
  } catch (error) {
    next(error);
  }
});

router.get('/:name/download', async (req, res, next) => {
  try {
    const name = String(req.params.name);
    const filePath = backup.backupPath(name);
    if (!fs.existsSync(filePath)) throw new HttpError(404, 'Backup not found');
    res.download(filePath, name);
  } catch (error) {
    next(error);
  }
});

router.delete('/:name', async (req, res, next) => {
  try {
    const deleted = await backup.deleteBackup(req.params.name);
    res.json({ deleted });
  } catch (error) {
    next(error);
  }
});

/** JSON snapshot (portable export of every table). */
router.get('/snapshot', (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="stockroom-snapshot-${new Date().toISOString().slice(0, 10)}.json"`,
  );
  res.send(JSON.stringify(backup.exportSnapshot(), null, 2));
});

/** Restore from a JSON snapshot (used by the import panel in Settings). */
router.post('/import', async (req, res, next) => {
  try {
    const snapshot = req.body?.snapshot || req.body;
    const mode = req.body?.mode === 'merge' ? 'merge' : 'replace';
    const counts = await backup.importSnapshot(snapshot, { mode });
    res.json({ ok: true, mode, counts });
  } catch (error) {
    next(error);
  }
});

/** Database download straight from the app (consistent snapshot). */
router.get('/database', async (req, res, next) => {
  try {
    const result = await backup.createBackup({ includeImages: false });
    res.download(result.path, 'inventory.db');
  } catch (error) {
    next(error);
  }
});

router.get('/health', async (req, res, next) => {
  try {
    const products = Number((await db.get('SELECT COUNT(*) AS n FROM products')).n);
    const sales = Number((await db.get('SELECT COUNT(*) AS n FROM sales')).n);
    const writes = Number((await db.get('SELECT COUNT(*) AS n FROM stock_movements')).n);
    res.json({
      ok: true,
      database: db.driver.kind,
      dbPath: db.driver.kind === 'sqlite' ? config.DB_PATH : null,
      tables: { products, sales, movements: writes },
    });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
