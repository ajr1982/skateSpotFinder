/**
 * The edge proxy: Cloudflare Pages serves the app, and this forwards `/api/*` to the API on
 * Render. The browser only ever talks to one origin, so the session cookie is first-party,
 * SameSite=Lax works, and the server's Sec-Fetch-Site check sees "same-origin".
 *
 * Kept free of Cloudflare-specific APIs (only Request, Headers and fetch), so it's tested in
 * Vitest like everything else; functions/api/[[path]].ts is just the wiring.
 */
export interface ProxyEnv {
  /** The API's origin, e.g. https://skate-spot-finder-api.onrender.com */
  API_ORIGIN?: string;
  /** Shared with the API, which refuses requests without it. See server/src/proxy.ts. */
  PROXY_SECRET?: string;
}

const BODYLESS = new Set(['GET', 'HEAD']);

/** The request to send to the API for one browser request. */
export async function toUpstreamRequest(
  request: Request,
  env: Required<ProxyEnv>,
): Promise<Request> {
  const incoming = new URL(request.url);
  // Set the path on the API's URL, not resolve it against it: a path like "//other.host/…"
  // would otherwise be read as a different host.
  const target = new URL(env.API_ORIGIN);
  target.pathname = incoming.pathname;
  target.search = incoming.search;

  const headers = new Headers(request.headers);
  headers.delete('host'); // fetch sets the API's own host
  // Cloudflare's own and other forwarding headers describe this hop, not the API's; dropping
  // them leaves X-Client-IP as the one place the visitor's address comes from.
  for (const name of [...headers.keys()]) {
    if (/^(cf-|x-forwarded-|x-real-ip$|cdn-loop$)/.test(name)) headers.delete(name);
  }
  headers.set('x-proxy-secret', env.PROXY_SECRET);
  // Cloudflare sets CF-Connecting-IP to the visitor's address; a client can't spoof it.
  // Anything the browser sent as x-client-ip is replaced or dropped.
  const visitor = request.headers.get('cf-connecting-ip');
  if (visitor) headers.set('x-client-ip', visitor);
  else headers.delete('x-client-ip');

  return new Request(target, {
    method: request.method,
    headers,
    // Bodies here are small JSON, so reading it whole is simpler than streaming it.
    body: BODYLESS.has(request.method) ? undefined : await request.arrayBuffer(),
    // Pass redirects back to the browser rather than following them here.
    redirect: 'manual',
  });
}

/** Forwards the request and returns the API's response as is (Set-Cookie included). */
export async function forwardToApi(
  request: Request,
  env: ProxyEnv,
  send: typeof fetch = fetch,
): Promise<Response> {
  if (!env.API_ORIGIN || !env.PROXY_SECRET) {
    return Response.json({ error: 'The API is not configured.' }, { status: 500 });
  }
  try {
    // Inside the try: reading the body can fail too (the visitor aborts the upload).
    const upstream = await toUpstreamRequest(request, {
      API_ORIGIN: env.API_ORIGIN,
      PROXY_SECRET: env.PROXY_SECRET,
    });
    return await send(upstream);
  } catch {
    // The API host is down or unreachable: the same JSON error shape as the API's own.
    return Response.json({ error: 'The server is unavailable. Try again soon.' }, { status: 502 });
  }
}
