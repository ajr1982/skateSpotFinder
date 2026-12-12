/**
 * The outbound relay: the API on Render sends its upstream requests (Overpass, Open-Meteo) here,
 * and this makes them from Cloudflare's network instead.
 *
 * Why: free Render services share outgoing IP addresses with every other free app. Open-Meteo
 * answers those addresses with 429 (the shared daily quota is used up by others) and the main
 * Overpass instance refuses them. The API keeps all its logic (cache, retries, normalising);
 * only the address requests leave from changes.
 *
 * It must not become an open proxy: requests need the same shared secret as the API, and the
 * target must be one of the exact URLs below. Redirects are returned, not followed, so an
 * allowed host can't bounce the relay somewhere else.
 *
 * Like deploy/proxy.ts it only uses standard Request, Headers and fetch, so it's tested in
 * Vitest; functions/relay.ts is just the wiring.
 */
export interface RelayEnv {
  PROXY_SECRET?: string;
}

/** The header carrying the full upstream URL. server/src/upstream/relay.ts sets it. */
export const RELAY_TARGET_HEADER = 'x-relay-target';
const SECRET_HEADER = 'x-proxy-secret';
/**
 * Set on the relay's own refusals and failures, so the API can tell "the relay said no" (a
 * rotated secret, a URL missing from the allowlist) from an upstream's error status.
 */
export const RELAY_ERROR_HEADER = 'x-relay-error';
// Same minimum as the API (server/src/index.ts), so a weak Pages value fails closed.
const MIN_SECRET_LENGTH = 32;
// Open-Meteo and geocoding use GET, Overpass uses POST; nothing else is relayed.
const ALLOWED_METHODS = new Set(['GET', 'POST']);

/** Exact origin + path of every upstream the API uses (the Overpass list is in render.yaml). */
export const RELAY_ALLOWED_URLS: ReadonlySet<string> = new Set([
  'https://api.open-meteo.com/v1/forecast',
  'https://geocoding-api.open-meteo.com/v1/search',
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
]);

// Only what the upstreams need; the secret and Cloudflare's own headers stay behind.
const FORWARDED_HEADERS = ['accept', 'content-type', 'user-agent'];

function relayError(
  status: number,
  reason: 'unconfigured' | 'forbidden' | 'method' | 'not-allowed' | 'unreachable',
  error: string,
): Response {
  return Response.json({ error }, { status, headers: { [RELAY_ERROR_HEADER]: reason } });
}

/** The allowed upstream URL from the header, or null. Query strings are kept. */
export function allowedTarget(raw: string | null): URL | null {
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  // Belt and braces: `origin` already leaves out credentials and fetch refuses them, but a URL
  // carrying them is never one of ours.
  if (url.username || url.password) return null;
  return RELAY_ALLOWED_URLS.has(url.origin + url.pathname) ? url : null;
}

/** Compares in constant time for equal lengths, so response timing doesn't reveal the secret. */
export function secretsMatch(given: string | null, expected: string): boolean {
  if (given === null) return false;
  const a = new TextEncoder().encode(given);
  const b = new TextEncoder().encode(expected);
  if (a.length !== b.length) return false;
  let difference = 0;
  for (let i = 0; i < a.length; i++) difference |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return difference === 0;
}

export async function relay(
  request: Request,
  env: RelayEnv,
  send: typeof fetch = fetch,
): Promise<Response> {
  if (!env.PROXY_SECRET || env.PROXY_SECRET.length < MIN_SECRET_LENGTH) {
    return relayError(500, 'unconfigured', 'The relay is not configured.');
  }
  if (!secretsMatch(request.headers.get(SECRET_HEADER), env.PROXY_SECRET)) {
    return relayError(403, 'forbidden', 'Forbidden.');
  }
  if (!ALLOWED_METHODS.has(request.method)) {
    return relayError(405, 'method', 'Only GET and POST are relayed.');
  }
  const target = allowedTarget(request.headers.get(RELAY_TARGET_HEADER));
  if (!target) return relayError(400, 'not-allowed', 'That upstream is not allowed.');

  const headers = new Headers();
  for (const name of FORWARDED_HEADERS) {
    const value = request.headers.get(name);
    if (value !== null) headers.set(name, value);
  }
  try {
    const upstream = await send(target, {
      method: request.method,
      headers,
      body: request.method === 'GET' ? undefined : await request.arrayBuffer(),
      redirect: 'manual',
    });
    // Status and body as they came, so the API's own error handling still applies.
    const responseHeaders = new Headers();
    const type = upstream.headers.get('content-type');
    if (type) responseHeaders.set('content-type', type);
    return new Response(upstream.body, { status: upstream.status, headers: responseHeaders });
  } catch {
    // The API treats this like any failed instance and moves on.
    return relayError(502, 'unreachable', 'The upstream could not be reached.');
  }
}
