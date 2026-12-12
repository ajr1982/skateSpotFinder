import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { GEOCODING_URL } from '../server/src/upstream/geocoding';
import { FORECAST_URL } from '../server/src/upstream/openMeteo';
import { parseOverpassUrls } from '../server/src/upstream/overpass';
import { relayFetch } from '../server/src/upstream/relay';
import { allowedTarget, RELAY_ALLOWED_URLS, relay, secretsMatch } from './relay';

const env = { PROXY_SECRET: 'a-long-shared-secret-for-tests-0001' };
const FORECAST = 'https://api.open-meteo.com/v1/forecast?latitude=51.5&longitude=-0.1';

function relayRequest(headers: Record<string, string>, init: RequestInit = {}): Request {
  return new Request('https://site.example/relay', { ...init, headers });
}

describe('allowedTarget', () => {
  it.each([
    FORECAST,
    'https://geocoding-api.open-meteo.com/v1/search?name=Leeds',
    'https://overpass-api.de/api/interpreter',
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  ])('allows %s', (url) => {
    expect(allowedTarget(url)?.href).toBe(url);
  });

  it.each([
    ['another host', 'https://evil.example/v1/forecast'],
    ['another path on an allowed host', 'https://api.open-meteo.com/v1/other'],
    ['another path on a shared host', 'https://maps.mail.ru/mail/'],
    ['plain http', 'http://api.open-meteo.com/v1/forecast'],
    ['a look-alike host', 'https://api.open-meteo.com.evil.example/v1/forecast'],
    ['credentials in the URL', 'https://user:pass@api.open-meteo.com/v1/forecast'],
    ['a non-default port', 'https://api.open-meteo.com:8443/v1/forecast'],
    ['nonsense', 'not a url'],
    ['nothing', null],
  ])('refuses %s', (_label, url) => {
    expect(allowedTarget(url)).toBeNull();
  });
});

describe('secretsMatch', () => {
  it('matches only the exact secret', () => {
    expect(secretsMatch('abc', 'abc')).toBe(true);
    expect(secretsMatch('abd', 'abc')).toBe(false);
    expect(secretsMatch('ab', 'abc')).toBe(false);
    expect(secretsMatch(null, 'abc')).toBe(false);
  });
});

