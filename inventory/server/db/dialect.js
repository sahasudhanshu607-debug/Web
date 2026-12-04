'use strict';

/**
 * Picks the database dialect for this process.
 *
 *   DATABASE_URL set  → Postgres (Supabase) through `pg`; used on Vercel.
 *   otherwise         → local SQLite file through node:sqlite.
 *
 * Both dialects expose the same async surface:
 *   get(sql, ...params) → row | undefined
 *   all(sql, ...params) → rows
 *   run(sql, ...params) → { changes, lastInsertRowid }
 *   exec(sql)           → void (multi-statement, no params)
 *   transaction(fn)     → runs fn inside a transaction, rolls back on throw
 *
 * SQL is written once, in a common subset: `?` placeholders are rewritten to
 * Postgres `$n`, and `INSERT OR IGNORE` / `AUTOINCREMENT` never appear in
 * runtime statements (schema DDL is per dialect).
 */

const usePostgres = Boolean(process.env.DATABASE_URL);

module.exports = usePostgres ? require('./postgres') : require('./sqlite');
module.exports.isPostgres = usePostgres;
