import { describe, expect, it, vi } from 'vitest';
import { PROXY_SECRET_HEADER } from '../proxy.js';
import type { Fetch } from './http.js';
import { UpstreamError } from './http.js';
import { parseRelayUrl, RELAY_TARGET_HEADER, relayFetch } from './relay.js';

const RELAY = 'https://site.example/relay';

describe('relayFetch', () => {
  it('sends the request to the relay with the real URL and the secret, keeping everything else', async () => {
    const send = vi.fn<Fetch>().mockResolvedValue(new Response('{}'));
    const signal = AbortSignal.timeout(1000);

    await relayFetch(
      RELAY,
      's3cret',
      send,
    )('https://overpass-api.de/api/interpreter', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'Skate' },
      body: 'data=q',
      signal,
    });

    const [url, init] = send.mock.calls[0] ?? [];
    expect(url).toBe(RELAY);
    expect(init?.method).toBe('POST');
    expect(init?.body).toBe('data=q');
    expect(init?.signal).toBe(signal);
    const headers = new Headers(init?.headers);
    expect(headers.get(RELAY_TARGET_HEADER)).toBe('https://overpass-api.de/api/interpreter');
    expect(headers.get(PROXY_SECRET_HEADER)).toBe('s3cret');
    expect(headers.get('content-type')).toBe('application/x-www-form-urlencoded');
    expect(headers.get('user-agent')).toBe('Skate');
  });

  it('keeps the query string of a GET', async () => {
    const send = vi.fn<Fetch>().mockResolvedValue(new Response('{}'));

    await relayFetch(RELAY, 's3cret', send)(new URL('https://api.open-meteo.com/v1/forecast?a=1'));

    const headers = new Headers(send.mock.calls[0]?.[1]?.headers);
    expect(headers.get(RELAY_TARGET_HEADER)).toBe('https://api.open-meteo.com/v1/forecast?a=1');
  });

  it('refuses a Request object, whose body and method it would not copy', async () => {
    const send = vi.fn<Fetch>();
    await expect(relayFetch(RELAY, 's', send)(new Request('https://a.example'))).rejects.toThrow(
      TypeError,
    );
  });

  it("turns the relay's own refusal into an error that names the relay", async () => {
    const send = vi
      .fn<Fetch>()
      .mockResolvedValue(
        Response.json(
          { error: 'no' },
          { status: 400, headers: { 'x-relay-error': 'not-allowed' } },
        ),
      );

    const call = relayFetch(RELAY, 's', send)('https://new.example/api');

    await expect(call).rejects.toThrow(UpstreamError);
    await expect(call).rejects.toThrow('relay refused https://new.example/api: not-allowed (400)');
  });

  it("returns an upstream's own error status untouched", async () => {
    const send = vi.fn<Fetch>().mockResolvedValue(new Response('busy', { status: 429 }));

    const response = await relayFetch(RELAY, 's', send)('https://api.open-meteo.com/v1/forecast');

    expect(response.status).toBe(429);
  });
});

describe('parseRelayUrl', () => {
  it('accepts https', () => {
    expect(parseRelayUrl('https://site.pages.dev/relay', true).href).toBe(
      'https://site.pages.dev/relay',
    );
  });

  it('accepts http://localhost only outside production', () => {
    expect(parseRelayUrl('http://localhost:8788/relay', false).hostname).toBe('localhost');
    expect(() => parseRelayUrl('http://localhost:8788/relay', true)).toThrow(/https/);
  });

  it.each(['http://site.pages.dev/relay', 'ftp://site/relay'])(
    'refuses %s, which would send the secret unencrypted',
    (value) => {
      expect(() => parseRelayUrl(value, false)).toThrow(/https/);
    },
  );

  it('refuses something that is not a URL', () => {
    expect(() => parseRelayUrl('site.pages.dev/relay', true)).toThrow(/not a valid URL/);
  });
});
