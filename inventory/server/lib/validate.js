'use strict';

class HttpError extends Error {
  constructor(status, message, { code = null, details = null } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const bad = (message, details) => new HttpError(400, message, { code: 'validation_error', details });
const notFound = (what = 'Record') => new HttpError(404, `${what} not found`, { code: 'not_found' });
const conflict = (message, details) => new HttpError(409, message, { code: 'conflict', details });

function text(value, field, { required = false, max = 500, min = 0, trim = true } = {}) {
  if (value === undefined || value === null) {
    if (required) throw bad(`${field} is required`);
    return '';
  }
  let str = String(value);
  if (trim) str = str.trim();
  if (required && str.length === 0) throw bad(`${field} is required`);
  if (str.length < min) throw bad(`${field} must be at least ${min} characters`);
  if (str.length > max) throw bad(`${field} must be at most ${max} characters`);
  return str;
}

function number(value, field, { required = false, min = -Infinity, max = Infinity, fallback = 0, decimals = 2 } = {}) {
  if (value === undefined || value === null || value === '') {
    if (required) throw bad(`${field} is required`);
    return fallback;
  }
  const n = Number(value);
  if (!Number.isFinite(n)) throw bad(`${field} must be a number`);
  if (n < min) throw bad(`${field} must be at least ${min}`);
  if (n > max) throw bad(`${field} must be at most ${max}`);
  const factor = 10 ** decimals;
  return Math.round(n * factor) / factor;
}

function integer(value, field, opts = {}) {
  if (value === undefined || value === null || value === '') {
    if (opts.required) throw bad(`${field} is required`);
    return opts.fallback ?? 0;
  }
  const raw = Number(value);
  if (!Number.isFinite(raw)) throw bad(`${field} must be a number`);
  // Check integrality before rounding, so 2.5 cannot silently become 3.
  if (!Number.isInteger(raw)) throw bad(`${field} must be a whole number`);
  return number(raw, field, opts);
}

function oneOf(value, field, allowed, fallback) {
  if (value === undefined || value === null || value === '') {
    if (fallback !== undefined) return fallback;
    throw bad(`${field} is required`);
  }
  if (!allowed.includes(value)) throw bad(`${field} must be one of: ${allowed.join(', ')}`);
  return value;
}

function bool(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  if (typeof value === 'boolean') return value;
  return ['1', 'true', 'yes', 'on'].includes(String(value).toLowerCase());
}

function id(value, field = 'id') {
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw bad(`${field} is invalid`);
  return n;
}

module.exports = { HttpError, bad, notFound, conflict, text, number, integer, oneOf, bool, id };
