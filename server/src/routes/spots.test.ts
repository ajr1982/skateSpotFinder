import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, jsonResponse, type TestApp } from '../test-helpers.js';
import { OVERPASS_URLS } from '../upstream/overpass.js';
import { USER_AGENT } from '../upstream/http.js';

const BBOX = '-0.15,51.48,-0.11,51.52';
const overpassBody = {
  elements: [
    {
      type: 'node',
      id: 1,
      lat: 51.5,
      lon: -0.12,
      tags: { leisure: 'skatepark', name: 'Southbank' },
    },
  ],
};
const DAY_MS = 24 * 60 * 60 * 1000;

describe('GET /api/spots', () => {
  let t: TestApp;

  beforeEach(() => {
    t = createTestApp();
  });

  afterEach(async () => {
    await t.app.close();
  });

  const getSpots = (bbox = BBOX) => t.app.inject({ method: 'GET', url: `/api/spots?bbox=${bbox}` });

  it('returns normalised spots from Overpass', async () => {
    t.fetch.mockResolvedValue(jsonResponse(overpassBody));

    const response = await getSpots();

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      spots: [{ id: 'node/1', name: 'Southbank', kind: 'park', lat: 51.5, lon: -0.12, tags: {} }],
      fetchedAt: '2026-06-01T12:00:00.000Z',
      stale: false,
    });
  });

  it('queries Overpass for the snapped bbox with our User-Agent', async () => {
    t.fetch.mockResolvedValue(jsonResponse(overpassBody));

    await getSpots();

    const [url, init] = t.fetch.mock.calls[0] ?? [];
    expect(url).toBe(OVERPASS_URLS[0]);
    expect(init?.headers).toMatchObject({ 'User-Agent': USER_AGENT });
    expect(decodeURIComponent(String(init?.body))).toContain('(51.4,-0.2,51.6,-0.1)');
  });

  it('serves a nearby view from the cache without calling Overpass again', async () => {
    t.fetch.mockResolvedValue(jsonResponse(overpassBody));

    await getSpots();
    const response = await getSpots('-0.14,51.47,-0.12,51.51');

    expect(response.statusCode).toBe(200);
    expect(t.fetch).toHaveBeenCalledTimes(1);
  });

  it('serves stale data with stale: true when Overpass fails after the cache expires', async () => {
    t.fetch
      .mockResolvedValueOnce(jsonResponse(overpassBody))
      .mockResolvedValueOnce(jsonResponse({}, 504));

    await getSpots();
    t.advance(DAY_MS + 1);
    const response = await getSpots();

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ stale: true, fetchedAt: '2026-06-01T12:00:00.000Z' });
    expect(response.json().spots).toHaveLength(1);
  });

  it('does not cache an overloaded Overpass reply (200 with an error remark) as "no spots"', async () => {
    const overloaded = {
      elements: [],
      remark: 'runtime error: Query timed out in "query" at line 1 after 26 seconds.',
    };
    t.fetch
      .mockResolvedValueOnce(jsonResponse(overpassBody))
      .mockResolvedValueOnce(jsonResponse(overloaded));

    await getSpots();
    t.advance(DAY_MS + 1);
    const response = await getSpots();

    expect(response.json()).toMatchObject({ stale: true });
    expect(response.json().spots).toHaveLength(1);
  });

  it('returns 502 when Overpass fails and nothing is cached', async () => {
    t.fetch.mockRejectedValue(new TypeError('fetch failed'));

    const response = await getSpots();

    expect(response.statusCode).toBe(502);
    expect(response.json()).toHaveProperty('error');
  });

  it('returns 502 when Overpass returns an unexpected body', async () => {
    t.fetch.mockResolvedValue(jsonResponse({ remark: 'runtime error' }));

    expect((await getSpots()).statusCode).toBe(502);
  });

  describe('answering from a wider cached area', () => {
    // Snaps to -0.2,51.4,0.0,51.6; the zoomed-in views below snap to boxes inside it.
    const WIDE = '-0.14,51.49,-0.08,51.52';
    const wideBody = {
      elements: [
        { type: 'node', id: 1, lat: 51.5, lon: -0.12, tags: { leisure: 'skatepark' } },
        { type: 'node', id: 2, lat: 51.5, lon: -0.05, tags: { leisure: 'skatepark' } },
      ],
    };

    it('serves a zoomed-in view that snaps to a different box without calling Overpass', async () => {
      t.fetch.mockResolvedValue(jsonResponse(wideBody));
      await getSpots(WIDE);

      // Straddles nothing the wide view didn't: snaps to -0.2,51.4,-0.1,51.6.
      const response = await getSpots('-0.1184,51.4991,-0.11,51.5021');

      expect(response.statusCode).toBe(200);
      expect(t.fetch).toHaveBeenCalledTimes(1);
      // Only the spot inside the smaller snapped box, as a direct query would return.
      expect(response.json().spots.map((spot: { id: string }) => spot.id)).toEqual(['node/1']);
      expect(response.json()).toMatchObject({
        stale: false,
        fetchedAt: '2026-06-01T12:00:00.000Z',
      });
    });

    it('still asks Overpass for an area the cache only partly covers', async () => {
      t.fetch.mockImplementation(() => Promise.resolve(jsonResponse(wideBody)));
      await getSpots(WIDE);

      await getSpots('-0.05,51.49,0.05,51.52'); // snaps to -0.1,51.4,0.1,51.6: past the east edge

      expect(t.fetch).toHaveBeenCalledTimes(2);
    });

    it('serves an expired wider area as stale when Overpass fails for the smaller one', async () => {
      t.fetch.mockResolvedValueOnce(jsonResponse(wideBody));
      await getSpots(WIDE);
      t.advance(DAY_MS + 1);
      t.fetch.mockRejectedValue(new TypeError('fetch failed'));

      const response = await getSpots('-0.1184,51.4991,-0.11,51.5021');

      expect(response.statusCode).toBe(200);
      expect(response.json()).toMatchObject({ stale: true });
      expect(response.json().spots).toHaveLength(1);
      expect(t.fetch).toHaveBeenCalledTimes(3); // the wide fetch, then a failed round and its retry
    });

    it('fetches fresh data for the smaller area when the wider one has expired', async () => {
      t.fetch.mockResolvedValueOnce(jsonResponse(wideBody));
      await getSpots(WIDE);
      t.advance(DAY_MS + 1);
      t.fetch.mockResolvedValueOnce(jsonResponse(overpassBody));

      const response = await getSpots('-0.1184,51.4991,-0.11,51.5021');

      expect(t.fetch).toHaveBeenCalledTimes(2);
      expect(response.json()).toMatchObject({
        stale: false,
        fetchedAt: '2026-06-02T12:00:00.001Z',
      });
    });

    it('keeps serving the expired wider area during the failure cooldown without calling Overpass', async () => {
      t.fetch.mockResolvedValueOnce(jsonResponse(wideBody));
      await getSpots(WIDE);
      t.advance(DAY_MS + 1);
      t.fetch.mockRejectedValue(new TypeError('fetch failed'));
      const small = '-0.1184,51.4991,-0.11,51.5021';
      await getSpots(small);
      const callsAfterFailure = t.fetch.mock.calls.length;

      const response = await getSpots(small);

      expect(response.json()).toMatchObject({ stale: true });
      expect(t.fetch).toHaveBeenCalledTimes(callsAfterFailure);
    });

    it('ignores entries from an older cache version', async () => {
      const oldKey = 'spots:v1:-0.2,51.4,0.0,51.6';
      t.db
        .prepare(
          'INSERT INTO cache (key, payload_json, fetched_at, ttl_seconds) VALUES (?, ?, ?, ?)',
        )
        .run(oldKey, '[]', Date.parse('2026-06-01T12:00:00Z'), DAY_MS / 1000);
      t.fetch.mockResolvedValue(jsonResponse(wideBody));

      await getSpots('-0.1184,51.4991,-0.11,51.5021');

      expect(t.fetch).toHaveBeenCalledTimes(1);
    });
  });

  it.each([
    ['missing bbox', '/api/spots'],
    ['malformed bbox', '/api/spots?bbox=1,2,3'],
    ['too-large area', '/api/spots?bbox=-1,51,0,52'],
    ['repeated bbox param', `/api/spots?bbox=${BBOX}&bbox=${BBOX}`],
  ])('returns 400 for %s without calling Overpass', async (_label, url) => {
    const response = await t.app.inject({ method: 'GET', url });

    expect(response.statusCode).toBe(400);
    expect(response.json()).toHaveProperty('error');
    expect(t.fetch).not.toHaveBeenCalled();
  });
});
