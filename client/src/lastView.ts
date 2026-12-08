/**
 * The last map view (centre and zoom), kept in localStorage so a reload, online or offline,
 * opens where you were rather than back in London. Location is still never asked for.
 */
const KEY = 'skate-spot-finder:view';

export interface MapViewState {
  lat: number;
  lon: number;
  zoom: number;
}

export function loadView(storage: Storage | null, fallback: MapViewState): MapViewState {
  try {
    const parsed: unknown = JSON.parse(storage?.getItem(KEY) ?? 'null');
    return isView(parsed) ? parsed : fallback;
  } catch {
    return fallback; // unreadable or corrupt: just start from the default
  }
}

export function saveView(storage: Storage | null, view: MapViewState): void {
  try {
    storage?.setItem(KEY, JSON.stringify(view));
  } catch {
    // Full or blocked storage: remembering the view is a nicety, so ignore it.
  }
}

function isView(value: unknown): value is MapViewState {
  if (typeof value !== 'object' || value === null) return false;
  const { lat, lon, zoom } = value as Record<string, unknown>;
  return (
    typeof lat === 'number' &&
    typeof lon === 'number' &&
    typeof zoom === 'number' &&
    Math.abs(lat) <= 90 &&
    Math.abs(lon) <= 180 &&
    zoom >= 1 &&
    zoom <= 19
  );
}
