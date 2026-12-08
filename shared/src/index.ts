// Consumed as TypeScript source (no build step): Vite and tsx compile it on the fly.
// Types shared here keep the client and server agreeing on API shapes at compile time.

export interface HealthResponse {
  status: 'ok';
}

/**
 * Largest bbox side (in degrees) the server will query Overpass for. Shared so the client
 * can say "zoom in" instead of making a request it knows will be rejected.
 */
export const MAX_BBOX_SPAN_DEG = 0.5;

/** [minLon, minLat, maxLon, maxLat], the order Overpass and most map libraries expect. */
export type BBox = [minLon: number, minLat: number, maxLon: number, maxLat: number];

export function isWithinSpanLimit([minLon, minLat, maxLon, maxLat]: BBox): boolean {
  // Small tolerance so a view of exactly MAX_BBOX_SPAN_DEG isn't rejected by float error.
  const limit = MAX_BBOX_SPAN_DEG + 1e-9;
  return maxLon - minLon <= limit && maxLat - minLat <= limit;
}

export type SpotKind = 'park' | 'street';

/** The subset of OSM tags we use. All optional: OSM data is often incomplete. */
export interface SpotTags {
  surface?: string;
  lit?: string;
  indoor?: string;
  covered?: string;
  opening_hours?: string;
}

export interface Spot {
  /** Stable id, e.g. "node/123" or "way/456", which also builds the OSM link. */
  id: string;
  name: string;
  kind: SpotKind;
  lat: number;
  lon: number;
  tags: SpotTags;
}

export interface SpotsResponse {
  spots: Spot[];
  /** ISO timestamp of when the data was fetched from upstream. */
  fetchedAt: string;
  /** True when upstream failed and we fell back to an expired cache entry. */
  stale: boolean;
}

export interface Place {
  id: number;
  name: string;
  admin1?: string;
  country?: string;
  lat: number;
  lon: number;
}

export interface GeocodeResponse {
  results: Place[];
}

export interface ApiError {
  error: string;
}

export * from './weather.js';
export * from './score.js';
export * from './timeline.js';
export * from './account.js';
export * from './saved.js';
