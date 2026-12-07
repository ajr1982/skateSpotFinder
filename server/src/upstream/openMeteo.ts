import type { WeatherHour } from '@skate/shared';
import { fetchJson, UpstreamError, type Fetch } from './http.js';

export const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
const FORECAST_TIMEOUT_MS = 10_000;

const HOURLY_FIELDS = {
  temperatureC: 'temperature_2m',
  precipitationMm: 'precipitation',
  windKmh: 'wind_speed_10m',
  humidityPct: 'relative_humidity_2m',
} as const;

export function forecastUrl(lat: number, lon: number): string {
  const params = new URLSearchParams({
    latitude: String(lat),
    longitude: String(lon),
    hourly: Object.values(HOURLY_FIELDS).join(','),
    // past_days=1 covers the recent rain the scoring needs; 7 forecast days cover the
    // "best time this week" strip (milestone 4) from the same cached response.
    past_days: '1',
    forecast_days: '7',
    // Unix timestamps are always UTC, so there's no time-zone parsing to get wrong.
    timeformat: 'unixtime',
    // Times stay unix; this adds utc_offset_seconds so the client can label the spot's local days.
    timezone: 'auto',
    wind_speed_unit: 'kmh',
  });
  return `${FORECAST_URL}?${params}`;
}

export interface Forecast {
  hours: WeatherHour[];
  utcOffsetSeconds: number;
}

export async function fetchForecast(fetchFn: Fetch, lat: number, lon: number): Promise<Forecast> {
  return normalizeOpenMeteo(
    await fetchJson(fetchFn, forecastUrl(lat, lon), { timeoutMs: FORECAST_TIMEOUT_MS }),
  );
}

/** Open-Meteo returns parallel arrays (hourly.time[i], hourly.precipitation[i], ...): zip them into hours. */
export function normalizeOpenMeteo(json: unknown): Forecast {
  if (typeof json !== 'object' || json === null) {
    throw new UpstreamError('Unexpected forecast response shape');
  }
  const body = json as {
    error?: unknown;
    reason?: unknown;
    hourly?: Record<string, unknown>;
    utc_offset_seconds?: unknown;
  };
  if (body.error) throw new UpstreamError(`Open-Meteo error: ${String(body.reason)}`);

  const offset = body.utc_offset_seconds;
  if (typeof offset !== 'number' || !Number.isFinite(offset)) {
    throw new UpstreamError('Forecast response has no UTC offset');
  }

  const hourly = body.hourly;
  const times = hourly?.time;
  if (!hourly || !Array.isArray(times)) {
    throw new UpstreamError('Forecast response has no hourly data');
  }

  const columns = Object.fromEntries(
    Object.entries(HOURLY_FIELDS).map(([field, key]) => {
      const values = hourly[key];
      if (!Array.isArray(values) || values.length !== times.length) {
        throw new UpstreamError(`Forecast column ${key} is missing or the wrong length`);
      }
      return [field, values];
    }),
  ) as Record<keyof typeof HOURLY_FIELDS, unknown[]>;

  const seconds = times.map((time) => {
    if (typeof time !== 'number' || !Number.isFinite(time)) {
      throw new UpstreamError('Forecast has a non-numeric timestamp');
    }
    return time;
  });

  const hours = seconds.map((time, i) => ({
    time: time * 1000,
    temperatureC: numberOrNull(columns.temperatureC[i]),
    precipitationMm: rainInHourStarting(seconds, columns.precipitationMm, i),
    windKmh: numberOrNull(columns.windKmh[i]),
    humidityPct: numberOrNull(columns.humidityPct[i]),
  }));
  return { hours, utcOffsetSeconds: offset };
}

/**
 * Open-Meteo's precipitation at time T is the total for the hour *before* T, while temperature,
 * wind and humidity are readings at T. Our WeatherHour means "the hour starting at `time`", so
 * its rain is the value reported at T + 1h. The last hour (or one before a gap) has none: null.
 */
function rainInHourStarting(seconds: number[], rain: unknown[], i: number): number | null {
  const time = seconds[i];
  const next = seconds[i + 1];
  if (time === undefined || next !== time + 3600) return null;
  return numberOrNull(rain[i + 1]);
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}
