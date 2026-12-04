'use strict';

/**
 * Vercel serverless entry point.
 *
 * Vercel serves static files from `public/` and forwards /api/* (plus the
 * SPA fallback) here. This file re-exports the same Express app used by
 * `npm start`, so behaviour is identical; the data layer switches to Postgres
 * automatically because DATABASE_URL is set in the Vercel project.
 */

const { app } = require('../server/index');

module.exports = app;
