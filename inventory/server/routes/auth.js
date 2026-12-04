'use strict';

const express = require('express');
const config = require('../config');
const auth = require('../services/auth');
const db = require('../db');
const { text } = require('../lib/validate');

const router = express.Router();

function setSessionCookie(res, session) {
  res.cookie(config.SESSION_COOKIE, session.token, auth.cookieOptions(session.expires));
}

router.post('/register', async (req, res, next) => {
  try {
    const username = text(req.body.username, 'Username', { required: true, max: 40, min: 3 }).toLowerCase();
    if (!/^[a-z0-9._-]+$/.test(username)) {
      return res.status(400).json({ error: 'Username can contain letters, numbers, dots, dashes and underscores.' });
    }
    const password = text(req.body.password, 'Password', { required: true, max: 200, min: 6, trim: false });
    const name = text(req.body.name, 'Your name', { max: 80 });
    const user = await auth.register({ username, password, name });
    const session = await auth.createSession(user.id, req.get('user-agent'));
    setSessionCookie(res, session);
    res.status(201).json({ user: auth.publicUser(user) });
  } catch (error) {
    next(error);
  }
});

router.post('/login', async (req, res, next) => {
  try {
    const username = text(req.body.username, 'Username', { required: true, max: 40 }).toLowerCase();
    const password = text(req.body.password, 'Password', { required: true, max: 200, trim: false });
    const user = await auth.login({ username, password });
    const session = await auth.createSession(user.id, req.get('user-agent'));
    setSessionCookie(res, session);
    res.json({ user: auth.publicUser(user) });
  } catch (error) {
    next(error);
  }
});

router.post('/logout', async (req, res, next) => {
  try {
    await auth.destroySession(auth.readToken(req));
    res.clearCookie(config.SESSION_COOKIE, { path: '/' });
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

router.get('/me', async (req, res, next) => {
  try {
    const user = await auth.sessionUser(auth.readToken(req));
    res.json({ user: auth.publicUser(user), hasUsers: (await auth.countUsers()) > 0 });
  } catch (error) {
    next(error);
  }
});

router.post('/password', auth.requireAuth, async (req, res, next) => {
  try {
    const current = text(req.body.currentPassword, 'Current password', { required: true, trim: false });
    const next_ = text(req.body.newPassword, 'New password', { required: true, min: 6, max: 200, trim: false });
    const row = await db.get('SELECT * FROM users WHERE id = ?', req.user.id);
    const ok = await auth.verifyPassword(current, row.password_hash);
    if (!ok) return res.status(400).json({ error: 'Your current password is incorrect.' });
    const hash = await auth.hashPassword(next_);
    await db.run('UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?', hash, db.nowIso(), req.user.id);
    await auth.destroyUserSessions(req.user.id, req.sessionToken);
    res.json({ ok: true });
  } catch (error) {
    next(error);
  }
});

module.exports = router;
