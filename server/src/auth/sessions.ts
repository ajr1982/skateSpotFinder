import { createHash, randomBytes } from 'node:crypto';
import type { Db } from '../db.js';

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface SessionUser {
  id: number;
  username: string;
}

/**
 * Server-side sessions: the cookie holds a random token, and the database holds its SHA-256.
 * Unlike a JWT, a session can be revoked (sign out deletes the row), and there's no signing
 * key to manage. A plain hash is enough here: the token is 256 random bits, not a password.
 */
export function createSessionStore(db: Db, now: () => Date) {
  const insert = db.prepare(
    'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
  );
  const select = db.prepare<[string], { id: number; username: string; expires_at: number }>(`
    SELECT users.id, users.username, sessions.expires_at
    FROM sessions JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_hash = ?
  `);
  const remove = db.prepare('DELETE FROM sessions WHERE token_hash = ?');
  const removeExpired = db.prepare('DELETE FROM sessions WHERE expires_at <= ?');

  return {
    /** Starts a session and returns the token for the cookie. */
    create(userId: number): string {
      const token = randomBytes(32).toString('base64url');
      const start = now().getTime();
      // Expired sessions are cleared here rather than by a timer: cheap, and nothing to schedule.
      removeExpired.run(start);
      insert.run(hashToken(token), userId, start, start + SESSION_TTL_MS);
      return token;
    },

    /** The signed-in user, or null for a missing, unknown or expired token. */
    find(token: string | undefined): SessionUser | null {
      if (!token) return null;
      const row = select.get(hashToken(token));
      if (!row) return null;
      if (row.expires_at <= now().getTime()) {
        remove.run(hashToken(token));
        return null;
      }
      return { id: row.id, username: row.username };
    },

    destroy(token: string | undefined): void {
      if (token) remove.run(hashToken(token));
    },
  };
}

export type SessionStore = ReturnType<typeof createSessionStore>;

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
