import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, jsonResponse, type TestApp } from '../test-helpers.js';
import { USER_AGENT } from '../upstream/http.js';

const geocodingBody = {
  results: [
    {
      id: 2654710,
      name: 'Brighton',
      latitude: 50.83,
      longitude: -0.14,
      admin1: 'England',
      country: 'United Kingdom',
    },
  ],
};

describe('GET /api/geocode', () => {
  let t: TestApp;

  beforeEach(() => {
    t = createTestApp();
  });

  afterEach(async () => {
    await t.app.close();
  });

  const search = (q: string) =>
    t.app.inject({ method: 'GET', url: `/api/geocode?q=${encodeURIComponent(q)}` });

  it('returns normalised places from Open-Meteo', async () => {
    t.fetch.mockResolvedValue(jsonResponse(geocodingBody));

    const response = await search('Brighton');

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      results: [
        {
          id: 2654710,
          name: 'Brighton',
          admin1: 'England',
          country: 'United Kingdom',
          lat: 50.83,
          lon: -0.14,
        },
      ],
    });
    const [url, init] = t.fetch.mock.calls[0] ?? [];
    expect(String(url)).toContain('name=Brighton');
    expect(init?.headers).toMatchObject({ 'User-Agent': USER_AGENT });
  });

  it('returns an empty list when nothing matches', async () => {
    t.fetch.mockResolvedValue(jsonResponse({ generationtime_ms: 0.1 }));

    expect((await search('zzzzqqq')).json()).toEqual({ results: [] });
  });

  it('caches case-insensitively', async () => {
    t.fetch.mockResolvedValue(jsonResponse(geocodingBody));

    await search('Brighton');
    await search('  brighton ');

    expect(t.fetch).toHaveBeenCalledTimes(1);
  });

  it('returns 502 when Open-Meteo fails and nothing is cached', async () => {
    t.fetch.mockResolvedValue(jsonResponse({ error: true }, 500));

    expect((await search('Brighton')).statusCode).toBe(502);
  });

  it.each([
    ['missing q', '/api/geocode'],
    ['blank q', '/api/geocode?q=%20%20'],
    ['repeated q param', '/api/geocode?q=a&q=b'],
    ['overly long q', `/api/geocode?q=${'a'.repeat(101)}`],
  ])('returns 400 for %s', async (_label, url) => {
    const response = await t.app.inject({ method: 'GET', url });

    expect(response.statusCode).toBe(400);
    expect(t.fetch).not.toHaveBeenCalled();
  });
});
