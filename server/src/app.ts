import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import type { HealthResponse } from '@skate/shared';

// Building the app separately from listen() lets tests use app.inject() without opening a port.
export function buildApp(options: FastifyServerOptions = {}): FastifyInstance {
  const app = Fastify(options);

  app.get('/api/health', async (): Promise<HealthResponse> => ({ status: 'ok' }));

  return app;
}
