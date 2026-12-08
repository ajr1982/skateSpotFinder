import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';

export type Db = Database.Database;

export function openDb(path: string): Db {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });

  const db = new Database(path);
  // WAL lets reads continue while a write is in progress.
  db.pragma('journal_mode = WAL');
  // SQLite leaves foreign keys off by default; without this, ON DELETE CASCADE does nothing.
  db.pragma('foreign_keys = ON');
  migrate(db);
  return db;
}

function migrate(db: Db): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS cache (
      key TEXT PRIMARY KEY,
      payload_json TEXT NOT NULL,
      fetched_at INTEGER NOT NULL,
      ttl_seconds INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    -- Only a hash of each session token is stored, so a copy of the database can't be used to
    -- sign in as anyone.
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
    -- Expired sessions are swept by expires_at; deleting a user cascades by user_id.
    CREATE INDEX IF NOT EXISTS sessions_expires ON sessions(expires_at);
    CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);
  `);
}
