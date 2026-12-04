'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const zlib = require('node:zlib');
const { pipeline } = require('node:stream/promises');
const db = require('../db');
const config = require('../config');

/**
 * Backups are standard SQLite database files. SQLite exposes an online backup
 * API which produces a consistent snapshot while the app keeps writing.
 */

function stamp() {
  return new Date().toISOString().replace(/[:.]/g, '-').replace('T', '_').slice(0, 19);
}

async function backupFileName(prefix = 'inventory') {
  const ext = db.driver.kind === 'sqlite' ? 'db' : 'json';
  return `${prefix}-${stamp()}.${ext}`;
}

async function createBackup({ includeImages = false } = {}) {
  const name = await backupFileName();
  const target = path.join(config.BACKUPS_DIR, name);
  await dbBackupTo(target);
  let size = (await fsp.stat(target)).size;
  let finalPath = target;
  let finalName = name;

  if (includeImages) {
    const zipName = `${name.replace(/\.[a-z]+$/, '')}.tar.gz`;
    const zipPath = path.join(config.BACKUPS_DIR, zipName);
    await createTarGz(zipPath, [
      { name: db.driver.kind === 'sqlite' ? 'inventory.db' : 'inventory.json', file: target },
      ...(fs.existsSync(config.UPLOADS_DIR)
        ? fs
            .readdirSync(config.UPLOADS_DIR)
            .filter((f) => f !== '.gitkeep')
            .map((f) => ({ name: `uploads/${f}`, file: path.join(config.UPLOADS_DIR, f) }))
        : []),
    ]);
    await fsp.rm(target, { force: true });
    size = (await fsp.stat(zipPath)).size;
    finalPath = zipPath;
    finalName = zipName;
  }

  await db.run(
    `INSERT INTO settings (key, value, updated_at) VALUES ('backup.last', ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    JSON.stringify({ name: finalName, size, at: new Date().toISOString(), includeImages }),
    db.nowIso(),
  );
  return { name: finalName, path: finalPath, size, includeImages, at: new Date().toISOString() };
}

async function dbBackupTo(target) {
  // SQLite exposes an online backup API; use it when it is available, otherwise
  // VACUUM INTO produces the same consistent snapshot. Postgres has no file
  // snapshot, so callers get a logical JSON export instead.
  await db.driver.ready?.();
  if (db.driver.kind === 'sqlite') {
    if (typeof db.driver.db.backup === 'function') {
      await db.driver.db.backup(target);
      return target;
    }
    const safe = target.replace(/'/g, "''");
    await db.exec(`VACUUM INTO '${safe}'`);
    return target;
  }
  const tables = ['settings', 'users', 'products', 'product_photos', 'sales', 'stock_movements', 'low_stock_alerts'];
  const dump = {};
  for (const table of tables) dump[table] = await db.all(`SELECT * FROM ${table}`);
  await fsp.writeFile(target, JSON.stringify({ format: 'stockroom-json', exportedAt: db.nowIso(), tables: dump }, null, 1));
  return target;
}

/** Minimal, dependency-free tar.gz writer (ustar headers + gzip). */
async function createTarGz(outPath, entries) {
  const gzip = zlib.createGzip({ level: 9 });
  const out = fs.createWriteStream(outPath);
  const done = pipeline(gzip, out);
  const now = Math.floor(Date.now() / 1000);
  const pad = (buf, size) => {
    const len = Buffer.byteLength(buf);
    const out = Buffer.alloc(size, 0);
    Buffer.from(buf).copy(out, 0, 0, Math.min(len, size));
    return out;
  };
  const octal = (n, len) => n.toString(8).padStart(len - 1, '0') + '\0';

  for (const entry of entries) {
    const stat = await fsp.stat(entry.file);
    const name = entry.name.slice(0, 99);
    const header = Buffer.alloc(512, 0);
    pad(name, 100).copy(header, 0);
    pad(octal(0o644, 8), 8).copy(header, 100);
    pad(octal(0, 8), 8).copy(header, 108);
    pad(octal(0, 8), 8).copy(header, 116);
    pad(octal(stat.size, 12), 12).copy(header, 124);
    pad(octal(now, 12), 12).copy(header, 136);
    header.fill(0x20, 148, 156); // checksum field = spaces while calculating
    header.write('0', 156, 'ascii');
    header.write('ustar\0', 257, 'ascii');
    header.write('00', 263, 'ascii');
    let sum = 0;
    for (const byte of header) sum += byte;
    pad(sum.toString(8).padStart(6, '0') + '\0 ', 8).copy(header, 148);
    gzip.write(header);
    await pipeline(fs.createReadStream(entry.file), gzip, { end: false });
    const remainder = stat.size % 512;
    if (remainder !== 0) gzip.write(Buffer.alloc(512 - remainder, 0));
  }
  gzip.write(Buffer.alloc(1024, 0));
  gzip.end();
  await done;
}

async function listBackups() {
  const files = await fsp.readdir(config.BACKUPS_DIR).catch(() => []);
  const out = [];
  for (const file of files.filter((f) => /\.(db|json|tar\.gz)$/.test(f))) {
    const stat = await fsp.stat(path.join(config.BACKUPS_DIR, file)).catch(() => null);
    if (stat) out.push({ name: file, size: stat.size, at: stat.mtime.toISOString() });
  }
  return out.sort((a, b) => (a.at < b.at ? 1 : -1));
}

async function deleteBackup(name) {
  const safe = path.basename(String(name));
  if (!/\.(db|json|tar\.gz)$/.test(safe)) return false;
  await fsp.rm(path.join(config.BACKUPS_DIR, safe), { force: true });
  return true;
}

const backupPath = (name) => path.join(config.BACKUPS_DIR, path.basename(String(name)));

/**
 * Nightly automatic backup; keeps the most recent 14 files.
 * Called once on boot and then every 24 hours.
 */
async function runScheduledBackup() {
  const settings = await db.getSettings();
  if (settings['backup']?.autoDaily === false || !config.AUTO_BACKUP) return null;
  const last = await db.getSetting('backup.lastAuto');
  if (last && Date.now() - new Date(last).getTime() < 20 * 60 * 60 * 1000) return null;
  const result = await createBackup({ includeImages: Boolean(settings['backup']?.includeImages) });
  await db.setSetting('backup.lastAuto', result.at);
  const files = await listBackups();
  for (const old of files.slice(14)) await deleteBackup(old.name).catch(() => {});
  console.log(`[backup] automatic snapshot ${result.name} (${Math.round(result.size / 1024)} KB)`);
  return result;
}

async function automaticBackupStatus() {
  const settings = await db.getSettings();
  return {
    enabled: config.AUTO_BACKUP && settings['backup']?.autoDaily !== false,
    includeImages: Boolean(settings['backup']?.includeImages),
    lastAuto: await db.getSetting('backup.lastAuto') || null,
    last: await db.getSetting('backup.last') || null,
    directory: config.BACKUPS_DIR,
    retention: 14,
  };
}

/** Full JSON snapshot for portable exports. */
async function exportSnapshot({ includeImages = false } = {}) {
  const tables = ['products', 'product_photos', 'sales', 'stock_movements', 'low_stock_alerts'];
  const data = { app: 'StockRoom', version: 1, exportedAt: new Date().toISOString() };
  for (const table of tables) data[table] = await db.all(`SELECT * FROM ${table}`);
  data.settings = {};
  for (const row of await db.all('SELECT key, value FROM settings')) {
    if (row.key.startsWith('integrations') || row.key === 'storage') continue;
    try {
      data.settings[row.key] = JSON.parse(row.value);
    } catch {
      data.settings[row.key] = row.value;
    }
  }
  if (!includeImages) {
    data.product_photos = data.product_photos.map(({ ...p }) => p);
  }
  return data;
}

async function importSnapshot(snapshot, { mode = 'replace' } = {}) {
  if (!snapshot || !Array.isArray(snapshot.products)) {
    throw new Error('That file is not a StockRoom export (products array missing).');
  }
  const counts = {};
  await db.transaction(async () => {
    if (mode === 'replace') {
      for (const t of ['sales', 'stock_movements', 'low_stock_alerts', 'product_photos', 'products']) {
        await db.run(`DELETE FROM ${t}`);
      }
    }
    for (const table of ['products', 'product_photos', 'sales', 'stock_movements', 'low_stock_alerts']) {
      const rows = snapshot[table] || [];
      counts[table] = 0;
      for (const row of rows) {
        const keys = Object.keys(row);
        if (!keys.length) continue;
        const placeholders = keys.map(() => '?').join(',');
        try {
          await db.run(
            `INSERT INTO ${table} (${keys.join(',')}) VALUES (${placeholders})
             ON CONFLICT(id) DO UPDATE SET ${keys.filter((k) => k !== 'id').map((k) => `${k} = excluded.${k}`).join(', ')}`,
            ...keys.map((k) => (row[k] === undefined ? null : row[k])),
          );
          counts[table] += 1;
        } catch (error) {
          console.warn(`[import] skipped row in ${table}: ${error.message}`);
        }
      }
    }
  });
  return counts;
}

module.exports = {
  createBackup,
  listBackups,
  deleteBackup,
  backupPath,
  runScheduledBackup,
  automaticBackupStatus,
  exportSnapshot,
  importSnapshot,
};
