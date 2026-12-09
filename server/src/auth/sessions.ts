import { createHash, randomBytes } from 'node:crypto';
import { rowsOf, type AccountsDb } from '../accountsDb.js';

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
export function createSessionStore(db: AccountsDb, now: () => Date) {
  const remove = (token: string) =>
    db.execute({ sql: 'DELETE FROM sessions WHERE token_hash = ?', args: [hashToken(token)] });

  return {
    /** Starts a session and returns the token for the cookie. */
    async create(userId: number): Promise<string> {
      const token = randomBytes(32).toString('base64url');
      const start = now().getTime();
      // Expired sessions are cleared here rather than by a timer: cheap, and nothing to
      // schedule. One batch, so it's one round trip to the hosted database.
      await db.batch(
        [
          { sql: 'DELETE FROM sessions WHERE expires_at <= ?', args: [start] },
          {
            sql: 'INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
            args: [hashToken(token), userId, start, start + SESSION_TTL_MS],
          },
        ],
        'write',
      );
      return token;
    },

    /** The signed-in user, or null for a missing, unknown or expired token. */
    async find(token: string | undefined): Promise<SessionUser | null> {
      if (!token) return null;
      const [row] = rowsOf<{ id: number; username: string; expires_at: number }>(
        await db.execute({
          sql: `SELECT users.id, users.username, sessions.expires_at
                FROM sessions JOIN users ON users.id = sessions.user_id
                WHERE sessions.token_hash = ?`,
          args: [hashToken(token)],
        }),
      );
      if (!row) return null;
      if (row.expires_at <= now().getTime()) {
        await remove(token);
        return null;
      }
      return { id: row.id, username: row.username };
    },

    async destroy(token: string | undefined): Promise<void> {
      if (token) await remove(token);
    },
  };
}

export type SessionStore = ReturnType<typeof createSessionStore>;

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
