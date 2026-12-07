import { describe, expect, it } from 'vitest';
import type { Spot, WeatherHour, WeatherResponse } from '@skate/shared';
import { cellKey, scoreDisplay, scoreSpots, type WeatherByCell } from './scoring';

const HOUR_MS = 60 * 60 * 1000;
const NOW = Date.parse('2026-06-01T12:30:00Z');

function spot(id: string, name: string, lat: number, tags: Spot['tags'] = {}): Spot {
  return { id, name, kind: 'park', lat, lon: -0.1, tags };
}

function forecast(rainNowMm: number): WeatherResponse {
  const hours: WeatherHour[] = [];
  for (let offset = -30; offset <= 48; offset++) {
    hours.push({
      time: Date.parse('2026-06-01T12:00:00Z') + offset * HOUR_MS,
      temperatureC: 15,
      precipitationMm: offset === 0 ? rainNowMm : 0,
      windKmh: 10,
      humidityPct: 60,
    });
  }
  return {
    lat: 0,
    lon: 0,
    hours,
    utcOffsetSeconds: 0,
    fetchedAt: '2026-06-01T12:00:00Z',
    stale: false,
  };
}

// Spots at lat 51.5 and 52.0 fall in different weather cells.
const dryCell = cellKey({ lat: 51.5, lon: -0.1 });
const wetCell = cellKey({ lat: 52, lon: -0.1 });

describe('scoreSpots', () => {
  it('scores each spot from its own cell and sorts best first, then by name', () => {
    const weather: WeatherByCell = new Map([
      [dryCell, { data: forecast(0), isPending: false }],
      [wetCell, { data: forecast(3), isPending: false }],
    ]);
    const spots = [
      spot('1', 'Wet park', 52.01),
      spot('2', 'Zed dry', 51.49),
      spot('3', 'Alpha dry', 51.51),
    ];

    const result = scoreSpots(spots, weather, NOW);

    expect(result.map((s) => [s.spot.name, s.result?.label])).toEqual([
      ['Alpha dry', 'Go'],
      ['Zed dry', 'Go'],
      ['Wet park', 'Wait'], // raining this hour only: 100 - 70
    ]);
  });

  it('puts spots without a score last, marked loading or unavailable', () => {
    const failedCell = cellKey({ lat: 45, lon: -0.1 });
    const weather: WeatherByCell = new Map([
      [dryCell, { data: forecast(0), isPending: false }],
      [wetCell, { isPending: true }],
      [failedCell, { isPending: false }],
    ]);
    const spots = [
      spot('1', 'Loading', 52.01),
      spot('2', 'Not requested yet', 40),
      spot('3', 'Dry', 51.5),
      spot('4', 'Failed', 45),
    ];

    const result = scoreSpots(spots, weather, NOW);

    expect(result.map((s) => [s.spot.name, s.weather])).toEqual([
      ['Dry', 'ready'],
      ['Failed', 'unavailable'],
      ['Loading', 'loading'],
      ['Not requested yet', 'loading'],
    ]);
  });

  it('scores indoor spots even before any weather arrives', () => {
    const [scored] = scoreSpots([spot('1', 'Indoor', 52, { indoor: 'yes' })], new Map(), NOW);

    expect(scored?.result?.label).toBe('Go');
  });
});

describe('scoreDisplay', () => {
  const base = spot('1', 'A', 51.5);

  it.each([
    ['Go', '✓', 'go'],
    ['Maybe', '~', 'maybe'],
    ['Wait', '‖', 'wait'],
    ['No', '✕', 'no'],
  ] as const)('gives %s the symbol %s and tone %s', (label, symbol, tone) => {
    const display = scoreDisplay({
      spot: base,
      result: { score: 50, label, reason: 'r' },
      weather: 'ready',
    });

    expect(display).toEqual({ label, reason: 'r', symbol, tone });
  });

  it('gives indoor spots their own symbol', () => {
    const display = scoreDisplay({
      spot: { ...base, tags: { indoor: 'yes' } },
      result: { score: 100, label: 'Go', reason: "Indoor: weather doesn't matter" },
      weather: 'ready',
    });

    expect(display.symbol).toBe('⌂');
  });

  it('describes loading and missing weather', () => {
    expect(scoreDisplay({ spot: base, result: null, weather: 'loading' })).toMatchObject({
      label: 'Checking',
      tone: 'unknown',
    });
    expect(scoreDisplay({ spot: base, result: null, weather: 'unavailable' })).toMatchObject({
      label: 'No data',
      reason: 'Weather unavailable',
    });
  });
});