describe('relay', () => {
  it('forwards an allowed GET with only the headers the upstream needs', async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(
      new Response('{"ok":true}', {
        status: 200,
        headers: { 'content-type': 'application/json', 'set-cookie': 'x=1' },
      }),
    );

    const response = await relay(
      relayRequest({
        'x-proxy-secret': env.PROXY_SECRET,
        'x-relay-target': FORECAST,
        accept: 'application/json',
        'user-agent': 'SkateSpotFinder/0.1',
        'cf-connecting-ip': '203.0.113.7',
      }),
      env,
      send,
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
    expect(response.headers.get('set-cookie')).toBeNull();
    const [url, init] = send.mock.calls[0] ?? [];
    expect(String(url)).toBe(FORECAST);
    expect(init?.redirect).toBe('manual');
    const headers = new Headers(init?.headers);
    expect([...headers.keys()].sort()).toEqual(['accept', 'user-agent']);
  });

  it('forwards a POST body and passes the upstream status through', async () => {
    const send = vi.fn<typeof fetch>().mockResolvedValue(new Response('busy', { status: 504 }));

    const response = await relay(
      relayRequest(
        {
          'x-proxy-secret': env.PROXY_SECRET,
          'x-relay-target': 'https://overpass-api.de/api/interpreter',
          'content-type': 'application/x-www-form-urlencoded',
        },
        { method: 'POST', body: 'data=q' },
      ),
      env,
      send,
    );

    expect(response.status).toBe(504);
    const init = send.mock.calls[0]?.[1];
    expect(init?.method).toBe('POST');
    expect(new TextDecoder().decode(init?.body as ArrayBuffer)).toBe('data=q');
  });

  it.each([
    ['no secret', {}],
    ['a wrong secret', { 'x-proxy-secret': 'nope' }],
  ])('refuses %s with 403 without calling out', async (_label, headers) => {
    const send = vi.fn<typeof fetch>();

    const response = await relay(
      relayRequest({ ...headers, 'x-relay-target': FORECAST }),
      env,
      send,
    );

    expect(response.status).toBe(403);
    expect(send).not.toHaveBeenCalled();
  });

  it('refuses a target outside the allowlist with 400 without calling out', async () => {
    const send = vi.fn<typeof fetch>();

    const response = await relay(
      relayRequest({
        'x-proxy-secret': env.PROXY_SECRET,
        'x-relay-target': 'https://evil.example/',
      }),
      env,
      send,
    );

    expect(response.status).toBe(400);
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    ['no secret', {}],
    ['a secret under 32 characters', { PROXY_SECRET: 'short' }],
  ])('is off (500) with %s configured, without calling out', async (_label, badEnv) => {
    const send = vi.fn<typeof fetch>();

    const response = await relay(
      relayRequest({ 'x-proxy-secret': 'short', 'x-relay-target': FORECAST }),
      badEnv,
      send,
    );

    expect(response.status).toBe(500);
    expect(response.headers.get('x-relay-error')).toBe('unconfigured');
    expect(send).not.toHaveBeenCalled();
  });

  it.each(['PUT', 'DELETE', 'PATCH', 'OPTIONS'])('refuses %s with 405', async (method) => {
    const send = vi.fn<typeof fetch>();

    const response = await relay(
      relayRequest({ 'x-proxy-secret': env.PROXY_SECRET, 'x-relay-target': FORECAST }, { method }),
      env,
      send,
    );

    expect(response.status).toBe(405);
    expect(send).not.toHaveBeenCalled();
  });

  it('passes a redirect back without following it or copying its Location', async () => {
    const send = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response(null, { status: 302, headers: { location: 'https://evil.example/' } }),
      );

    const response = await relay(
      relayRequest({ 'x-proxy-secret': env.PROXY_SECRET, 'x-relay-target': FORECAST }),
      env,
      send,
    );

    expect(send).toHaveBeenCalledOnce();
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBeNull();
  });

  it('answers 502 when the upstream is unreachable', async () => {
    const send = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('fetch failed'));

    const response = await relay(
      relayRequest({ 'x-proxy-secret': env.PROXY_SECRET, 'x-relay-target': FORECAST }),
      env,
      send,
    );

    expect(response.status).toBe(502);
  });

  it("makes the server's relayFetch name the relay when it refuses", async () => {
    const wrongSecret = relayFetch('https://site.example/relay', 'x'.repeat(40), (url, init) =>
      relay(new Request(String(url), init), env, vi.fn()),
    );

    await expect(wrongSecret(FORECAST)).rejects.toThrow(
      `relay refused ${FORECAST}: forbidden (403)`,
    );
  });

  it("works end to end with the server's relayFetch (same header names)", async () => {
    const upstream = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ hourly: {} }));
    const viaRelay = relayFetch('https://site.example/relay', env.PROXY_SECRET, (url, init) =>
      relay(new Request(String(url), init), env, upstream),
    );

    const response = await viaRelay(FORECAST, { headers: { Accept: 'application/json' } });

    expect(response.status).toBe(200);
    expect(String(upstream.mock.calls[0]?.[0])).toBe(FORECAST);
  });
});

describe('the allowlist', () => {
  // The relay refuses anything not listed, so a URL the server uses but the list lacks would
  // quietly fail in production. Check every one the server or render.yaml can send.
  const renderYaml = readFileSync(new URL('../render.yaml', import.meta.url), 'utf8');
  const overpassList = /key: OVERPASS_URL\s+value: (\S+)/.exec(renderYaml)?.[1];

  it.each([
    FORECAST_URL,
    GEOCODING_URL,
    ...parseOverpassUrls(undefined),
    ...parseOverpassUrls(overpassList),
  ])('includes %s', (url) => {
    expect(RELAY_ALLOWED_URLS.has(url)).toBe(true);
  });

  it('found the Overpass list in render.yaml', () => {
    expect(parseOverpassUrls(overpassList).length).toBeGreaterThan(1);
  });
});
