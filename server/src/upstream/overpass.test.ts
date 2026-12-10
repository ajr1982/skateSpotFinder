import type { BBox } from '@skate/shared';
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest';
import { jsonResponse } from '../test-helpers.js';
import { UpstreamError, type Fetch } from './http.js';
import {
  buildOverpassQuery,
  fetchSpots,
  normalizeOverpass,
  parseOverpassUrls,
  RETRY_DELAY_MS,
} from './overpass.js';

describe('buildOverpassQuery', () => {
  it('uses Overpass (south,west,north,east) bbox order for both tag queries', () => {
    const query = buildOverpassQuery([-0.2, 51.4, -0.1, 51.6]);

    expect(query).toContain('nwr["leisure"="skatepark"](51.4,-0.2,51.6,-0.1)');
    expect(query).toContain('nwr["sport"~"(^|;)skateboard(;|$)"](51.4,-0.2,51.6,-0.1)');
    expect(query).toContain('out center tags');
  });

  // Mirrors the Overpass regex, so the test checks which `sport` values it accepts.
  it.each([
    ['skateboard', true],
    ['skateboard;bmx', true],
    ['bmx;skateboard;roller_skating', true],
    ['bmx', false],
    ['skateboarding_shop', false],
  ])('matches sport=%s: %s', (sport, expected) => {
    const pattern = /"sport"~"(.+?)"/.exec(buildOverpassQuery([0, 0, 1, 1]))?.[1] ?? '';
    expect(new RegExp(pattern).test(sport)).toBe(expected);
  });
});

describe('normalizeOverpass', () => {
  it('maps a skatepark node to a park spot with only the tags we use', () => {
    const spots = normalizeOverpass({
      elements: [
        {
          type: 'node',
          id: 1,
          lat: 51.5,
          lon: -0.1,
          tags: {
            leisure: 'skatepark',
            name: 'Southbank',
            surface: 'concrete',
            lit: 'yes',
            wheelchair: 'no',
          },
        },
      ],
    });

    expect(spots).toEqual([
      {
        id: 'node/1',
        name: 'Southbank',
        kind: 'park',
        lat: 51.5,
        lon: -0.1,
        tags: { surface: 'concrete', lit: 'yes' },
      },
    ]);
  });

  it('uses the center point for ways and relations', () => {
    const [spot] = normalizeOverpass({
      elements: [
        { type: 'way', id: 2, center: { lat: 51.4, lon: -0.2 }, tags: { leisure: 'skatepark' } },
      ],
    });

    expect(spot).toMatchObject({ id: 'way/2', lat: 51.4, lon: -0.2 });
  });

  // Real London data: most skateparks are leisure=pitch + sport=skateboard.
  it.each(['pitch', 'sports_centre', 'track'])(
    'treats leisure=%s + sport=skateboard as a park',
    (leisure) => {
      const [spot] = normalizeOverpass({
        elements: [
          {
            type: 'way',
            id: 3,
            center: { lat: 1, lon: 2 },
            tags: { leisure, sport: 'skateboard' },
          },
        ],
      });

      expect(spot?.kind).toBe('park');
    },
  );

  it('treats sport=skateboard with no leisure tag as a street spot', () => {
    const [spot] = normalizeOverpass({
      elements: [{ type: 'node', id: 3, lat: 1, lon: 2, tags: { sport: 'skateboard' } }],
    });

    expect(spot?.kind).toBe('street');
  });

  it('drops skate shops, which match sport=skateboard but are not spots', () => {
    const spots = normalizeOverpass({
      elements: [
        { type: 'node', id: 8, lat: 1, lon: 2, tags: { shop: 'sports', sport: 'skateboard' } },
        {
          type: 'node',
          id: 9,
          lat: 1,
          lon: 2,
          tags: { 'disused:shop': 'sports', sport: 'skateboard' },
        },
      ],
    });

    expect(spots).toEqual([]);
  });

  it('names unnamed or blank-named spots "Skate spot"', () => {
    const spots = normalizeOverpass({
      elements: [
        { type: 'node', id: 4, lat: 1, lon: 2 },
        { type: 'node', id: 5, lat: 1, lon: 2, tags: { name: '  ' } },
      ],
    });

    expect(spots.map((s) => s.name)).toEqual(['Skate spot', 'Skate spot']);
    expect(spots[0]?.tags).toEqual({});
  });

  it('drops elements without coordinates', () => {
    expect(normalizeOverpass({ elements: [{ type: 'relation', id: 6, tags: {} }] })).toEqual([]);
  });

  it('de-duplicates features matched by both queries', () => {
    const element = {
      type: 'node',
      id: 7,
      lat: 1,
      lon: 2,
      tags: { leisure: 'skatepark', sport: 'skateboard' },
    };

    expect(normalizeOverpass({ elements: [element, element] })).toHaveLength(1);
  });

  it('throws on an unexpected response shape', () => {
    expect(() => normalizeOverpass({ remark: 'runtime error' })).toThrow(
      'Unexpected Overpass response',
    );
    expect(() => normalizeOverpass(null)).toThrow();
  });

  // The shape Overpass actually sends when it's overloaded: HTTP 200, empty elements, a remark.
  it.each([
    'runtime error: Query timed out in "query" at line 1 after 26 seconds.',
    'runtime error: Query run out of memory using about 2048 MB of RAM.',
  ])('throws when the remark reports a runtime error: %s', (remark) => {
    expect(() => normalizeOverpass({ elements: [], remark })).toThrow('Overpass error');
  });
});

