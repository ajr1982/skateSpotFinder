import type { Place } from '@skate/shared';
import { fetchJson, UpstreamError, type Fetch } from './http.js';

export const GEOCODING_URL = 'https://geocoding-api.open-meteo.com/v1/search';
const GEOCODING_TIMEOUT_MS = 10_000;

interface GeocodingResult {
  id: number;
  name: string;
  latitude: number;
  longitude: number;
  admin1?: string;
  country?: string;
}

export async function fetchPlaces(fetchFn: Fetch, query: string): Promise<Place[]> {
  const url = `${GEOCODING_URL}?${new URLSearchParams({ name: query, count: '5', language: 'en', format: 'json' })}`;
  return normalizeGeocoding(await fetchJson(fetchFn, url, { timeoutMs: GEOCODING_TIMEOUT_MS }));
}

export function normalizeGeocoding(json: unknown): Place[] {
  if (typeof json !== 'object' || json === null) {
    throw new UpstreamError('Unexpected geocoding response shape');
  }
  // Open-Meteo omits `results` entirely when nothing matches.
  const results = (json as { results?: unknown }).results ?? [];
  if (!Array.isArray(results)) throw new UpstreamError('Unexpected geocoding response shape');
  return (results as GeocodingResult[]).map((result) => ({
    id: result.id,
    name: result.name,
    admin1: result.admin1,
    country: result.country,
    lat: result.latitude,
    lon: result.longitude,
  }));
}
