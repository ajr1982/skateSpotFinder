import type { FastifyInstance } from 'fastify';
import { isWithinSpanLimit, type ApiError, type SpotsResponse } from '@skate/shared';
import { bboxKey, parseBBox, snapBBox } from '../bbox.js';
import type { Cached } from '../cache.js';
import { createLimiter } from '../limiter.js';
import { fetchSpots } from '../upstream/overpass.js';
import type { Fetch } from '../upstream/http.js';

const SPOTS_TTL_SECONDS = 24 * 60 * 60;
// The cache stores normalised spots: bump this when normalizeOverpass changes so old entries are ignored.
const SPOTS_CACHE_VERSION = 2;
// Overpass allows about two concurrent queries per IP.
const MAX_CONCURRENT_OVERPASS = 2;

export function registerSpotsRoute(app: FastifyInstance, cached: Cached, fetchFn: Fetch): void {
  const limitOverpass = createLimiter(MAX_CONCURRENT_OVERPASS);

  // `unknown`, not `string`: a repeated param (?bbox=a&bbox=b) arrives as an array.
  app.get<{ Querystring: { bbox?: unknown }; Reply: SpotsResponse | ApiError }>(
    '/api/spots',
    async (request, reply) => {
      const parsed = parseBBox(request.query.bbox);
      if (!parsed.ok) return reply.code(400).send({ error: parsed.error });
      // Check the requested area, not the snapped one, so it matches the client's own check.
      if (!isWithinSpanLimit(parsed.bbox)) {
        return reply.code(400).send({ error: 'Area too large: zoom in to see spots' });
      }

      const snapped = snapBBox(parsed.bbox);
      try {
        const result = await cached(
          `spots:v${SPOTS_CACHE_VERSION}:${bboxKey(snapped)}`,
          SPOTS_TTL_SECONDS,
          () => limitOverpass(() => fetchSpots(fetchFn, snapped)),
        );
        if (result.stale) request.log.warn({ bbox: snapped }, 'Serving stale spots');
        return {
          spots: result.data,
          fetchedAt: result.fetchedAt.toISOString(),
          stale: result.stale,
        };
      } catch (error) {
        request.log.error(error, 'Overpass request failed');
        return reply
          .code(502)
          .send({ error: 'Spot data is unavailable right now. Try again soon.' });
      }
    },
  );
}
