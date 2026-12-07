import type { FastifyInstance } from 'fastify';
import { weatherCell, type ApiError, type WeatherResponse } from '@skate/shared';
import type { Cached } from '../cache.js';
import { fetchForecast } from '../upstream/openMeteo.js';
import type { Fetch } from '../upstream/http.js';

// Forecasts update roughly hourly; 30 minutes keeps scores current without hammering Open-Meteo.
const WEATHER_TTL_SECONDS = 30 * 60;
// Bump when normalizeOpenMeteo's output changes, so old cache entries are ignored.
// v2: precipitation shifted to mean the hour starting at `time`. v3: adds utcOffsetSeconds.
const WEATHER_CACHE_VERSION = 3;

export function registerWeatherRoute(app: FastifyInstance, cached: Cached, fetchFn: Fetch): void {
  // `unknown`, not `string`: a repeated param (?lat=1&lat=2) arrives as an array.
  app.get<{ Querystring: { lat?: unknown; lon?: unknown }; Reply: WeatherResponse | ApiError }>(
    '/api/weather',
    async (request, reply) => {
      const lat = parseCoordinate(request.query.lat, 90);
      const lon = parseCoordinate(request.query.lon, 180);
      if (lat === null || lon === null) {
        return reply.code(400).send({ error: 'lat (-90..90) and lon (-180..180) are required' });
      }

      // Snap to the weather cell so nearby spots share one upstream call and cache entry.
      const cell = weatherCell(lat, lon);
      try {
        const result = await cached(
          `weather:v${WEATHER_CACHE_VERSION}:${cell.lat},${cell.lon}`,
          WEATHER_TTL_SECONDS,
          () => fetchForecast(fetchFn, cell.lat, cell.lon),
        );
        if (result.stale) request.log.warn({ cell }, 'Serving stale weather');
        return {
          ...cell,
          hours: result.data.hours,
          utcOffsetSeconds: result.data.utcOffsetSeconds,
          fetchedAt: result.fetchedAt.toISOString(),
          stale: result.stale,
        };
      } catch (error) {
        request.log.error(error, 'Forecast request failed');
        return reply
          .code(502)
          .send({ error: 'Weather data is unavailable right now. Try again soon.' });
      }
    },
  );
}

function parseCoordinate(raw: unknown, limit: number): number | null {
  if (typeof raw !== 'string' || raw.trim() === '') return null;
  const value = Number(raw);
  return Number.isFinite(value) && Math.abs(value) <= limit ? value : null;
}
