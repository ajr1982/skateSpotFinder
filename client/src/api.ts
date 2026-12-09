import type {
  AccountResponse,
  MeResponse,
  ApiError,
  BBox,
  Credentials,
  GeocodeResponse,
  NewSavedSpot,
  SavedSpot,
  SavedSpotPatch,
  SavedSpotsResponse,
  SpotsResponse,
  User,
  WeatherResponse,
} from '@skate/shared';
import type { SavedStore } from './saved/store';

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

/** The signed-in user, or null when nobody is signed in. */
export async function fetchAccount(signal?: AbortSignal): Promise<User | null> {
  try {
    return (await getJson<MeResponse>('/api/auth/me', signal)).user;
  } catch (error) {
    // Older servers answered 401 when signed out; still treat that as signed out.
    if (error instanceof ApiRequestError && error.status === 401) return null;
    throw error;
  }
}

export async function signIn(mode: 'login' | 'register', credentials: Credentials): Promise<User> {
  return (await sendJson<AccountResponse>('POST', `/api/auth/${mode}`, credentials)).user;
}

export async function signOut(): Promise<void> {
  await sendJson('POST', '/api/auth/logout');
}

/** Saved spots in the signed-in user's account; the session cookie identifies them. */
export const accountStore: SavedStore = {
  list: async () => (await getJson<SavedSpotsResponse>('/api/saved')).spots,
  add: (spot: NewSavedSpot) => sendJson<SavedSpot>('POST', '/api/saved', spot),
  update: (id: string, patch: SavedSpotPatch) =>
    sendJson<SavedSpot>('PATCH', `/api/saved/${encodeURIComponent(id)}`, patch),
  remove: async (id: string) => {
    await sendJson('DELETE', `/api/saved/${encodeURIComponent(id)}`);
  },
};

/** A failed API call, with the status so callers can tell "signed out" (401) from other errors. */
export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

/** fetch, with "no connection" turned into a readable error (fetch only says "Failed to fetch"). */
async function request(url: string, init?: RequestInit): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (error) {
    // A TypeError is a network failure; anything else (e.g. an abort) passes through as is.
    if (error instanceof TypeError) {
      throw new ApiRequestError("Can't reach the server. Check your connection.", 0);
    }
    throw error;
  }
}

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  const response = await request(url, { signal });
  if (!response.ok) throw new ApiRequestError(await errorMessage(response), response.status);
  return readJson<T>(response);
}

async function sendJson<T = void>(method: string, url: string, body?: unknown): Promise<T> {
  const response = await request(url, {
    method,
    ...(body === undefined
      ? {}
      : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  if (!response.ok) throw new ApiRequestError(await errorMessage(response), response.status);
  // 204 No Content has no body to parse.
  return (response.status === 204 ? undefined : await readJson<T>(response)) as T;
}

/**
 * The body as JSON, or a readable error if it isn't JSON. In production, if the edge proxy is
 * skipped (e.g. past Cloudflare's free daily limit), /api falls through to the static site and
 * answers with index.html; parsing that would surface "Unexpected token '<'" in the UI.
 */
async function readJson<T>(response: Response): Promise<T> {
  if (!(response.headers.get('content-type') ?? '').includes('json')) {
    throw new ApiRequestError('The server is unavailable right now. Try again later.', 503);
  }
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
