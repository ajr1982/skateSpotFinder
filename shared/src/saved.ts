import type { Spot, SpotKind, SpotTags } from './index.js';

export const NAME_MAX = 80;
export const NOTE_MAX = 500;
const CUSTOM_PREFIX = 'custom/';
const TAG_KEYS = ['surface', 'lit', 'indoor', 'covered', 'opening_hours'] as const;
const TAG_VALUE_MAX = 255;
const OSM_ID_PATTERN = /^(node|way|relation)\/\d+$/;

/**
 * A spot someone has saved: an OSM spot (osmId set) or a custom one they placed themselves.
 * It keeps its own copy of kind and tags, so it can be scored when it isn't in the loaded OSM
 * data (e.g. it's on the other side of the country, or it was never in OSM).
 */
export interface SavedSpot {
  id: string;
  osmId: string | null;
  name: string;
  kind: SpotKind;
  lat: number;
  lon: number;
  tags: SpotTags;
  note: string;
  /** ISO timestamp. */
  createdAt: string;
}

export type NewSavedSpot = Omit<SavedSpot, 'id' | 'createdAt'>;

export interface SavedSpotPatch {
  name?: string;
  note?: string;
}

export interface SavedSpotsResponse {
  spots: SavedSpot[];
}

export type Validated<T> = { ok: true; value: T } | { ok: false; error: string };

/** The Spot used by the map, list, scoring and details. Custom spots get a "custom/…" id. */
export function savedToSpot(saved: SavedSpot): Spot {
  return {
    id: saved.osmId ?? `${CUSTOM_PREFIX}${saved.id}`,
    name: saved.name,
    kind: saved.kind,
    lat: saved.lat,
    lon: saved.lon,
    tags: saved.tags,
  };
}

export function isCustomSpot(spot: Spot): boolean {
  return spot.id.startsWith(CUSTOM_PREFIX);
}

/** What to save for a spot from OSM: no note yet. */
export function newSavedFromSpot(spot: Spot): NewSavedSpot {
  return {
    osmId: spot.id,
    name: spot.name,
    kind: spot.kind,
    lat: spot.lat,
    lon: spot.lon,
    tags: spot.tags,
    note: '',
  };
}

/** Checks an untrusted body and returns a clean copy (trimmed text, only known tags). */
export function validateNewSavedSpot(body: unknown): Validated<NewSavedSpot> {
  if (!isRecord(body)) return invalid('Expected a JSON object.');
  const { kind, lat, lon } = body;
  const osmId = body.osmId ?? null;

  const name = validateName(body.name);
  if (!name.ok) return name;
  const note = validateNote(body.note ?? '');
  if (!note.ok) return note;
  if (osmId !== null && (typeof osmId !== 'string' || !OSM_ID_PATTERN.test(osmId))) {
    return invalid('osmId must be null or like "node/123".');
  }
  if (kind !== 'park' && kind !== 'street') return invalid('kind must be "park" or "street".');
  if (!isCoordinate(lat, 90) || !isCoordinate(lon, 180)) {
    return invalid('lat (-90..90) and lon (-180..180) are required.');
  }
  const tags = cleanTags(body.tags);
  if (!tags) return invalid('tags must be an object of strings.');

  return { ok: true, value: { osmId, name: name.value, kind, lat, lon, tags, note: note.value } };
}

export function validateSavedSpotPatch(body: unknown): Validated<SavedSpotPatch> {
  if (!isRecord(body)) return invalid('Expected a JSON object.');
  const patch: SavedSpotPatch = {};
  if (body.name !== undefined) {
    const name = validateName(body.name);
    if (!name.ok) return name;
    patch.name = name.value;
  }
  if (body.note !== undefined) {
    const note = validateNote(body.note);
    if (!note.ok) return note;
    patch.note = note.value;
  }
  if (patch.name === undefined && patch.note === undefined) {
    return invalid('Nothing to update: send a name or a note.');
  }
  return { ok: true, value: patch };
}

/** Exported so a form can check (and point at) the name field on its own. */
export function validateName(raw: unknown): Validated<string> {
  if (typeof raw !== 'string' || raw.trim() === '') return invalid('Give the spot a name.');
  const name = raw.trim();
  if (name.length > NAME_MAX) return invalid(`Name must be at most ${NAME_MAX} characters.`);
  return { ok: true, value: name };
}

function validateNote(raw: unknown): Validated<string> {
  if (typeof raw !== 'string') return invalid('note must be text.');
  const note = raw.trim();
  if (note.length > NOTE_MAX) return invalid(`Note must be at most ${NOTE_MAX} characters.`);
  return { ok: true, value: note };
}

function cleanTags(raw: unknown): SpotTags | null {
  if (raw === undefined) return {};
  if (!isRecord(raw)) return null;
  const tags: SpotTags = {};
  for (const key of TAG_KEYS) {
    const value = raw[key];
    if (value === undefined) continue;
    if (typeof value !== 'string' || value.length > TAG_VALUE_MAX) return null;
    tags[key] = value;
  }
  return tags;
}

function isCoordinate(value: unknown, limit: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function invalid(error: string): { ok: false; error: string } {
  return { ok: false, error };
}
