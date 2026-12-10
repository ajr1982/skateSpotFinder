import type { BBox } from '@skate/shared';

/** Cache grid size. Snapping outward to it lets small pans reuse the same cache entry. */
const GRID_DEG = 0.1;

export type BBoxResult = { ok: true; bbox: BBox } | { ok: false; error: string };

export function parseBBox(raw: unknown): BBoxResult {
  if (typeof raw !== 'string' || raw === '')
    return { ok: false, error: 'bbox is required (minLon,minLat,maxLon,maxLat)' };

  const parts = raw.split(',');
  if (parts.length !== 4) return { ok: false, error: 'bbox must have 4 comma-separated numbers' };

  const numbers = parts.map((part) => (part.trim() === '' ? NaN : Number(part)));
  if (!numbers.every(Number.isFinite)) return { ok: false, error: 'bbox values must be numbers' };

  const [minLon, minLat, maxLon, maxLat] = numbers as BBox;
  if (minLon < -180 || maxLon > 180 || minLat < -90 || maxLat > 90) {
    return { ok: false, error: 'bbox is out of range' };
  }
  if (minLon >= maxLon || minLat >= maxLat) {
    return { ok: false, error: 'bbox min values must be less than max values' };
  }
  return { ok: true, bbox: [minLon, minLat, maxLon, maxLat] };
}

export function snapBBox([minLon, minLat, maxLon, maxLat]: BBox): BBox {
  // Work in grid units and round to 6 places first, so float noise like
  // 0.30000000000000004 doesn't push a value into the next cell.
  const down = (value: number) => roundTo(Math.floor(roundTo(value / GRID_DEG, 6)) * GRID_DEG, 6);
  const up = (value: number) => roundTo(Math.ceil(roundTo(value / GRID_DEG, 6)) * GRID_DEG, 6);
  return [
    Math.max(-180, down(minLon)),
    Math.max(-90, down(minLat)),
    Math.min(180, up(maxLon)),
    Math.min(90, up(maxLat)),
  ];
}

export function bboxKey(bbox: BBox): string {
  return bbox.map((value) => value.toFixed(1)).join(',');
}

/** Reverses bboxKey; null for anything that isn't four numbers. */
export function parseBBoxKey(key: string): BBox | null {
  const numbers = key.split(',').map(Number);
  return numbers.length === 4 && numbers.every(Number.isFinite) ? (numbers as BBox) : null;
}

// Keys are rounded to 0.1°, so compare with a little slack for float noise.
const EPSILON = 1e-6;

export function containsBBox(outer: BBox, inner: BBox): boolean {
  return (
    outer[0] <= inner[0] + EPSILON &&
    outer[1] <= inner[1] + EPSILON &&
    outer[2] >= inner[2] - EPSILON &&
    outer[3] >= inner[3] - EPSILON
  );
}

export function isInBBox(
  [minLon, minLat, maxLon, maxLat]: BBox,
  lat: number,
  lon: number,
): boolean {
  return lon >= minLon && lon <= maxLon && lat >= minLat && lat <= maxLat;
}

function roundTo(value: number, places: number): number {
  const factor = 10 ** places;
  return Math.round(value * factor) / factor;
}
