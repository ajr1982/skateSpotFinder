import { createClient, type Client, type ResultSet } from '@libsql/client';

/**
 * Accounts, sessions and saved spots, in libSQL (SQLite's open fork). Locally it's a file (or
 * memory in tests); in production it's a hosted Turso database, because the free web host
 * wipes its disk on every restart. The upstream cache stays in the local SQLite file (db.ts):
 * losing it only means fetching again.
 */
export type AccountsDb = Client;

export function openAccountsDb(url: string, authToken?: string): AccountsDb {
  return createClient({ url, authToken });
}

/** Creates the tables if they're missing. Safe to run on every start. */
export async function migrateAccounts(db: AccountsDb): Promise<void> {
  await db.executeMultiple(`
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    -- Only a hash of each session token is stored, so a copy of the database can't be used to
    -- sign in as anyone. The REFERENCES clauses document the links; they aren't enforced over
    -- Turso's HTTP protocol (PRAGMA foreign_keys doesn't carry between requests), and nothing
    -- deletes users yet. A "delete account" feature would delete the rows explicitly.
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL
    );

    -- kind and tags_json go beyond the SPEC's data model: a saved spot keeps its own copy so it
    -- can be scored without the OSM data loaded. osm_id is NULL for custom spots, and SQLite
    -- treats NULLs as distinct, so the UNIQUE constraint only stops an OSM spot being saved twice.
    CREATE TABLE IF NOT EXISTS saved_spots (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      osm_id TEXT,
      name TEXT NOT NULL,
      kind TEXT NOT NULL,
      lat REAL NOT NULL,
      lon REAL NOT NULL,
      tags_json TEXT NOT NULL,
      note TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      UNIQUE (user_id, osm_id)
    );
    CREATE INDEX IF NOT EXISTS saved_spots_user ON saved_spots(user_id);
    CREATE INDEX IF NOT EXISTS sessions_expires ON sessions(expires_at);
    CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
  `);
}

/**
 * Typed rows. libSQL returns generic rows keyed by column name; the SQL that produced them
 * fixes their shape, so the cast is checked by the query, not the compiler.
 */
export function rowsOf<T>(result: ResultSet): T[] {
  return result.rows as unknown as T[];
}

/**
 * A UNIQUE constraint failure (e.g. two sign-ups racing for one username). Locally libSQL sets
 * extendedCode; over Turso's remote protocol only `code` (possibly just SQLITE_CONSTRAINT)
 * arrives, so the message is checked too.
 */
export function isUniqueViolation(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const { code, extendedCode, message } = error as {
    code?: unknown;
    extendedCode?: unknown;
    message?: unknown;
  };
  if (extendedCode === 'SQLITE_CONSTRAINT_UNIQUE' || code === 'SQLITE_CONSTRAINT_UNIQUE') {
    return true;
  }
  return /^SQLITE_CONSTRAINT/.test(String(code)) && /UNIQUE/i.test(String(message));
}
