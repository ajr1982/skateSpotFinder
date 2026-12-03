import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import type { HealthResponse } from '@skate/shared';
import { createCache } from './cache.js';
import type { Db } from './db.js';
import { registerGeocodeRoute } from './routes/geocode.js';
import { registerSpotsRoute } from './routes/spots.js';
import { registerWeatherRoute } from './routes/weather.js';
import type { Fetch } from './upstream/http.js';

/**
 * Everything with side effects is passed in, so tests can use an in-memory database,
 * a fake fetch and a fixed clock instead of mocking modules or the network.
 */
export interface AppDeps {
  db: Db;
  fetch: Fetch;
  now: () => Date;
}

// Building the app separately from listen() lets tests use app.inject() without opening a port.
export function buildApp(deps: AppDeps, options: FastifyServerOptions = {}): FastifyInstance {
  const app = Fastify(options);
  const cached = createCache(deps.db, deps.now);

  app.get('/api/health', async (): Promise<HealthResponse> => ({ status: 'ok' }));
  registerSpotsRoute(app, cached, deps.fetch);
  registerGeocodeRoute(app, cached, deps.fetch);
  registerWeatherRoute(app, cached, deps.fetch);

  return app;
}
