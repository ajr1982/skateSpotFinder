import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { isUniqueViolation, openAccountsDb } from './accountsDb.js';
import { buildApp } from './app.js';
import { openDb } from './db.js';
import { createTestApp, signUp } from './test-helpers.js';
import type { Fetch } from './upstream/http.js';

const SECRET = 'a-long-random-secret';

describe('behind the edge proxy', () => {
  it('refuses requests without the proxy secret, except the health check', async () => {
    const { app } = createTestApp(undefined, { proxySecret: SECRET });

    const direct = await app.inject({ url: '/api/auth/me' });
    const wrong = await app.inject({ url: '/api/auth/me', headers: { 'x-proxy-secret': 'nope' } });
    const viaProxy = await app.inject({
      url: '/api/auth/me',
      headers: { 'x-proxy-secret': SECRET },
    });
    const health = await app.inject({ url: '/api/health' });

    expect(direct.statusCode).toBe(403);
    expect(wrong.statusCode).toBe(403);
    expect(viaProxy.json()).toEqual({ user: null }); // through: just not signed in
    expect(health.statusCode).toBe(200);
  });

  it("throttles by the client IP the proxy reports, not the proxy's own address", async () => {
    const { app } = createTestApp(undefined, { proxySecret: SECRET });
    const login = (ip: string) =>
      app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { 'x-proxy-secret': SECRET, 'x-client-ip': ip },
        payload: { username: `user${Math.random().toString(36).slice(2, 8)}`, password: 'nope' },
      });

    for (let i = 0; i < 30; i++) await login('203.0.113.1');

    expect((await login('203.0.113.1')).statusCode).toBe(429);
    expect((await login('203.0.113.2')).statusCode).toBe(401); // someone else isn't blocked
  });

  it('ignores a client IP header when there is no proxy (anyone could send one)', async () => {
    const { app } = createTestApp();
    const login = (ip: string) =>
      app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { 'x-client-ip': ip },
        payload: { username: `user${Math.random().toString(36).slice(2, 8)}`, password: 'nope' },
      });

    for (let i = 0; i < 30; i++) await login(`198.51.100.${i}`);

    expect((await login('198.51.100.99')).statusCode).toBe(429);
  });
});

describe('account data', () => {
  let dir: string | undefined;
  afterEach(() => {
    if (dir) rmSync(dir, { recursive: true, force: true });
  });

  it('survives a server restart (it lives in its own database, not the cache file)', async () => {
    dir = mkdtempSync(join(tmpdir(), 'skate-accounts-'));
    const url = pathToFileURL(join(dir, 'accounts.db')).href;
    const start = () =>
      buildApp({
        db: openDb(':memory:'), // the cache is thrown away, as on the free host
        accounts: openAccountsDb(url),
        fetch: vi.fn<Fetch>(),
        now: () => new Date('2026-06-01T12:00:00Z'),
      });

    const first = start();
    const cookie = await signUp(first);
    await first.close();

    const second = start();
    const me = await second.inject({ url: '/api/auth/me', headers: { cookie } });
    await second.close();

    expect(me.json()).toEqual({ user: { username: 'alex' } });
  });
});

describe('isUniqueViolation', () => {
  it("recognises Turso's remote errors, which have no extendedCode", () => {
    const remote = Object.assign(new Error('SQLITE_CONSTRAINT: UNIQUE constraint failed: x.y'), {
      code: 'SQLITE_CONSTRAINT',
    });
    const local = { code: 'SQLITE_CONSTRAINT', extendedCode: 'SQLITE_CONSTRAINT_UNIQUE' };
    const otherConstraint = Object.assign(new Error('NOT NULL constraint failed: x.y'), {
      code: 'SQLITE_CONSTRAINT',
    });

    expect(isUniqueViolation(remote)).toBe(true);
    expect(isUniqueViolation(local)).toBe(true);
    expect(isUniqueViolation(otherConstraint)).toBe(false);
    expect(isUniqueViolation(new Error('UNIQUE'))).toBe(false);
  });
});
