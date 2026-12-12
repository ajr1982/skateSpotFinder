import { PROXY_SECRET_HEADER } from '../proxy.js';
import { UpstreamError, type Fetch } from './http.js';

/** The header carrying the real upstream URL; deploy/relay.ts reads it. */
export const RELAY_TARGET_HEADER = 'x-relay-target';
/** Set by deploy/relay.ts on its own refusals and failures. */
export const RELAY_ERROR_HEADER = 'x-relay-error';

/**
 * Checks UPSTREAM_RELAY_URL at start-up. Every upstream request sends PROXY_SECRET to it, so a
 * typo'd host or plain http would hand the secret to someone else: only https is accepted,
 * plus http://localhost outside production for trying the relay locally.
 */
export function parseRelayUrl(value: string, production: boolean): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`UPSTREAM_RELAY_URL is not a valid URL: ${value}`);
  }
  const localHttp = !production && url.protocol === 'http:' && url.hostname === 'localhost';
  if (url.protocol !== 'https:' && !localHttp) {
    throw new Error('UPSTREAM_RELAY_URL must use https (it receives PROXY_SECRET).');
  }
  return url;
}

/**
 * A fetch that sends every request to the relay (a Cloudflare Pages Function) instead of
 * straight to the upstream, so it leaves from Cloudflare's network rather than the free host's
 * shared addresses. See deploy/relay.ts for why. Method, body, headers and the timeout signal
 * pass through unchanged; the relay answers with the upstream's status and body.
 */
export function relayFetch(relayUrl: string | URL, secret: string, send: Fetch = fetch): Fetch {
  return async (input, init) => {
    // Our upstream calls pass a URL string; a Request object would carry its own body and
    // method, which this doesn't copy.
    if (input instanceof Request) throw new TypeError('relayFetch takes a URL, not a Request');
    const target = String(input);
    const headers = new Headers(init?.headers);
    headers.set(RELAY_TARGET_HEADER, target);
    headers.set(PROXY_SECRET_HEADER, secret);
    const response = await send(relayUrl, { ...init, headers });
    // Name the relay in the error, so a rotated secret or a missing allowlist entry doesn't
    // look like every upstream failing at once.
    const relayError = response.headers.get(RELAY_ERROR_HEADER);
    if (relayError) {
      throw new UpstreamError(`relay refused ${target}: ${relayError} (${response.status})`);
    }
    return response;
  };
}
