'use strict';

/**
 * Time-zone aware helpers. The shop runs on a single time zone (default
 * Asia/Kolkata); "today" for the daily register must always mean *shop* today,
 * not the server's UTC date.
 */

const DEFAULT_TZ = 'Asia/Kolkata';

function safeZone(tz) {
  try {
    new Intl.DateTimeFormat('en-CA', { timeZone: tz }).format(new Date());
    return tz;
  } catch {
    return DEFAULT_TZ;
  }
}

/** YYYY-MM-DD in the shop's time zone. */
function shopDate(date = new Date(), tz = DEFAULT_TZ) {
  const zone = safeZone(tz);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: zone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date instanceof Date ? date : new Date(date));
  const get = (type) => parts.find((p) => p.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

/** Human date + time in the shop's time zone, e.g. "04 Dec 2026, 4:32 pm". */
function formatShopDateTime(date, tz = DEFAULT_TZ, opts = {}) {
  const zone = safeZone(tz);
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: zone,
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    ...opts,
  }).format(date instanceof Date ? date : new Date(date));
}

/** 24h time in shop zone, e.g. "16:32". */
function shopTime(date, tz = DEFAULT_TZ) {
  const zone = safeZone(tz);
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date instanceof Date ? date : new Date(date));
}

/** ISO date (YYYY-MM-DD) or datetime -> Date, or null when unparseable. */
function parseDateInput(value) {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value;
  const str = String(value).trim();
  // A bare YYYY-MM-DD is treated as local midnight (shop time is applied by caller).
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    const d = new Date(`${str}T00:00:00.000Z`);
    return Number.isNaN(d.getTime()) ? null : d;
  }
  const d = new Date(str);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "15:42" for a given timestamp (shop zone) — used in CSV / receipts. */
function shopClock(date, tz = DEFAULT_TZ) {
  return shopTime(date, tz);
}

/** Strict YYYY-MM-DD check that rejects rolled-over dates like 2026-02-30. */
function isValidDateString(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return false;
  return date.toISOString().slice(0, 10) === value;
}

function addDays(dateStr, days) {
  const d = new Date(`${dateStr}T00:00:00.000Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function dayRange(from, to) {
  const out = [];
  let cur = from;
  let guard = 0;
  while (cur <= to && guard < 400) {
    out.push(cur);
    cur = addDays(cur, 1);
    guard += 1;
  }
  return out;
}

/** Last N shop dates ending at `end` (inclusive), oldest first. */
function lastShopDates(n, tz = DEFAULT_TZ, end = new Date()) {
  const today = shopDate(end, tz);
  return Array.from({ length: n }, (_, i) => addDays(today, i - (n - 1)));
}

module.exports = {
  DEFAULT_TZ,
  safeZone,
  shopDate,
  shopTime,
  shopClock,
  formatShopDateTime,
  parseDateInput,
  isValidDateString,
  addDays,
  dayRange,
  lastShopDates,
};
