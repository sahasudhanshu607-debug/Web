'use strict';

/** SQLite dialect for local runs. Synchronous driver wrapped in promises. */

const { DatabaseSync } = require('node:sqlite');
const config = require('../config');
const fs = require('node:fs');
const path = require('node:path');

const schema = fs.readFileSync(path.join(__dirname, 'schema.sqlite.sql'), 'utf8');

const db = new DatabaseSync(config.DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  PRAGMA busy_timeout = 5000;
  PRAGMA synchronous = NORMAL;
`);

db.exec(schema);

/** SQLite has no ILIKE; LIKE is already case-insensitive for ASCII text. */
const normaliseSql = (sql) => sql.replace(/\bILIKE\b/g, 'LIKE');

const statement = (sql) => db.prepare(normaliseSql(sql));

const get = async (sql, ...params) => statement(sql).get(...params);
const all = async (sql, ...params) => statement(sql).all(...params);
const run = async (sql, ...params) => {
  const info = statement(sql).run(...params);
  return { changes: Number(info.changes), lastInsertRowid: Number(info.lastInsertRowid) };
};
const exec = async (sql) => db.exec(normaliseSql(sql));

/** Transaction. Nested calls join the outer transaction (services call each other). */
let depth = 0;
async function transaction(fn) {
  if (depth > 0) {
    depth += 1;
    try {
      return await fn();
    } finally {
      depth -= 1;
    }
  }
  db.exec('BEGIN IMMEDIATE');
  depth = 1;
  try {
    const result = await fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      /* already rolled back */
    }
    throw error;
  } finally {
    depth = 0;
  }
}

const ready = async () => true;

module.exports = { kind: 'sqlite', db, get, all, run, exec, transaction, ready };
