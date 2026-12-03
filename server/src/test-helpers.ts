import { vi, type Mock } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app.js';
import { openDb } from './db.js';
import type { Fetch } from './upstream/http.js';

export interface TestApp {
  app: FastifyInstance;
  fetch: Mock<Fetch>;
  /** Move the injected clock forward. */
  advance: (ms: number) => void;
}

export function createTestApp(start = new Date('2026-06-01T12:00:00Z')): TestApp {
  let nowMs = start.getTime();
  const fetch = vi.fn<Fetch>();
  const app = buildApp({ db: openDb(':memory:'), fetch, now: () => new Date(nowMs) });
  return {
    app,
    fetch,
    advance: (ms) => {
      nowMs += ms;
    },
  };
}

export function jsonResponse(body: unknown, status = 200): Response {
  return Response.json(body, { status });
}
