'use strict';

const path = require('node:path');
const fs = require('node:fs');

const ROOT = path.join(__dirname, '..');
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const BACKUPS_DIR = path.join(DATA_DIR, 'backups');
const DB_PATH = process.env.DB_PATH ? path.resolve(process.env.DB_PATH) : path.join(DATA_DIR, 'inventory.db');

for (const dir of [DATA_DIR, UPLOADS_DIR, BACKUPS_DIR]) {
  fs.mkdirSync(dir, { recursive: true });
}

const MAX_PHOTO_BYTES = 6 * 1024 * 1024; // 6 MB per photo (client downscales before upload)
const MAX_PHOTOS_PER_PRODUCT = 8;

module.exports = {
  ROOT,
  DATA_DIR,
  UPLOADS_DIR,
  BACKUPS_DIR,
  DB_PATH,
  PORT: Number(process.env.PORT) || 4000,
  HOST: process.env.HOST || '0.0.0.0',
  MAX_PHOTO_BYTES,
  MAX_PHOTOS_PER_PRODUCT,
  SESSION_COOKIE: 'stockroom_session',
  SESSION_DAYS: 30,
  IS_PROD: process.env.NODE_ENV === 'production',
  AUTO_BACKUP: process.env.AUTO_BACKUP !== '0',
  // Server-side secret fallbacks. Values saved in Settings override these.
  ENV: {
    MSG91_AUTH_KEY: process.env.MSG91_AUTH_KEY || '',
    MSG91_TEMPLATE_ID: process.env.MSG91_TEMPLATE_ID || '',
    MSG91_SENDER_ID: process.env.MSG91_SENDER_ID || '',
    MSG91_WHATSAPP_NUMBER: process.env.MSG91_WHATSAPP_NUMBER || '',
    MSG91_WHATSAPP_TEMPLATE: process.env.MSG91_WHATSAPP_TEMPLATE || '',
    TWILIO_ACCOUNT_SID: process.env.TWILIO_ACCOUNT_SID || '',
    TWILIO_AUTH_TOKEN: process.env.TWILIO_AUTH_TOKEN || '',
    TWILIO_FROM: process.env.TWILIO_FROM || '',
    TWILIO_WHATSAPP_FROM: process.env.TWILIO_WHATSAPP_FROM || '',
    SUPABASE_URL: process.env.SUPABASE_URL || '',
    SUPABASE_SERVICE_ROLE_KEY: process.env.SUPABASE_SERVICE_ROLE_KEY || '',
    SUPABASE_BUCKET: process.env.SUPABASE_BUCKET || 'product-photos',
  },
};
