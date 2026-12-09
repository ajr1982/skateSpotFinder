import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiRequestError, fetchAccount } from './api';

describe('API responses', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('turns an HTML page where JSON was expected into a readable error', async () => {
    // What /api returns if the edge proxy is skipped: the site's index.html, with a 200.
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } }),
      ),
    );

    const failure = await fetchAccount().catch((error: unknown) => error);

    expect(failure).toBeInstanceOf(ApiRequestError);
    expect((failure as Error).message).toBe(
      'The server is unavailable right now. Try again later.',
    );
  });

  it('treats a network failure as "can’t reach the server"', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));

    const failure = await fetchAccount().catch((error: unknown) => error);

    expect(failure).toMatchObject({ status: 0 });
  });
});
