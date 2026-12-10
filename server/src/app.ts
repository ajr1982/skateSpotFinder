import cookie from '@fastify/cookie';
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import type { HealthResponse } from '@skate/shared';
import { migrateAccounts, type AccountsDb } from './accountsDb.js';
import { createSessionStore } from './auth/sessions.js';
import { createCache, createCacheLookup } from './cache.js';
import type { Db } from './db.js';
import { clientIp, registerProxyGuard } from './proxy.js';
import { registerAuthRoutes } from './routes/auth.js';
import { registerGeocodeRoute } from './routes/geocode.js';
import { registerSavedRoutes } from './routes/saved.js';
import { registerSpotsRoute } from './routes/spots.js';
import { registerWeatherRoute } from './routes/weather.js';
import type { Fetch } from './upstream/http.js';

/**
 * Everything with side effects is passed in, so tests can use an in-memory database,
 * a fake fetch and a fixed clock instead of mocking modules or the network.
 */
export interface AppDeps {
  /** Local SQLite for the upstream cache. */
  db: Db;
  /** Accounts, sessions and saved spots (Turso in production). */
  accounts: AccountsDb;
  fetch: Fetch;
  now: () => Date;
  /** Waits before retrying a failed upstream. Defaults to a real timer; tests pass an instant one. */
  sleep?: (ms: number) => Promise<void>;
  /** Mark the session cookie Secure (HTTPS only). On in production; off for local http. */
  secureCookies?: boolean;
  /** When set, only requests carrying it (from the edge proxy) are served. See proxy.ts. */
  proxySecret?: string;
}

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

// Building the app separately from listen() lets tests use app.inject() without opening a port.
export function buildApp(deps: AppDeps, options: FastifyServerOptions = {}): FastifyInstance {
  const app = Fastify(options);
  const cached = createCache(deps.db, deps.now);
  const findCached = createCacheLookup(deps.db, deps.now);
  const sessions = createSessionStore(deps.accounts, deps.now);
  const behindProxy = Boolean(deps.proxySecret);

  // Runs once before the first request (listen() or a test's inject()).
  app.addHook('onReady', () => migrateAccounts(deps.accounts));
  if (deps.proxySecret) registerProxyGuard(app, deps.proxySecret);
  void app.register(cookie);
  // A second CSRF check behind SameSite cookies, using Fetch Metadata: browsers label every
  // request with where it came from, and a write from another site's page is refused. This
  // doesn't depend on the Host header, which proxies (Vite's included) rewrite. Clients that
  // don't send the header (older browsers, curl) still have the SameSite protection.
  app.addHook('onRequest', async (request, reply) => {
    const site = request.headers['sec-fetch-site'];
    if (UNSAFE_METHODS.has(request.method) && site !== undefined && site !== 'same-origin') {
      return reply.code(403).send({ error: 'Cross-site request refused.' });
    }
  });

  app.get('/api/health', async (): Promise<HealthResponse> => ({ status: 'ok' }));
  registerSpotsRoute(app, { cached, findCached, fetchFn: deps.fetch, sleep: deps.sleep });
  registerGeocodeRoute(app, cached, deps.fetch);
  registerWeatherRoute(app, cached, deps.fetch);
  registerAuthRoutes(app, {
    accounts: deps.accounts,
    clientIp: (request) => clientIp(request, behindProxy),
    sessions,
    now: deps.now,
    secureCookies: deps.secureCookies ?? false,
  });
  registerSavedRoutes(app, { accounts: deps.accounts, sessions, now: deps.now });

  return app;
}
