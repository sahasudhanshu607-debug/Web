'use strict';

/**
 * Photo storage. Local disk is the out-of-the-box driver; Supabase Storage is
 * supported as a cloud driver so photos survive redeploys and are shared
 * between instances. Photos are stored by key; public URLs are resolved at
 * read time so switching drivers does not break existing rows.
 */

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const config = require('../config');
const db = require('../db');
const { HttpError } = require('../lib/validate');

const EXT_BY_MIME = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
};

const localPath = (key) => path.join(config.UPLOADS_DIR, path.basename(String(key)));

function resolveStorageConfig() {
  const saved = db.getSetting('storage') || {};
  const env = config.ENV;
  const supabaseUrl = (saved.supabaseUrl || env.SUPABASE_URL || '').replace(/\/+$/, '');
  const supabaseKey = saved.supabaseKey || env.SUPABASE_SERVICE_ROLE_KEY || '';
  // An explicit choice in Settings always wins. Otherwise uploads go to the
  // cloud as soon as credentials exist, because a serverless filesystem cannot
  // keep photos between deployments.
  const driver = saved.driver === 'supabase' || saved.driver === 'local'
    ? saved.driver
    : supabaseUrl && supabaseKey
      ? 'supabase'
      : 'local';
  return {
    driver,
    supabaseUrl,
    supabaseKey,
    bucket: saved.bucket || env.SUPABASE_BUCKET || 'product-photos',
  };
}

function storageStatus() {
  const cfg = resolveStorageConfig();
  const configured = cfg.driver === 'supabase' && Boolean(cfg.supabaseUrl && cfg.supabaseKey);
  let localCount = 0;
  try {
    localCount = fs.readdirSync(config.UPLOADS_DIR).filter((f) => f && f !== '.gitkeep').length;
  } catch {
    localCount = 0;
  }
  return {
    driver: configured ? 'supabase' : 'local',
    requestedDriver: cfg.driver,
    configured,
    bucket: cfg.bucket,
    location: configured ? `${cfg.supabaseUrl}/storage/v1/object/public/${cfg.bucket}` : 'Local disk (data/uploads)',
    localFiles: localCount,
  };
}

function newKey(originalName = '', mime = 'image/jpeg') {
  const ext = EXT_BY_MIME[mime] || path.extname(originalName).replace('.', '').toLowerCase() || 'jpg';
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  return `${stamp}-${crypto.randomBytes(10).toString('hex')}.${ext}`;
}

function publicUrl(key) {
  if (!key) return null;
  const cfg = resolveStorageConfig();
  if (cfg.driver === 'supabase' && cfg.supabaseUrl && cfg.supabaseKey) {
    return `${cfg.supabaseUrl}/storage/v1/object/public/${cfg.bucket}/${encodeURIComponent(key)}`;
  }
  return `/uploads/${encodeURIComponent(key)}`;
}

function ensureBucket(cfg) {
  // Create the bucket if it is missing; ignore "already exists".
  return fetch(`${cfg.supabaseUrl}/storage/v1/bucket`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${cfg.supabaseKey}`,
      apikey: cfg.supabaseKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ id: cfg.bucket, name: cfg.bucket, public: true }),
  }).catch(() => null);
}

/** Persist a buffer; returns { key, url, driver }. */
async function save(buffer, { originalName = '', mime = 'image/jpeg' } = {}) {
  const key = newKey(originalName, mime);
  const cfg = resolveStorageConfig();

  if (cfg.driver === 'supabase' && cfg.supabaseUrl && cfg.supabaseKey) {
    const endpoint = `${cfg.supabaseUrl}/storage/v1/object/${cfg.bucket}/${encodeURIComponent(key)}`;
    let response;
    try {
      response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.supabaseKey}`,
          apikey: cfg.supabaseKey,
          'Content-Type': mime,
          'x-upsert': 'true',
        },
        body: buffer,
      });
    } catch (error) {
      throw new HttpError(502, `Cloud photo storage is unreachable: ${error.message}`, { code: 'storage_error' });
    }
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      if (response.status === 404) await ensureBucket(cfg);
      const retry = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.supabaseKey}`,
          apikey: cfg.supabaseKey,
          'Content-Type': mime,
          'x-upsert': 'true',
        },
        body: buffer,
      }).catch(() => null);
      if (!retry || !retry.ok) {
        throw new HttpError(502, `Cloud photo upload failed (${response.status}). ${detail.slice(0, 200)}`, {
          code: 'storage_error',
        });
      }
    }
    return { key, url: publicUrl(key), driver: 'supabase' };
  }

  await fsp.writeFile(localPath(key), buffer);
  return { key, url: publicUrl(key), driver: 'local' };
}

/** Read bytes for a key (used by backups and Supabase mirroring). */
async function read(key) {
  const file = localPath(key);
  try {
    return await fsp.readFile(file);
  } catch {
    return null;
  }
}

function exists(key) {
  try {
    return fs.existsSync(localPath(key));
  } catch {
    return false;
  }
}

async function remove(key) {
  if (!key) return;
  const cfg = resolveStorageConfig();
  if (cfg.driver === 'supabase' && cfg.supabaseUrl && cfg.supabaseKey) {
    await fetch(`${cfg.supabaseUrl}/storage/v1/object/${cfg.bucket}/${encodeURIComponent(key)}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${cfg.supabaseKey}`, apikey: cfg.supabaseKey },
    }).catch(() => null);
    return;
  }
  await fsp.rm(localPath(key), { force: true }).catch(() => null);
}

async function testSupabase(cfgIn) {
  const cfg = cfgIn || resolveStorageConfig();
  const url = String(cfg.supabaseUrl || '').replace(/\/+$/, '');
  const key = cfg.supabaseKey || '';
  const bucket = cfg.bucket || 'product-photos';
  if (!url || !key) {
    return { ok: false, message: 'Enter both the Supabase project URL and the service role key.' };
  }
  try {
    const response = await fetch(`${url}/storage/v1/bucket/${encodeURIComponent(bucket)}`, {
      headers: { Authorization: `Bearer ${key}`, apikey: key },
    });
    if (response.ok) {
      const info = await response.json().catch(() => ({}));
      return {
        ok: true,
        message: `Connected to bucket "${bucket}"${info.public ? ' (public)' : ''}.`,
        bucketPublic: Boolean(info.public),
      };
    }
    if (response.status === 400 || response.status === 404) {
      const created = await ensureBucket({ ...cfg, bucket });
      if (created && created.ok) return { ok: true, message: `Bucket "${bucket}" created.`, bucketPublic: true };
      const body = created ? await created.text().catch(() => '') : '';
      return { ok: false, message: `Bucket "${bucket}" was not found and could not be created. ${body.slice(0, 200)}` };
    }
    if (response.status === 401 || response.status === 403) {
      return { ok: false, message: 'Supabase rejected the key (401/403). Use the service_role key.' };
    }
    return { ok: false, message: `Supabase responded with HTTP ${response.status}.` };
  } catch (error) {
    return { ok: false, message: `Could not reach ${url}: ${error.message}` };
  }
}

module.exports = {
  save,
  read,
  exists,
  remove,
  publicUrl,
  localPath,
  resolveStorageConfig,
  storageStatus,
  testSupabase,
  newKey,
};
