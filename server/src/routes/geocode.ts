import type { FastifyInstance } from 'fastify';
import type { ApiError, GeocodeResponse } from '@skate/shared';
import type { Cached } from '../cache.js';
import { fetchPlaces } from '../upstream/geocoding.js';
import type { Fetch } from '../upstream/http.js';

// Place coordinates almost never change, so cache searches for a week.
const GEOCODE_TTL_SECONDS = 7 * 24 * 60 * 60;
const MAX_QUERY_LENGTH = 100;

export function registerGeocodeRoute(app: FastifyInstance, cached: Cached, fetchFn: Fetch): void {
  // `unknown`, not `string`: a repeated param (?q=a&q=b) arrives as an array.
  app.get<{ Querystring: { q?: unknown }; Reply: GeocodeResponse | ApiError }>(
    '/api/geocode',
    async (request, reply) => {
      const raw = request.query.q;
      const query = typeof raw === 'string' ? raw.trim() : '';
      if (query === '') return reply.code(400).send({ error: 'q is required' });
      if (query.length > MAX_QUERY_LENGTH) {
        return reply.code(400).send({ error: `q must be at most ${MAX_QUERY_LENGTH} characters` });
      }

      try {
        const result = await cached(`geocode:${query.toLowerCase()}`, GEOCODE_TTL_SECONDS, () =>
          fetchPlaces(fetchFn, query),
        );
        return { results: result.data };
      } catch (error) {
        request.log.error(error, 'Geocoding request failed');
        return reply
          .code(502)
          .send({ error: 'Place search is unavailable right now. Try again soon.' });
      }
    },
  );
}
