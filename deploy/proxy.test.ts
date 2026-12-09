import { describe, expect, it, vi } from 'vitest';
import { forwardToApi, toUpstreamRequest } from './proxy';

const env = { API_ORIGIN: 'https://api.example.com', PROXY_SECRET: 's3cret' };

describe('toUpstreamRequest', () => {
  it('keeps the path, query, method, body and cookies, and adds the secret and visitor IP', async () => {
    const browser = new Request('https://skate.example.com/api/saved?x=1', {
      method: 'POST',
      headers: {
        cookie: 'session=abc',
        'sec-fetch-site': 'same-origin',
        'content-type': 'application/json',
        'cf-connecting-ip': '203.0.113.7',
      },
      body: JSON.stringify({ name: 'Plaza' }),
    });

    const upstream = await toUpstreamRequest(browser, env);

    expect(upstream.url).toBe('https://api.example.com/api/saved?x=1');
    expect(upstream.method).toBe('POST');
    expect(await upstream.text()).toBe('{"name":"Plaza"}');
    expect(upstream.headers.get('cookie')).toBe('session=abc');
    expect(upstream.headers.get('sec-fetch-site')).toBe('same-origin');
    expect(upstream.headers.get('x-proxy-secret')).toBe('s3cret');
    expect(upstream.headers.get('x-client-ip')).toBe('203.0.113.7');
  });

  it("drops a client IP the browser made up, and can't be pointed at another host", async () => {
    const browser = new Request('https://skate.example.com//evil.example.org/api/spots', {
      headers: { 'x-client-ip': '1.2.3.4', 'x-forwarded-for': '5.6.7.8', 'cf-ray': 'abc' },
    });

    const upstream = await toUpstreamRequest(browser, env);

    expect(new URL(upstream.url).host).toBe('api.example.com');
    expect(upstream.headers.get('x-client-ip')).toBeNull();
    // Forwarding headers from this hop aren't passed on.
    expect(upstream.headers.get('x-forwarded-for')).toBeNull();
    expect(upstream.headers.get('cf-ray')).toBeNull();
  });
});

describe('forwardToApi', () => {
  it("returns the API's response unchanged, Set-Cookie included", async () => {
    const send = vi.fn(async () =>
      Response.json({ user: { username: 'alex' } }, { headers: { 'set-cookie': 'session=t' } }),
    );

    const response = await forwardToApi(new Request('https://s.example/api/auth/me'), env, send);

    expect(response.headers.get('set-cookie')).toBe('session=t');
    expect(await response.json()).toEqual({ user: { username: 'alex' } });
  });

  it('answers in the API error shape when the API is unreachable or not configured', async () => {
    const down = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });

    const unreachable = await forwardToApi(new Request('https://s.example/api/x'), env, down);
    const unconfigured = await forwardToApi(new Request('https://s.example/api/x'), {}, down);

    expect(unreachable.status).toBe(502);
    expect(await unreachable.json()).toHaveProperty('error');
    expect(unconfigured.status).toBe(500);
  });
});
