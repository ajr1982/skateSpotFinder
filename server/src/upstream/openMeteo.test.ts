import { describe, expect, it } from 'vitest';
import { forecastUrl, normalizeOpenMeteo } from './openMeteo.js';

const T0 = 1_780_315_200; // 2026-06-01T12:00:00Z in unix seconds

function forecast(overrides: Record<string, unknown[]> = {}) {
  return {
    latitude: 51.5,
    longitude: -0.1,
    utc_offset_seconds: 3600,
    hourly: {
      time: [T0, T0 + 3600],
      temperature_2m: [15.2, 14.8],
      precipitation: [0, 0.4],
      wind_speed_10m: [12, 18.5],
      relative_humidity_2m: [70, 82],
      ...overrides,
    },
  };
}

describe('forecastUrl', () => {
  it('asks for the hourly fields, past day and week ahead, in unix time', () => {
    const url = new URL(forecastUrl(51.5, -0.1));

    expect(url.searchParams.get('latitude')).toBe('51.5');
    expect(url.searchParams.get('longitude')).toBe('-0.1');
    expect(url.searchParams.get('hourly')).toBe(
      'temperature_2m,precipitation,wind_speed_10m,relative_humidity_2m',
    );
    expect(url.searchParams.get('past_days')).toBe('1');
    expect(url.searchParams.get('forecast_days')).toBe('7');
    expect(url.searchParams.get('timeformat')).toBe('unixtime');
    expect(url.searchParams.get('timezone')).toBe('auto');
  });
});

describe('normalizeOpenMeteo', () => {
  it('zips the parallel hourly arrays into hours, with times in ms', () => {
    expect(normalizeOpenMeteo(forecast()).hours).toEqual([
      { time: T0 * 1000, temperatureC: 15.2, precipitationMm: 0.4, windKmh: 12, humidityPct: 70 },
      {
        time: (T0 + 3600) * 1000,
        temperatureC: 14.8,
        precipitationMm: null,
        windKmh: 18.5,
        humidityPct: 82,
      },
    ]);
  });

  it("moves rain back an hour: Open-Meteo's 13:00 value is the rain from 12:00 to 13:00", () => {
    const hours = normalizeOpenMeteo(
      forecast({
        time: [T0, T0 + 3600, T0 + 7200],
        precipitation: [9, 1, 2],
        temperature_2m: [1, 2, 3],
        wind_speed_10m: [1, 2, 3],
        relative_humidity_2m: [1, 2, 3],
      }),
    ).hours;

    expect(hours.map((hour) => hour.precipitationMm)).toEqual([1, 2, null]);
    expect(hours.map((hour) => hour.temperatureC)).toEqual([1, 2, 3]); // readings stay put
  });

  it('leaves rain null for the hour before a gap in the timestamps', () => {
    const { hours } = normalizeOpenMeteo(forecast({ time: [T0, T0 + 7200] }));

    expect(hours[0]?.precipitationMm).toBeNull();
  });

  it('throws on a non-numeric timestamp', () => {
    expect(() => normalizeOpenMeteo(forecast({ time: [T0, 'soon'] }))).toThrow('timestamp');
  });

  it('keeps gaps as null', () => {
    const [hour] = normalizeOpenMeteo(
      forecast({ precipitation: [0, null], wind_speed_10m: ['x', 1] }),
    ).hours;

    expect(hour).toMatchObject({ precipitationMm: null, windKmh: null });
  });

  it("returns the cell's UTC offset", () => {
    expect(normalizeOpenMeteo(forecast()).utcOffsetSeconds).toBe(3600);
  });

  it('throws on an Open-Meteo error body', () => {
    expect(() => normalizeOpenMeteo({ error: true, reason: 'Latitude must be in range' })).toThrow(
      'Open-Meteo error: Latitude must be in range',
    );
  });

  it.each([
    ['null', null],
    ['no hourly block', { latitude: 1, utc_offset_seconds: 0 }],
    ['no UTC offset', { ...forecast(), utc_offset_seconds: undefined }],
    ['a non-numeric UTC offset', { ...forecast(), utc_offset_seconds: 'UTC' }],
    ['a missing column', forecast({ precipitation: undefined as unknown as unknown[] })],
    ['a column of the wrong length', forecast({ temperature_2m: [15] })],
  ])('throws on %s', (_label, body) => {
    expect(() => normalizeOpenMeteo(body)).toThrow();
  });
});
