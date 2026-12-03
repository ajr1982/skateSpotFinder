import { describe, expect, it } from 'vitest';
import { labelFor, scoreSpot } from './score.js';
import type { SpotTags } from './index.js';
import type { WeatherHour } from './weather.js';

const HOUR_MS = 60 * 60 * 1000;
// Half past the hour, so "the current hour" (12:00–13:00) is unambiguous.
const NOW = Date.parse('2026-06-01T12:30:00Z');
const CURRENT_HOUR = Date.parse('2026-06-01T12:00:00Z');

/**
 * Hourly weather from 30h before to 48h after the current hour: dry, 15°C, light wind,
 * 60% humidity unless overridden. Keys are hour offsets: 0 is the current hour, -1 the one
 * before (11:00–12:00, which ended 30 minutes before NOW).
 */
function weather(overrides: Record<number, Partial<WeatherHour>> = {}): WeatherHour[] {
  const hours: WeatherHour[] = [];
  for (let offset = -30; offset <= 48; offset++) {
    hours.push({
      time: CURRENT_HOUR + offset * HOUR_MS,
      temperatureC: 15,
      precipitationMm: 0,
      windKmh: 10,
      humidityPct: 60,
      ...overrides[offset],
    });
  }
  return hours;
}

function score(overrides: Record<number, Partial<WeatherHour>> = {}, tags: SpotTags = {}) {
  return scoreSpot({ hours: weather(overrides), now: NOW, tags });
}

describe('scoreSpot: dry, mild weather', () => {
  it('is a perfect Go with a "dry" reason', () => {
    expect(score()).toEqual({ score: 100, label: 'Go', reason: 'Dry for 24h+, light wind' });
  });

  it('describes the wind when there is no penalty', () => {
    expect(score({ 0: { windKmh: 3 } })?.reason).toBe('Dry for 24h+, calm');
    expect(score({ 0: { windKmh: 20 } })?.reason).toBe('Dry for 24h+, breezy');
  });
});

describe('scoreSpot: rain now and soon', () => {
  it('penalises rain in the current hour', () => {
    expect(score({ 0: { precipitationMm: 0.5 } })).toEqual({
      score: 30,
      label: 'Wait',
      reason: 'Raining now',
    });
  });

  it('treats exactly RAIN_NOW_MM as raining, and just below it as dry', () => {
    expect(score({ 0: { precipitationMm: 0.1 } })?.reason).toBe('Raining now');
    expect(score({ 0: { precipitationMm: 0.09 } })?.score).toBe(100);
  });

  it('penalises rain expected in the next 2 hours', () => {
    expect(score({ 2: { precipitationMm: 1 } })).toEqual({
      score: 60,
      label: 'Maybe',
      reason: 'Rain expected within 2h',
    });
  });

  it('ignores rain 3 or more hours ahead', () => {
    expect(score({ 3: { precipitationMm: 5 } })?.score).toBe(100);
  });

  it('is No during all-day drizzle (0.1–0.2 mm/h), not Wait', () => {
    // Real London weather on 2026-12-03 that prompted RAIN_SOON_MM = RAIN_NOW_MM.
    expect(
      score({
        [-1]: { precipitationMm: 0.1 },
        0: { precipitationMm: 0.2 },
        1: { precipitationMm: 0.1 },
      }),
    ).toMatchObject({ score: 0, label: 'No', reason: 'Raining now' });
  });

  it('is No when it is raining now and will keep raining', () => {
    expect(score({ 0: { precipitationMm: 2 }, 1: { precipitationMm: 2 } })).toMatchObject({
      score: 0,
      label: 'No',
      reason: 'Raining now',
    });
  });
});

describe('scoreSpot: drying after rain', () => {
  // Rain in hour -1 ended 0.5h before NOW.
  it.each([
    ['concrete', 2, 55, 'Maybe'],
    ['asphalt', 3, 50, 'Maybe'],
    ['wood', 6, 45, 'Wait'],
    [undefined, 3, 50, 'Maybe'], // unknown surface uses the middle value (asphalt)
    ['gravel', 3, 50, 'Maybe'], // unlisted surface too
  ])('on %s (dries in %ih) scores %i just after rain', (surface, _dryingHours, expected, label) => {
    const result = score({ [-1]: { precipitationMm: 1 } }, { surface });

    expect(result?.score).toBe(expected);
    expect(result?.label).toBe(label);
    expect(result?.reason).toMatch(/^Drying after rain \(about \d+h left\)$/);
  });

  it('says how long is left', () => {
    // Wood: 6h drying, 0.5h since rain -> 5.5h left, rounded up.
    expect(score({ [-1]: { precipitationMm: 1 } }, { surface: 'wood' })?.reason).toBe(
      'Drying after rain (about 6h left)',
    );
  });

  it('is fully dry once the drying time has passed', () => {
    // Concrete dries in 2h; rain in hour -3 ended 2.5h ago.
    expect(score({ [-3]: { precipitationMm: 1 } }, { surface: 'concrete' })).toEqual({
      score: 100,
      label: 'Go',
      reason: 'Dry for 2h, light wind',
    });
  });

  it('dries more slowly in humid air', () => {
    // Concrete 2h x 1.5 = 3h; 2.5h since rain -> 1/6 wet -> 10 points.
    const result = score(
      { [-3]: { precipitationMm: 1 }, 0: { humidityPct: 90 } },
      { surface: 'concrete' },
    );
    expect(result?.score).toBe(90);
  });

  it('dries more slowly after heavy rain', () => {
    // 6mm in the last 24h doubles concrete's drying time to 4h; 2.5h since -> 23 points.
    const result = score({ [-3]: { precipitationMm: 6 } }, { surface: 'concrete' });
    expect(result?.score).toBe(77);
  });

  it('ignores drizzle below WET_RAIN_MM', () => {
    expect(score({ [-1]: { precipitationMm: 0.05 } })?.score).toBe(100);
  });

  it('ignores rain more than 24 hours ago', () => {
    expect(score({ [-26]: { precipitationMm: 10 } })?.reason).toBe('Dry for 24h+, light wind');
  });

  it('does not also add a wet penalty while it is raining now', () => {
    expect(score({ [-1]: { precipitationMm: 2 }, 0: { precipitationMm: 0.5 } })?.score).toBe(30);
  });
});

