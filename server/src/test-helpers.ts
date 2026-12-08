import { vi, type Mock } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app.js';
import { openDb, type Db } from './db.js';
import type { Fetch } from './upstream/http.js';

export interface TestApp {
  app: FastifyInstance;
  fetch: Mock<Fetch>;
  /** The in-memory database, for checking what was stored. */
  db: Db;
  /** Move the injected clock forward. */
  advance: (ms: number) => void;
}

export function createTestApp(start = new Date('2026-06-01T12:00:00Z')): TestApp {
  let nowMs = start.getTime();
  const fetch = vi.fn<Fetch>();
  const db = openDb(':memory:');
  const app = buildApp({ db, fetch, now: () => new Date(nowMs) });
  return {
    app,
    fetch,
    db,
    advance: (ms) => {
      nowMs += ms;
    },
  };
}

export function jsonResponse(body: unknown, status = 200): Response {
  return Response.json(body, { status });
}

/** Registers a user and returns the Cookie header that signs requests in as them. */
export async function signUp(
  app: FastifyInstance,
  username = 'alex',
  password = 'correct horse',
): Promise<string> {
  const response = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    payload: { username, password },
  });
  if (response.statusCode !== 201) throw new Error(`signUp failed: ${response.body}`);
  return sessionCookie(response.headers['set-cookie']);
}

/** "session=<token>" from a Set-Cookie header, ready to send back as a Cookie header. */
export function sessionCookie(setCookie: string | string[] | undefined): string {
  const header = [setCookie ?? []].flat().find((value) => value.startsWith('session='));
  if (!header) throw new Error('No session cookie was set');
  return header.split(';')[0] ?? '';
}
