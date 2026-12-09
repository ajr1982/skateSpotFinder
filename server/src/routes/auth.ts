import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  isCredentials,
  normalizeUsername,
  PASSWORD_MAX,
  validatePassword,
  validateUsername,
  type AccountResponse,
  type MeResponse,
  type ApiError,
} from '@skate/shared';
import { dummyHash, hashPassword, verifyPassword } from '../auth/password.js';
import { SESSION_TTL_MS, type SessionStore, type SessionUser } from '../auth/sessions.js';
import { createAttemptThrottle } from '../auth/throttle.js';
import { isUniqueViolation, rowsOf, type AccountsDb } from '../accountsDb.js';

export const SESSION_COOKIE = 'session';
const WINDOW_MS = 15 * 60 * 1000;
// Per username: argon2 makes each guess slow, and this caps the guesses at one account.
// Trade-off: anyone can lock a known username out for 15 minutes with 10 bad guesses. For a
// hobby app that's better than unlimited guessing; a bigger app might add a CAPTCHA instead.
const MAX_FAILED_LOGINS = 10;
// Per client IP, across sign-in and sign-up: stops one client spraying random usernames (each
// costing a 19 MiB argon2 hash) or creating accounts in bulk. In production the real client IP
// comes from the edge proxy (see clientIp in proxy.ts).
const MAX_AUTH_ATTEMPTS_PER_IP = 30;
const TOO_MANY = 'Too many sign-in attempts. Wait 15 minutes and try again.';
// One message for an unknown username and a wrong password, so neither confirms an account.
const BAD_LOGIN = 'Wrong username or password.';

interface AuthDeps {
  accounts: AccountsDb;
  /** The client's IP address, from the edge proxy when there is one. */
  clientIp: (request: FastifyRequest) => string;
  sessions: SessionStore;
  now: () => Date;
  secureCookies: boolean;
}

type AuthReply = { Reply: AccountResponse | ApiError };

export function registerAuthRoutes(app: FastifyInstance, deps: AuthDeps): void {
  const { accounts, sessions, now } = deps;
  const byUsername = createAttemptThrottle(now, MAX_FAILED_LOGINS, WINDOW_MS);
  const byIp = createAttemptThrottle(now, MAX_AUTH_ATTEMPTS_PER_IP, WINDOW_MS);

  /** Counts the attempt up front (before the slow hash), so parallel requests can't skip it. */
  function allowAttemptFrom(request: FastifyRequest): boolean {
    const ip = deps.clientIp(request);
    if (byIp.isBlocked(ip)) return false;
    byIp.record(ip);
    return true;
  }

  async function findUser(username: string) {
    const [user] = rowsOf<{ id: number; password_hash: string }>(
      await accounts.execute({
        sql: 'SELECT id, password_hash FROM users WHERE username = ?',
        args: [username],
      }),
    );
    return user;
  }

  async function startSession(
    request: FastifyRequest,
    reply: FastifyReply,
    userId: number,
  ): Promise<void> {
    // Replace any session this browser already had rather than leave it live in the table.
    await sessions.destroy(request.cookies[SESSION_COOKIE]);
    reply.setCookie(SESSION_COOKIE, await sessions.create(userId), {
      httpOnly: true, // page scripts can't read it, so an XSS bug can't steal the session
      sameSite: 'lax', // not sent on cross-site POSTs, the main CSRF defence
      secure: deps.secureCookies,
      path: '/api',
      maxAge: SESSION_TTL_MS / 1000,
    });
  }

  app.post<AuthReply>('/api/auth/register', async (request, reply) => {
    if (!isCredentials(request.body)) return badRequest(reply, 'Send a username and password.');
    const problem =
      validateUsername(request.body.username) ?? validatePassword(request.body.password);
    if (problem) return badRequest(reply, problem);
    if (!allowAttemptFrom(request)) return reply.code(429).send({ error: TOO_MANY });

    const username = normalizeUsername(request.body.username);
    if (await findUser(username)) {
      return reply.code(409).send({ error: 'That username is taken.' });
    }

    const hash = await hashPassword(request.body.password);
    let userId: number;
    try {
      const inserted = await accounts.execute({
        sql: 'INSERT INTO users (username, password_hash, created_at) VALUES (?, ?, ?)',
        args: [username, hash, now().getTime()],
      });
      userId = Number(inserted.lastInsertRowid);
    } catch (error) {
      // Two sign-ups for the same name at once: the second loses the UNIQUE race.
      if (isUniqueViolation(error)) {
        return reply.code(409).send({ error: 'That username is taken.' });
      }
      throw error;
    }
    await startSession(request, reply, userId);
    return reply.code(201).send({ user: { username } });
  });

  app.post<AuthReply>('/api/auth/login', async (request, reply) => {
    if (!isCredentials(request.body)) return badRequest(reply, 'Send a username and password.');
    // A username or password no account could have can't be right: refuse it before it
    // reaches the throttle (a 1 MB "username" would otherwise be kept as a key) or argon2.
    if (
      validateUsername(request.body.username) !== null ||
      request.body.password.length > PASSWORD_MAX
    ) {
      return reply.code(401).send({ error: BAD_LOGIN });
    }
    const username = normalizeUsername(request.body.username);
    if (byUsername.isBlocked(username) || !allowAttemptFrom(request)) {
      return reply.code(429).send({ error: TOO_MANY });
    }
    // Counted as a failure until proven otherwise (reset below on success).
    byUsername.record(username);

    const user = await findUser(username);
    const valid = await verifyPassword(
      request.body.password,
      user?.password_hash ?? (await dummyHash()),
    );
    if (!user || !valid) return reply.code(401).send({ error: BAD_LOGIN });
    byUsername.reset(username);
    await startSession(request, reply, user.id);
    return { user: { username } };
  });

  app.post('/api/auth/logout', async (request, reply) => {
    await sessions.destroy(request.cookies[SESSION_COOKIE]);
    reply.clearCookie(SESSION_COOKIE, { path: '/api' });
    return reply.code(204).send();
  });

  // Signed out is a normal answer here, not a 401: the app asks on every load, and an error
  // status would put a red line in every signed-out visitor's console.
  app.get<{ Reply: MeResponse }>('/api/auth/me', async (request) => {
    const user = await sessions.find(request.cookies[SESSION_COOKIE]);
    return { user: user ? { username: user.username } : null };
  });
}

/** The signed-in user for a request, or null. */
export function currentUser(
  request: FastifyRequest,
  sessions: SessionStore,
): Promise<SessionUser | null> {
  return sessions.find(request.cookies[SESSION_COOKIE]);
}

function badRequest(reply: FastifyReply, error: string) {
  return reply.code(400).send({ error });
}
