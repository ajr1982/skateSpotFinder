import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import {
  isCredentials,
  normalizeUsername,
  PASSWORD_MAX,
  validatePassword,
  validateUsername,
  type AccountResponse,
  type ApiError,
} from '@skate/shared';
import { dummyHash, hashPassword, verifyPassword } from '../auth/password.js';
import { SESSION_TTL_MS, type SessionStore, type SessionUser } from '../auth/sessions.js';
import { createAttemptThrottle } from '../auth/throttle.js';
import type { Db } from '../db.js';

export const SESSION_COOKIE = 'session';
const WINDOW_MS = 15 * 60 * 1000;
// Per username: argon2 makes each guess slow, and this caps the guesses at one account.
// Trade-off: anyone can lock a known username out for 15 minutes with 10 bad guesses. For a
// hobby app that's better than unlimited guessing; a bigger app might add a CAPTCHA instead.
const MAX_FAILED_LOGINS = 10;
// Per client IP, across sign-in and sign-up: stops one client spraying random usernames (each
// costing a 19 MiB argon2 hash) or creating accounts in bulk. request.ip is only the real
// client once Fastify's trustProxy is set for the host's proxy (milestone 7).
const MAX_AUTH_ATTEMPTS_PER_IP = 30;
const TOO_MANY = 'Too many sign-in attempts. Wait 15 minutes and try again.';
// One message for an unknown username and a wrong password, so neither confirms an account.
const BAD_LOGIN = 'Wrong username or password.';

interface AuthDeps {
  db: Db;
  sessions: SessionStore;
  now: () => Date;
  secureCookies: boolean;
}

type AuthReply = { Reply: AccountResponse | ApiError };

export function registerAuthRoutes(app: FastifyInstance, deps: AuthDeps): void {
  const { db, sessions, now } = deps;
  const byUsername = createAttemptThrottle(now, MAX_FAILED_LOGINS, WINDOW_MS);
  const byIp = createAttemptThrottle(now, MAX_AUTH_ATTEMPTS_PER_IP, WINDOW_MS);

  /** Counts the attempt up front (before the slow hash), so parallel requests can't skip it. */
  function allowAttemptFrom(request: FastifyRequest): boolean {
    if (byIp.isBlocked(request.ip)) return false;
    byIp.record(request.ip);
    return true;
  }
  const insertUser = db.prepare<[string, string, number]>(
    'INSERT INTO users (username, password_hash, created_at) VALUES (?, ?, ?)',
  );
  const findUser = db.prepare<[string], { id: number; password_hash: string }>(
    'SELECT id, password_hash FROM users WHERE username = ?',
  );

  function startSession(request: FastifyRequest, reply: FastifyReply, userId: number): void {
    // Replace any session this browser already had rather than leave it live in the table.
    sessions.destroy(request.cookies[SESSION_COOKIE]);
    reply.setCookie(SESSION_COOKIE, sessions.create(userId), {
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
    if (findUser.get(username)) return reply.code(409).send({ error: 'That username is taken.' });

    const hash = await hashPassword(request.body.password);
    let userId: number;
    try {
      userId = Number(insertUser.run(username, hash, now().getTime()).lastInsertRowid);
    } catch (error) {
      // Two sign-ups for the same name at once: the second loses the UNIQUE race.
      if (isUniqueViolation(error)) {
        return reply.code(409).send({ error: 'That username is taken.' });
      }
      throw error;
    }
    startSession(request, reply, userId);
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

    const user = findUser.get(username);
    const valid = await verifyPassword(
      request.body.password,
      user?.password_hash ?? (await dummyHash()),
    );
    if (!user || !valid) return reply.code(401).send({ error: BAD_LOGIN });
    byUsername.reset(username);
    startSession(request, reply, user.id);
    return { user: { username } };
  });

  app.post('/api/auth/logout', async (request, reply) => {
    sessions.destroy(request.cookies[SESSION_COOKIE]);
    reply.clearCookie(SESSION_COOKIE, { path: '/api' });
    return reply.code(204).send();
  });

  app.get<AuthReply>('/api/auth/me', async (request, reply) => {
    const user = sessions.find(request.cookies[SESSION_COOKIE]);
    if (!user) return reply.code(401).send({ error: 'Not signed in.' });
    return { user: { username: user.username } };
  });
}

/** The signed-in user for a request, or null. */
export function currentUser(request: FastifyRequest, sessions: SessionStore): SessionUser | null {
  return sessions.find(request.cookies[SESSION_COOKIE]);
}

function badRequest(reply: FastifyReply, error: string) {
  return reply.code(400).send({ error });
}

function isUniqueViolation(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { code?: unknown }).code === 'SQLITE_CONSTRAINT_UNIQUE'
  );
}
