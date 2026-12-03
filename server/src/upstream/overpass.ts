import type { BBox, Spot, SpotKind, SpotTags } from '@skate/shared';
import { fetchJson, UpstreamError, type Fetch } from './http.js';

// Overridable because public Overpass instances are sometimes at capacity; mirrors are listed
// at https://wiki.openstreetmap.org/wiki/Overpass_API#Public_Overpass_API_instances
export const OVERPASS_URL = process.env.OVERPASS_URL ?? 'https://overpass-api.de/api/interpreter';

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

export async function fetchSpots(fetchFn: Fetch, bbox: BBox): Promise<Spot[]> {
  const json = await fetchJson(fetchFn, OVERPASS_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ data: buildOverpassQuery(bbox) }).toString(),
    timeoutMs: HTTP_TIMEOUT_MS,
  });
  return normalizeOverpass(json);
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
