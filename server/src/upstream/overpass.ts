import type { BBox, Spot, SpotKind, SpotTags } from '@skate/shared';
import { fetchJson, UpstreamError, type Fetch } from './http.js';

const DEFAULT_OVERPASS_URL = 'https://overpass-api.de/api/interpreter';

// Public Overpass instances go down, fill up, or refuse whole cloud IP ranges (the main one
// refuses Render's shared addresses), so OVERPASS_URL takes a comma-separated list and each
// request tries them in order. Instances are listed at
// https://wiki.openstreetmap.org/wiki/Overpass_API#Public_Overpass_API_instances
export function parseOverpassUrls(value: string | undefined): string[] {
  const urls = (value ?? '')
    .split(',')
    .map((url) => url.trim())
    .filter((url) => url !== '');
  return urls.length > 0 ? urls : [DEFAULT_OVERPASS_URL];
}

export const OVERPASS_URLS = parseOverpassUrls(process.env.OVERPASS_URL);

// The query may run for up to 25 s on the server, plus time queued when Overpass is busy.
// Waiting longer than that means a slow answer still lands in the cache instead of being thrown away.
const QUERY_TIMEOUT_S = 25;
const HTTP_TIMEOUT_MS = 45_000;

const KEPT_TAGS = ['surface', 'lit', 'indoor', 'covered', 'opening_hours'] as const;

interface OverpassElement {
  type: string;
  id: number;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
}

export function buildOverpassQuery([minLon, minLat, maxLon, maxLat]: BBox): string {
  // Overpass bboxes are (south, west, north, east). `nwr` covers nodes, ways and relations;
  // `out center` gives ways and relations a single point we can put a marker on.
  // `sport` is often a list ("skateboard;bmx"), so match skateboard as one of its values.
  const box = `${minLat},${minLon},${maxLat},${maxLon}`;
  return `[out:json][timeout:${QUERY_TIMEOUT_S}];(nwr["leisure"="skatepark"](${box});nwr["sport"~"(^|;)skateboard(;|$)"](${box}););out center tags;`;
}

// Any failure moves on to the next instance: network errors, timeouts, error statuses, HTML error
// pages sent with 200, and "runtime error" remarks. Only when every instance fails does the
// caller see an error (and the cache can fall back to stale data).
export async function fetchSpots(
  fetchFn: Fetch,
  bbox: BBox,
  urls: readonly string[] = OVERPASS_URLS,
): Promise<Spot[]> {
  const body = new URLSearchParams({ data: buildOverpassQuery(bbox) }).toString();
  const failures: string[] = [];
  for (const url of urls) {
    try {
      const json = await fetchJson(fetchFn, url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
        timeoutMs: HTTP_TIMEOUT_MS,
      });
      return normalizeOverpass(json);
    } catch (error) {
      failures.push(`${url}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  throw new UpstreamError(`Every Overpass instance failed. ${failures.join('; ')}`);
}

export function normalizeOverpass(json: unknown): Spot[] {
  if (!isObject(json) || !Array.isArray(json.elements)) {
    throw new UpstreamError('Unexpected Overpass response shape');
  }
  // A busy Overpass can answer 200 with no elements and a "runtime error" remark. Treating that
  // as "no spots here" would cache an empty result for a day, so it counts as a failure.
  if (
    typeof json.remark === 'string' &&
    /error|timed out|timeout|out of memory/i.test(json.remark)
  ) {
    throw new UpstreamError(`Overpass error: ${json.remark}`);
  }

  const spots = new Map<string, Spot>();
  for (const element of json.elements as OverpassElement[]) {
    const spot = toSpot(element);
    // A feature can match both queries (e.g. a skatepark also tagged sport=skateboard).
    if (spot) spots.set(spot.id, spot);
  }
  return [...spots.values()];
}

function toSpot(element: OverpassElement): Spot | null {
  const lat = element.lat ?? element.center?.lat;
  const lon = element.lon ?? element.center?.lon;
  if (lat === undefined || lon === undefined) return null;

  const tags = element.tags ?? {};
  // sport=skateboard also matches skate shops, which aren't places to skate.
  if (tags.shop || tags['disused:shop']) return null;

  return {
    id: `${element.type}/${element.id}`,
    name: tags.name?.trim() || 'Skate spot',
    kind: spotKind(tags),
    lat,
    lon,
    tags: pickTags(tags),
  };
}

/**
 * Most skateparks in OSM are mapped as leisure=pitch + sport=skateboard rather than
 * leisure=skatepark, so any leisure facility counts as a park. Anything else tagged
 * sport=skateboard (a plaza, a ledge) is a street spot.
 */
function spotKind(tags: Record<string, string>): SpotKind {
  return tags.leisure ? 'park' : 'street';
}

function pickTags(tags: Record<string, string>): SpotTags {
  const picked: SpotTags = {};
  for (const key of KEPT_TAGS) {
    const value = tags[key];
    if (value !== undefined) picked[key] = value;
  }
  return picked;
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}
