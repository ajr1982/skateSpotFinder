export type Fetch = typeof fetch;

// Overpass and Open-Meteo ask clients to identify themselves so they can contact misbehaving apps.
export const USER_AGENT = 'SkateSpotFinder/0.1 (+https://github.com/ajr1982/skateSpotFinder)';

export class UpstreamError extends Error {
  override name = 'UpstreamError';
}

export async function fetchJson(
  fetchFn: Fetch,
  url: string,
  init: RequestInit & { timeoutMs: number },
): Promise<unknown> {
  const { timeoutMs, ...rest } = init;
  const response = await fetchFn(url, {
    ...rest,
    headers: { 'User-Agent': USER_AGENT, Accept: 'application/json', ...rest.headers },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new UpstreamError(`${url} responded ${response.status}`);
  // Overpass instances sometimes send an HTML error page with status 200; say so plainly in the
  // logs instead of "Unexpected token '<'".
  try {
    return await response.json();
  } catch (error) {
    // Only a parse error means "not JSON"; a timeout while reading the body stays a timeout.
    if (error instanceof SyntaxError)
      throw new UpstreamError(`${url} sent a response that isn't JSON`);
    throw error;
  }
}
