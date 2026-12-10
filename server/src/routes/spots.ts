import type { FastifyInstance } from 'fastify';
import {
  isWithinSpanLimit,
  type ApiError,
  type BBox,
  type Spot,
  type SpotsResponse,
} from '@skate/shared';
import { bboxKey, containsBBox, isInBBox, parseBBox, parseBBoxKey, snapBBox } from '../bbox.js';
import type { CacheResult, Cached, FindCached } from '../cache.js';
import { createLimiter } from '../limiter.js';
import { fetchSpots } from '../upstream/overpass.js';
import type { Fetch } from '../upstream/http.js';

const SPOTS_TTL_SECONDS = 24 * 60 * 60;
// The cache stores normalised spots: bump this when normalizeOverpass changes so old entries are ignored.
const SPOTS_CACHE_VERSION = 2;
const SPOTS_KEY_PREFIX = `spots:v${SPOTS_CACHE_VERSION}:`;
// Overpass allows about two concurrent queries per IP.
const MAX_CONCURRENT_OVERPASS = 2;

export interface SpotsRouteDeps {
  cached: Cached;
  findCached: FindCached;
  fetchFn: Fetch;
  sleep?: (ms: number) => Promise<void>;
}

export function registerSpotsRoute(
  app: FastifyInstance,
  { cached, findCached, fetchFn, sleep }: SpotsRouteDeps,
): void {
  const limitOverpass = createLimiter(MAX_CONCURRENT_OVERPASS);

  // Any cached area that contains this one, e.g. the wider view the user zoomed in from. Snapped
  // boxes don't nest: zooming into a view that straddles a grid line gives a smaller box with a
  // different key, which would otherwise mean a new Overpass query for data we already have.
  function findCovering(snapped: BBox): (CacheResult<Spot[]> & { key: string }) | null {
    const found = findCached<Spot[]>(SPOTS_KEY_PREFIX, (key) => {
      const area = parseBBoxKey(key.slice(SPOTS_KEY_PREFIX.length));
      return area !== null && containsBBox(area, snapped);
    });
    if (!found) return null;
    // Trim to the requested area by each spot's point. A direct query would also include parks
    // whose outline crosses into the box with their centre outside it, but those markers would be
    // off-screen anyway.
    const data = found.data.filter((spot) => isInBBox(snapped, spot.lat, spot.lon));
    return { data, fetchedAt: found.fetchedAt, stale: found.stale, key: found.key };
  }

  function toResponse(result: CacheResult<Spot[]>): SpotsResponse {
    return { spots: result.data, fetchedAt: result.fetchedAt.toISOString(), stale: result.stale };
  }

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
      const covering = findCovering(snapped);
      if (covering && !covering.stale) return toResponse(covering);

      try {
        const result = await cached(SPOTS_KEY_PREFIX + bboxKey(snapped), SPOTS_TTL_SECONDS, () =>
          fetchSpots(fetchFn, snapped, { sleep, limit: limitOverpass }),
        );
        if (result.stale) request.log.warn({ bbox: snapped }, 'Serving stale spots');
        return toResponse(result);
      } catch (error) {
        request.log.error(error, 'Overpass request failed');
        // An expired wider area still beats an error.
        if (covering) {
          request.log.warn(
            { bbox: snapped, from: covering.key },
            'Serving stale spots from a wider cached area',
          );
          return toResponse(covering);
        }
        return reply
          .code(502)
          .send({ error: 'Spot data is unavailable right now. Try again soon.' });
      }
    },
  );
}