describe('scoreSpot: wind', () => {
  it.each([
    [25, 100],
    [26, 90],
    [35, 90],
    [36, 70],
    [50, 70],
    [51, 50],
  ])('at %i km/h scores %i', (windKmh, expected) => {
    expect(score({ 0: { windKmh } })?.score).toBe(expected);
  });

  it('explains strong wind with its speed', () => {
    expect(score({ 0: { windKmh: 38.4 } })?.reason).toBe('Windy (38 km/h)');
  });
});

describe('scoreSpot: temperature', () => {
  it.each([
    [-3, 60, 'Freezing risk (-3°C)'],
    [1.9, 60, 'Freezing risk (2°C)'],
    [2, 90, 'Cold (2°C)'],
    [5, 100, 'Dry for 24h+, light wind'],
    [28, 100, 'Dry for 24h+, light wind'],
    [28.5, 90, 'Hot (29°C)'],
    [32, 90, 'Hot (32°C)'],
    [33, 70, 'Very hot (33°C)'],
  ])('at %s°C scores %i (%s)', (temperatureC, expected, reason) => {
    expect(score({ 0: { temperatureC } })).toMatchObject({ score: expected, reason });
  });
});

describe('scoreSpot: indoor and covered spots', () => {
  const soaking = { [-1]: { precipitationMm: 5 }, 0: { precipitationMm: 5, windKmh: 60 } };

  it('ignores weather entirely for indoor spots, even with no weather data', () => {
    const expected = { score: 100, label: 'Go', reason: "Indoor: weather doesn't matter" };
    expect(score(soaking, { indoor: 'yes' })).toEqual(expected);
    expect(scoreSpot({ hours: [], now: NOW, tags: { indoor: 'yes' } })).toEqual(expected);
  });

  it('treats indoor=no as outdoor', () => {
    expect(score({ 0: { precipitationMm: 1 } }, { indoor: 'no' })?.reason).toBe('Raining now');
  });

  it('ignores rain under cover but still counts wind and temperature', () => {
    expect(
      score({ 0: { precipitationMm: 5 }, 1: { precipitationMm: 5 } }, { covered: 'yes' }),
    ).toEqual({
      score: 100,
      label: 'Go',
      reason: 'Covered, light wind',
    });
    expect(score({ 0: { precipitationMm: 5, windKmh: 40 } }, { covered: 'roof' })?.score).toBe(70);
  });
});

describe('scoreSpot: combining penalties', () => {
  it('adds penalties and explains the biggest one', () => {
    // Rain soon (-40) + windy (-30) + cold (-10)
    expect(score({ 0: { windKmh: 40, temperatureC: 3 }, 1: { precipitationMm: 1 } })).toEqual({
      score: 20,
      label: 'No',
      reason: 'Rain expected within 2h',
    });
  });

  it('never goes below 0', () => {
    const result = score({
      0: { precipitationMm: 3, windKmh: 70, temperatureC: -5 },
      1: { precipitationMm: 3 },
    });
    expect(result?.score).toBe(0);
  });
});

describe('scoreSpot: missing data', () => {
  it('returns null when no hour covers now', () => {
    expect(scoreSpot({ hours: [], now: NOW, tags: {} })).toBeNull();
    expect(scoreSpot({ hours: weather(), now: NOW + 100 * HOUR_MS, tags: {} })).toBeNull();
  });

  it('skips rules whose values are null', () => {
    const result = score({ 0: { precipitationMm: null, windKmh: null, temperatureC: null } });
    expect(result).toEqual({ score: 100, label: 'Go', reason: 'Dry for 24h+' });
  });

  it('counts an hour as current from its first millisecond', () => {
    const hours = weather({ 0: { precipitationMm: 1 } });
    expect(scoreSpot({ hours, now: CURRENT_HOUR, tags: {} })?.reason).toBe('Raining now');
    expect(scoreSpot({ hours, now: CURRENT_HOUR - 1, tags: {} })?.reason).not.toBe('Raining now');
  });
});

describe('labelFor', () => {
  it.each([
    [100, 'Go'],
    [75, 'Go'],
    [74, 'Maybe'],
    [50, 'Maybe'],
    [49, 'Wait'],
    [25, 'Wait'],
    [24, 'No'],
    [0, 'No'],
  ])('labels %i as %s', (value, label) => {
    expect(labelFor(value)).toBe(label);
  });
});