describe('parseOverpassUrls', () => {
  it('uses the main instance when unset or blank', () => {
    expect(parseOverpassUrls(undefined)).toEqual(['https://overpass-api.de/api/interpreter']);
    expect(parseOverpassUrls(' , ')).toEqual(['https://overpass-api.de/api/interpreter']);
  });

  it('splits a comma-separated list and trims spaces', () => {
    expect(parseOverpassUrls('https://a.example/api, https://b.example/api,')).toEqual([
      'https://a.example/api',
      'https://b.example/api',
    ]);
  });
});

describe('fetchSpots', () => {
  const BBOX: BBox = [-0.2, 51.4, -0.1, 51.6];
  const URLS = ['https://a.example/api', 'https://b.example/api', 'https://c.example/api'];
  const good = {
    elements: [{ type: 'node', id: 1, lat: 51.5, lon: -0.1, tags: { leisure: 'skatepark' } }],
  };
  const sleep = vi.fn<(ms: number) => Promise<void>>(() => Promise.resolve());
  beforeEach(() => sleep.mockClear());
  const htmlErrorPage = () =>
    new Response('<?xml version="1.0"?><html>runtime error</html>', {
      headers: { 'Content-Type': 'text/html' },
    });

  it('only asks the first instance when it answers', async () => {
    const fetchFn = vi.fn<Fetch>().mockResolvedValue(jsonResponse(good));

    await expect(fetchSpots(fetchFn, BBOX, { urls: URLS, sleep })).resolves.toHaveLength(1);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(fetchFn.mock.calls[0]?.[0]).toBe(URLS[0]);
  });

  it('moves on past refused connections, error statuses, HTML pages and error remarks', async () => {
    const fetchFn = vi
      .fn<Fetch>()
      .mockRejectedValueOnce(new TypeError('fetch failed'))
      .mockResolvedValueOnce(jsonResponse({}, 504))
      .mockResolvedValueOnce(htmlErrorPage())
      .mockResolvedValueOnce(jsonResponse({ elements: [], remark: 'runtime error: timed out' }))
      .mockResolvedValueOnce(jsonResponse(good));
    const urls = [
      'https://1.example',
      'https://2.example',
      'https://3.example',
      'https://4.example',
      'https://5.example',
    ];

    await expect(fetchSpots(fetchFn, BBOX, { urls, sleep })).resolves.toHaveLength(1);
    expect(fetchFn.mock.calls.map(([url]) => url)).toEqual(urls);
  });

  it('sends the same query to each instance', async () => {
    const fetchFn = vi
      .fn<Fetch>()
      .mockResolvedValueOnce(jsonResponse({}, 502))
      .mockResolvedValueOnce(jsonResponse(good));

    await fetchSpots(fetchFn, BBOX, { urls: URLS, sleep });

    const [first, second] = fetchFn.mock.calls.map(([, init]) => init?.body);
    expect(second).toBe(first);
  });

  it('waits and goes through the list once more when every instance fails', async () => {
    const fetchFn = vi
      .fn<Fetch>()
      .mockResolvedValueOnce(jsonResponse({}, 504))
      .mockResolvedValueOnce(jsonResponse({}, 504))
      .mockResolvedValueOnce(jsonResponse({}, 504))
      .mockResolvedValueOnce(jsonResponse(good));

    await expect(fetchSpots(fetchFn, BBOX, { urls: URLS, sleep })).resolves.toHaveLength(1);
    expect(sleep).toHaveBeenCalledExactlyOnceWith(RETRY_DELAY_MS);
    expect(fetchFn.mock.calls.map(([url]) => url)).toEqual([...URLS, URLS[0]]);
  });

  it('does not wait when an instance answers first time', async () => {
    const fetchFn = vi
      .fn<Fetch>()
      .mockResolvedValueOnce(jsonResponse({}, 504))
      .mockResolvedValueOnce(jsonResponse(good));

    await fetchSpots(fetchFn, BBOX, { urls: URLS, sleep });

    expect(sleep).not.toHaveBeenCalled();
  });

  it('names every failed instance when all of them fail twice', async () => {
    const failRound = (fn: Mock<Fetch>) =>
      fn
        .mockResolvedValueOnce(jsonResponse({}, 504))
        .mockResolvedValueOnce(htmlErrorPage())
        .mockRejectedValueOnce(new TypeError('fetch failed'));
    const fetchFn = failRound(failRound(vi.fn<Fetch>()));

    const failure = fetchSpots(fetchFn, BBOX, { urls: URLS, sleep });

    await expect(failure).rejects.toThrow(UpstreamError);
    await expect(failure).rejects.toThrow(
      "https://a.example/api: https://a.example/api responded 504; https://b.example/api: https://b.example/api sent a response that isn't JSON; https://c.example/api: fetch failed",
    );
    expect(fetchFn).toHaveBeenCalledTimes(6);
    expect(sleep).toHaveBeenCalledOnce();
  });

  it('does not retry when an instance timed out', async () => {
    const timeout = new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    const fetchFn = vi
      .fn<Fetch>()
      .mockRejectedValueOnce(timeout)
      .mockResolvedValueOnce(jsonResponse({}, 504))
      .mockResolvedValueOnce(jsonResponse({}, 504));

    await expect(fetchSpots(fetchFn, BBOX, { urls: URLS, sleep })).rejects.toThrow(UpstreamError);
    expect(fetchFn).toHaveBeenCalledTimes(3);
    expect(sleep).not.toHaveBeenCalled();
  });

  it('runs each round through the limiter separately, pausing outside it', async () => {
    const events: string[] = [];
    const limit = async <T>(task: () => Promise<T>) => {
      events.push('take slot');
      try {
        return await task();
      } finally {
        events.push('release slot');
      }
    };
    sleep.mockImplementationOnce(async () => {
      events.push('pause');
    });
    const fetchFn = vi
      .fn<Fetch>()
      .mockResolvedValueOnce(jsonResponse({}, 504))
      .mockResolvedValueOnce(jsonResponse(good));

    await fetchSpots(fetchFn, BBOX, { urls: [URLS[0] ?? ''], sleep, limit });

    expect(events).toEqual(['take slot', 'release slot', 'pause', 'take slot', 'release slot']);
  });
});
