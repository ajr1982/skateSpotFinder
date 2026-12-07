import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestApp, jsonResponse, type TestApp } from '../test-helpers.js';
import { USER_AGENT } from '../upstream/http.js';

const T0 = 1_780_315_200; // 2026-06-01T12:00:00Z in unix seconds
const forecastBody = {
  utc_offset_seconds: 0,
  hourly: {
    time: [T0],
    temperature_2m: [15],
    precipitation: [0],
    wind_speed_10m: [10],
    relative_humidity_2m: [60],
  },
};
const MINUTE_MS = 60 * 1000;

describe('GET /api/weather', () => {
  let t: TestApp;

  beforeEach(() => {
    t = createTestApp();
  });

  afterEach(async () => {
    await t.app.close();
  });

  const getWeather = (query = 'lat=51.5074&lon=-0.1278') =>
    t.app.inject({ method: 'GET', url: `/api/weather?${query}` });

  it('returns hourly weather for the snapped weather cell', async () => {
    t.fetch.mockResolvedValue(jsonResponse(forecastBody));

    const response = await getWeather();

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({
      lat: 51.5,
      lon: -0.1,
      hours: [
        // The last hour has no rain total: Open-Meteo reports it at the next timestamp.
        { time: T0 * 1000, temperatureC: 15, precipitationMm: null, windKmh: 10, humidityPct: 60 },
      ],
      fetchedAt: '2026-06-01T12:00:00.000Z',
      utcOffsetSeconds: 0,
      stale: false,
    });
  });

  it('asks Open-Meteo for the cell centre, with our User-Agent', async () => {
    t.fetch.mockResolvedValue(jsonResponse(forecastBody));

    await getWeather();

    const [url, init] = t.fetch.mock.calls[0] ?? [];
    const params = new URL(String(url)).searchParams;
    expect(params.get('latitude')).toBe('51.5');
    expect(params.get('longitude')).toBe('-0.1');
    expect(init?.headers).toMatchObject({ 'User-Agent': USER_AGENT });
  });

  it('serves spots in the same cell from one cached response', async () => {
    t.fetch.mockResolvedValue(jsonResponse(forecastBody));

    await getWeather('lat=51.52&lon=-0.11');
    await getWeather('lat=51.48&lon=-0.14');

    expect(t.fetch).toHaveBeenCalledTimes(1);
  });

  it('refetches after 30 minutes', async () => {
    t.fetch.mockResolvedValue(jsonResponse(forecastBody));

    await getWeather();
    t.advance(29 * MINUTE_MS);
    await getWeather();
    t.advance(2 * MINUTE_MS);
    await getWeather();

    expect(t.fetch).toHaveBeenCalledTimes(2);
  });

  it('serves stale weather with stale: true when Open-Meteo fails', async () => {
    t.fetch
      .mockResolvedValueOnce(jsonResponse(forecastBody))
      .mockResolvedValueOnce(jsonResponse({ error: true, reason: 'busy' }, 503));

    await getWeather();
    t.advance(31 * MINUTE_MS);
    const response = await getWeather();

    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ stale: true, fetchedAt: '2026-06-01T12:00:00.000Z' });
  });

  it('returns 502 when Open-Meteo fails and nothing is cached', async () => {
    t.fetch.mockRejectedValue(new TypeError('fetch failed'));

    const response = await getWeather();

    expect(response.statusCode).toBe(502);
    expect(response.json()).toHaveProperty('error');
  });

  it.each([
    ['missing lat', 'lon=0'],
    ['missing lon', 'lat=0'],
    ['blank lat', 'lat=&lon=0'],
    ['non-numeric', 'lat=abc&lon=0'],
    ['lat out of range', 'lat=91&lon=0'],
    ['lon out of range', 'lat=0&lon=-181'],
    ['repeated param', 'lat=1&lat=2&lon=0'],
  ])('returns 400 for %s without calling Open-Meteo', async (_label, query) => {
    const response = await getWeather(query);

    expect(response.statusCode).toBe(400);
    expect(t.fetch).not.toHaveBeenCalled();
  });
});
