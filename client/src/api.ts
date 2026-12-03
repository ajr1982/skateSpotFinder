import type {
  ApiError,
  BBox,
  GeocodeResponse,
  SpotsResponse,
  WeatherResponse,
} from '@skate/shared';

// The browser only ever calls our own /api; the server talks to Overpass and Open-Meteo.

export async function fetchSpots(bbox: BBox, signal?: AbortSignal): Promise<SpotsResponse> {
  return getJson<SpotsResponse>(`/api/spots?bbox=${bbox.join(',')}`, signal);
}

export async function fetchWeather(
  lat: number,
  lon: number,
  signal?: AbortSignal,
): Promise<WeatherResponse> {
  const params = new URLSearchParams({ lat: String(lat), lon: String(lon) });
  return getJson<WeatherResponse>(`/api/weather?${params}`, signal);
}

export async function fetchPlaces(query: string, signal?: AbortSignal): Promise<GeocodeResponse> {
  return getJson<GeocodeResponse>(`/api/geocode?${new URLSearchParams({ q: query })}`, signal);
}

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(await errorMessage(response));
  return (await response.json()) as T;
}

async function errorMessage(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as Partial<ApiError>;
    if (typeof body.error === 'string') return body.error;
  } catch {
    // Not JSON (e.g. a proxy error page); fall through to a generic message.
  }
  return `Request failed (${response.status})`;
}
