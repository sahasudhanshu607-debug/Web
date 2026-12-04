'use strict';

const crypto = require('node:crypto');
const { promisify } = require('node:util');
const db = require('../db');
const config = require('../config');
const { HttpError } = require('../lib/validate');

const scrypt = promisify(crypto.scrypt);

async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await scrypt(password, salt, 64);
  return `scrypt$${salt}$${derived.toString('hex')}`;
}

async function verifyPassword(password, stored) {
  try {
    const [scheme, salt, hash] = String(stored).split('$');
    if (scheme !== 'scrypt' || !salt || !hash) return false;
    const derived = await scrypt(password, salt, 64);
    const expected = Buffer.from(hash, 'hex');
    if (expected.length !== derived.length) return false;
    return crypto.timingSafeEqual(expected, derived);
  } catch {
    return false;
  }
}

const hashToken = (token) => crypto.createHash('sha256').update(token).digest('hex');

function createSession(userId, userAgent = '') {
  const token = crypto.randomBytes(32).toString('base64url');
  const now = new Date();
  const expires = new Date(now.getTime() + config.SESSION_DAYS * 24 * 60 * 60 * 1000);
  db.run(
    'INSERT INTO sessions (token_hash, user_id, created_at, expires_at, user_agent) VALUES (?, ?, ?, ?, ?)',
    hashToken(token),
    userId,
    now.toISOString(),
    expires.toISOString(),
    String(userAgent).slice(0, 200),
  );
  return { token, expires };
}

function sessionUser(token) {
  if (!token) return null;
  const row = db.get(
    `SELECT s.token_hash, s.expires_at, u.id, u.username, u.name
       FROM sessions s JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ?`,
    hashToken(token),
  );
  if (!row) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.run('DELETE FROM sessions WHERE token_hash = ?', row.token_hash);
    return null;
  }
  return { id: row.id, username: row.username, name: row.name };
}

function destroySession(token) {
  if (!token) return;
  db.run('DELETE FROM sessions WHERE token_hash = ?', hashToken(token));
}

function destroyUserSessions(userId, exceptToken = null) {
  if (exceptToken) {
    db.run('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?', userId, hashToken(exceptToken));
  } else {
    db.run('DELETE FROM sessions WHERE user_id = ?', userId);
  }
}

function countUsers() {
  return db.get('SELECT COUNT(*) AS n FROM users').n;
}

const cookieOptions = (expires) => ({
  httpOnly: true,
  sameSite: 'lax',
  secure: false, // preview is served over https via a proxy; SameSite=Lax + httpOnly is enough here
  path: '/',
  expires,
});

function readToken(req) {
  const raw = req.headers.cookie || '';
  for (const part of raw.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === config.SESSION_COOKIE) return decodeURIComponent(rest.join('='));
  }
  return null;
}

/** Express middleware: requires a signed-in user, attaches req.user. */
function requireAuth(req, res, next) {
  const token = readToken(req);
  const user = sessionUser(token);
  if (!user) {
    return res.status(401).json({ error: 'Please sign in to continue.', code: 'unauthorized' });
  }
  req.user = user;
  req.sessionToken = token;
  next();
}

function publicUser(user) {
  if (!user) return null;
  return { id: user.id, username: user.username, name: user.name || user.username };
}

async function register({ username, password, name }) {
  const existing = db.get('SELECT id FROM users WHERE username = ?', username);
  if (existing) throw new HttpError(409, 'That username is already taken.', { code: 'conflict' });
  const passwordHash = await hashPassword(password);
  const now = db.nowIso();
  const result = db.run(
    'INSERT INTO users (username, name, password_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    username,
    name || username,
    passwordHash,
    now,
    now,
  );
  return { id: Number(result.lastInsertRowid), username, name: name || username };
}

async function login({ username, password }) {
  const row = db.get('SELECT * FROM users WHERE username = ?', username);
  const ok = row ? await verifyPassword(password, row.password_hash) : false;
  if (!ok) throw new HttpError(401, 'Incorrect username or password.', { code: 'invalid_credentials' });
  return { id: row.id, username: row.username, name: row.name };
}

module.exports = {
  hashPassword,
  verifyPassword,
  createSession,
  sessionUser,
  destroySession,
  destroyUserSessions,
  countUsers,
  cookieOptions,
  readToken,
  requireAuth,
  publicUser,
  register,
  login,
};
