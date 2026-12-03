import { describe, expect, it } from 'vitest';
import { labelFor, scoreSpot } from './score.js';
import type { SpotTags } from './index.js';
import type { WeatherHour } from './weather.js';

// Edge cases for scoreSpot that score.test.ts doesn't cover, written to try to break it.
// Tests commented "Was a bug" caught real problems (since fixed) and now guard against regressions.

const HOUR_MS = 60 * 60 * 1000;
const MINUTE_MS = 60 * 1000;
// Half past the hour, so "the current hour" (12:00–13:00) is unambiguous.
const NOW = Date.parse('2026-06-01T12:30:00Z');
const CURRENT_HOUR = Date.parse('2026-06-01T12:00:00Z');

/**
 * Hourly weather from 30h before to 48h after the current hour: dry, 15°C, light wind,
 * 60% humidity unless overridden. Keys are hour offsets: 0 is the current hour.
 * `omit` drops hours entirely, to simulate gaps in the series.
 */
function weather(
  overrides: Record<number, Partial<WeatherHour>> = {},
  omit: number[] = [],
): WeatherHour[] {
  const hours: WeatherHour[] = [];
  for (let offset = -30; offset <= 48; offset++) {
    if (omit.includes(offset)) continue;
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

function score(
  overrides: Record<number, Partial<WeatherHour>> = {},
  tags: SpotTags = {},
  now: number = NOW,
) {
  return scoreSpot({ hours: weather(overrides), now, tags });
}

/** Same rain at every offset in [from, to]. */
function rainBetween(from: number, to: number, precipitationMm: number) {
  const overrides: Record<number, Partial<WeatherHour>> = {};
  for (let offset = from; offset <= to; offset++) overrides[offset] = { precipitationMm };
  return overrides;
}

/** Small seeded PRNG (mulberry32) so the randomised test is reproducible. */
function prng(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('scoreSpot edge cases: output invariants', () => {
  it('always returns an integer score in 0–100 whose label matches labelFor(score)', () => {
    const random = prng(42);
    const pick = <T>(values: readonly T[]): T => values[Math.floor(random() * values.length)]!;
    const maybeNull = (value: number) => (random() < 0.1 ? null : value);
    const surfaces = [undefined, 'concrete', 'asphalt', 'wood', 'gravel', 'paving_stones', ''];
    const flags = [undefined, 'yes', 'no', 'roof'];

    for (let run = 0; run < 500; run++) {
      const hours = weather().map((hour) => ({
        ...hour,
        temperatureC: maybeNull(-15 + random() * 55),
        precipitationMm: maybeNull(random() < 0.6 ? 0 : random() * 8),
        windKmh: maybeNull(random() * 80),
        humidityPct: maybeNull(random() * 100),
      }));
      const tags: SpotTags = { surface: pick(surfaces), covered: pick(flags) };
      const now = CURRENT_HOUR + Math.floor(random() * HOUR_MS);
      const result = scoreSpot({ hours, now, tags });

      expect(result).not.toBeNull();
      const { score: value, label, reason } = result!;
      expect(Number.isInteger(value)).toBe(true);
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThanOrEqual(100);
      expect(label).toBe(labelFor(value));
      expect(reason).not.toBe('');
      expect(reason).not.toMatch(/NaN|undefined|null|Infinity/);
      expect(reason).not.toMatch(/about 0h left/);
      expect(reason).not.toMatch(/Dry for 0h/);
    }
  });

  it('never says "about 0h left" or "Dry for 0h" at any minute while concrete dries', () => {
    // Rain in hour -2 ended at 11:00; concrete dries by 13:00. Walk every minute up to then.
    const hours = weather({ [-2]: { precipitationMm: 1 } });
    for (let minute = 0; minute < 60; minute++) {
      const reason = scoreSpot({
        hours,
        now: CURRENT_HOUR + minute * MINUTE_MS,
        tags: { surface: 'concrete' },
      })?.reason;
      expect(reason).toMatch(
        /^(Drying after rain \(about [1-9]h left\)|Dry for [1-9]h, light wind)$/,
      );
    }
  });

  it('says "about 1h left" in the last minutes of drying', () => {
    // 1h58m since rain on concrete (2h): 1/60 wet -> 1 point, 2 minutes left -> rounds up to 1h.
    const result = score(
      { [-2]: { precipitationMm: 1 } },
      { surface: 'concrete' },
      CURRENT_HOUR + 58 * MINUTE_MS,
    );
    expect(result).toEqual({ score: 99, label: 'Go', reason: 'Drying after rain (about 1h left)' });
  });

  it('is fully dry exactly when the drying time ends', () => {
    // Rain ended at 11:00, concrete dries in 2h, now is 13:00.
    const result = score(
      { [-2]: { precipitationMm: 1 } },
      { surface: 'concrete' },
      CURRENT_HOUR + HOUR_MS,
    );
    expect(result).toEqual({ score: 100, label: 'Go', reason: 'Dry for 2h, light wind' });
  });

  it('gives the full wet penalty at the instant rain stops', () => {
    // Rain in hour -1 ended exactly at NOW = 12:00, so nothing has dried yet.
    const result = score({ [-1]: { precipitationMm: 1 } }, { surface: 'asphalt' }, CURRENT_HOUR);
    expect(result).toEqual({
      score: 40,
      label: 'Wait',
      reason: 'Drying after rain (about 3h left)',
    });
  });
});

describe('scoreSpot edge cases: purity', () => {
  it('returns the same result for the same input', () => {
    const input = {
      hours: weather({
        [-2]: { precipitationMm: 3 },
        0: { windKmh: 40 },
        1: { precipitationMm: 1 },
      }),
      now: NOW,
      tags: { surface: 'wood' },
    };
    expect(scoreSpot(input)).toEqual(scoreSpot(input));
  });

  it('does not mutate its inputs', () => {
    const hours = weather({ [-3]: { precipitationMm: 6 }, 0: { humidityPct: 90 } });
    const tags: SpotTags = { surface: 'concrete', covered: 'no' };
    const before = structuredClone({ hours, tags });

    // Freezing makes any write throw (ES modules run in strict mode).
    hours.forEach((hour) => Object.freeze(hour));
    Object.freeze(hours);
    Object.freeze(tags);

    expect(() => scoreSpot({ hours, now: NOW, tags })).not.toThrow();
    expect({ hours, tags }).toEqual(before);
  });
});

describe('scoreSpot edge cases: thresholds', () => {
  // Concrete, rain in hour -3: 2.5h since rain. Normally dry (2h); 3h if humid -> 10 points.
  const concreteAfterRain = (current: Partial<WeatherHour>, rainMm = 1) =>
    score({ [-3]: { precipitationMm: rainMm }, 0: current }, { surface: 'concrete' });

  it('does not treat humidity of exactly 85% as humid', () => {
    expect(concreteAfterRain({ humidityPct: 85 })?.score).toBe(100);
  });

  it('treats humidity just above 85% as humid', () => {
    expect(concreteAfterRain({ humidityPct: 85.1 })?.score).toBe(90);
  });

  it('treats missing humidity as not humid', () => {
    expect(concreteAfterRain({ humidityPct: null })?.score).toBe(100);
  });

  it('treats exactly 5 mm of recent rain as heavy', () => {
    // Concrete 2h x 2 = 4h; 2.5h since -> 0.375 wet -> 23 points.
    expect(concreteAfterRain({}, 5)?.score).toBe(77);
  });

  it('does not treat 4.9 mm of recent rain as heavy', () => {
    expect(concreteAfterRain({}, 4.9)?.score).toBe(100);
  });

  it('adds up many small wet hours into heavy rain', () => {
    // Ten hours of 0.5 mm (-12 to -3) = 5 mm in total.
    const result = score(rainBetween(-12, -3, 0.5), { surface: 'concrete' });
    expect(result?.score).toBe(77);
  });

  it('stacks humid and heavy-rain slowdowns', () => {
    // Concrete 2h x 1.5 x 2 = 6h; 2.5h since -> 7/12 wet -> 35 points.
    expect(concreteAfterRain({ humidityPct: 90 }, 6)?.score).toBe(65);
  });

  it('counts exactly WET_RAIN_MM as wet and just below it as dry', () => {
    // WET_RAIN_MM was lowered to RAIN_NOW_MM (0.1) to remove the drizzle cliff.
    expect(score({ [-1]: { precipitationMm: 0.1 } })?.score).toBe(50);
    expect(score({ [-1]: { precipitationMm: 0.09 } })?.score).toBe(100);
  });

  it('counts exactly RAIN_SOON_MM as rain soon and just below it as dry', () => {
    // RAIN_SOON_MM was lowered to RAIN_NOW_MM (0.1) after live London drizzle scored "Wait".
    expect(score({ 1: { precipitationMm: 0.1 } })?.score).toBe(60);
    expect(score({ 1: { precipitationMm: 0.09 } })?.score).toBe(100);
  });

  it('includes an hour that starts exactly 24h before now in the rain window', () => {
    // now = 12:00, so hour -24 starts exactly at the window start; it ended 23h ago.
    const result = score({ [-24]: { precipitationMm: 2 } }, {}, CURRENT_HOUR);
    expect(result?.reason).toBe('Dry for 23h, light wind');
  });

  it('excludes an hour that starts just over 24h before now', () => {
    // now = 12:30, hour -24 started 24.5h ago (it ended 23.5h ago).
    expect(score({ [-24]: { precipitationMm: 2 } })?.reason).toBe('Dry for 24h+, light wind');
    // hour -23 started 23.5h ago and is inside the window.
    expect(score({ [-23]: { precipitationMm: 2 } })?.reason).toBe('Dry for 22h, light wind');
  });

  it('does not count the current hour towards heavy rain', () => {
    // 6 mm now is "Raining now" (70 points) and nothing else.
    expect(score({ 0: { precipitationMm: 6 } }, { surface: 'concrete' })?.score).toBe(30);
  });

  // Was a bug: drizzle between RAIN_NOW_MM (0.1) and WET_RAIN_MM (0.2) counts as "Raining now" while it
  // falls, but the moment the hour ends the spot is a perfect, bone-dry Go. A skater sees the
  // score jump from 30 to 100 at 13:00 with the ground still damp, and the reason claims
  // "Dry for 24h+". Fixed by: use the same threshold for "raining now" and "wet" (e.g. set
  // WET_RAIN_MM = RAIN_NOW_MM = 0.1), or sum rain over the last few hours before comparing.
  it('does not jump from Wait to a perfect Go the moment drizzle stops', () => {
    const drizzle = { 0: { precipitationMm: 0.15 } };
    expect(score(drizzle, {}, CURRENT_HOUR + 59 * MINUTE_MS)?.score).toBe(30);
    expect(score(drizzle, {}, CURRENT_HOUR + HOUR_MS)?.score).toBeLessThan(100);
  });

  // Same root cause: a whole day of drizzle (24 x 0.15 mm = 3.6 mm) that stopped 30 minutes ago
  // is reported as "Dry for 24h+".
  it('does not call a spot "Dry for 24h+" straight after a day of drizzle', () => {
    expect(score(rainBetween(-24, -1, 0.15))?.reason).not.toMatch(/^Dry for 24h\+/);
  });
});

describe('scoreSpot edge cases: shape of the hourly series', () => {
  it('returns null when the current hour is missing, even with hours either side', () => {
    expect(scoreSpot({ hours: weather({}, [0]), now: NOW, tags: {} })).toBeNull();
  });

  it('scores with only the current hour', () => {
    const hours = weather().filter((hour) => hour.time === CURRENT_HOUR);
    expect(scoreSpot({ hours, now: NOW, tags: {} })?.score).toBe(100);
  });

  it('still finds the last rain across a gap in the past', () => {
    // Hour -1 missing; rain in hour -2 ended 1.5h ago. Concrete: 0.25 wet -> 15 points.
    const hours = weather({ [-2]: { precipitationMm: 1 } }, [-1]);
    expect(scoreSpot({ hours, now: NOW, tags: { surface: 'concrete' } })?.score).toBe(85);
  });

  it('still finds the last rain across a gap before it', () => {
    const hours = weather({ [-3]: { precipitationMm: 1 } }, [-10, -9, -8, -7, -6, -5]);
    expect(scoreSpot({ hours, now: NOW, tags: { surface: 'wood' } })?.score).toBe(65); // 6h drying, 2.5h since -> 35 points
  });

  it('does not penalise rain soon when there is no future data', () => {
    const hours = weather().filter((hour) => hour.time <= CURRENT_HOUR);
    expect(scoreSpot({ hours, now: NOW, tags: {} })?.score).toBe(100);
  });

  // Was a bug: "rain soon" looks at the next 2 array entries, not the next 2 hours. With hours +1 and
  // +2 missing, rain 2.5h+ away (hour +3) is reported as "Rain expected within 2h".
  // Fixed by: select by time, e.g.
  //   hours.filter((h) => h.time > current.time && h.time < current.time + (RAIN_SOON_HOURS + 1) * HOUR_MS)
  it('does not treat rain 3h away as "soon" when the next hours are missing', () => {
    const hours = weather({ 3: { precipitationMm: 5 } }, [1, 2]);
    expect(scoreSpot({ hours, now: NOW, tags: {} })?.score).toBe(100);
  });

  // Was a bug: scoreSpot assumes hours are sorted ascending. Reversed, the hours "before" the current
  // index are future hours, so upcoming rain is treated as rain that already fell (a wet penalty
  // of more than WET_MAX_PENALTY, since hoursSinceRain goes negative) and "rain soon" is missed.
  // Fixed by: sort a copy by time at the top of scoreSpot (and drop duplicates, see below), or
  // validate the series at the server boundary and document the precondition on ScoreInput.
  it('gives the same result whatever order the hours arrive in', () => {
    const hours = weather({ 1: { precipitationMm: 1 } });
    const sorted = scoreSpot({ hours, now: NOW, tags: {} });
    const reversed = scoreSpot({ hours: [...hours].reverse(), now: NOW, tags: {} });
    expect(reversed).toEqual(sorted);
  });

  // Was a bug: duplicated hours (e.g. after merging two fetches) are summed twice for heavy rain:
  // 3 mm becomes 6 mm and doubles the drying time. Fixed by: de-duplicate by `time` before scoring.
  it('does not double-count rain from duplicated hours', () => {
    const hours = weather({ [-3]: { precipitationMm: 3 } }).flatMap((hour) => [hour, hour]);
    expect(scoreSpot({ hours, now: NOW, tags: { surface: 'concrete' } })?.score).toBe(100);
  });

  // Was a bug: with duplicated hours, the "next 2 hours" window is [current duplicate, +1], so rain in
  // hour +2 is missed. Same fix as above.
  it('still sees rain in 2h when hours are duplicated', () => {
    const hours = weather({ 2: { precipitationMm: 1 } }).flatMap((hour) => [hour, hour]);
    expect(scoreSpot({ hours, now: NOW, tags: {} })?.reason).toBe('Rain expected within 2h');
  });

  // Was questionable: with no past data at all the reason claims "Dry for 24h+", which we can't
  // know. Spec says we fetch the past 24h, but if that part is missing (cache trimmed, model
  // gap) a skater is told it's bone dry when it may have poured an hour ago. Fixed by: only say
  // "Dry for 24h+" when the series actually reaches back 24h; otherwise just "Dry now".
  it('does not claim "Dry for 24h+" when there is no past weather', () => {
    const hours = weather().filter((hour) => hour.time >= CURRENT_HOUR);
    expect(scoreSpot({ hours, now: NOW, tags: {} })?.reason).not.toMatch(/24h\+/);
  });
});

describe('scoreSpot edge cases: odd values', () => {
  it('treats negative rain as dry', () => {
    expect(score({ [-1]: { precipitationMm: -1 }, 0: { precipitationMm: -1 } })?.score).toBe(100);
  });

  it('treats negative wind as calm', () => {
    expect(score({ 0: { windKmh: -5 } })).toEqual({
      score: 100,
      label: 'Go',
      reason: 'Dry for 24h+, calm',
    });
  });

  it('ignores NaN temperature and rain rather than producing a NaN score', () => {
    const result = score({
      [-1]: { precipitationMm: NaN },
      0: { precipitationMm: NaN, temperatureC: NaN },
    });
    expect(result?.score).toBe(100);
  });

  it('handles very large values without leaving 0–100', () => {
    const result = score({ 0: { precipitationMm: 1e9, windKmh: 1e9, temperatureC: 1e9 } });
    expect(result).toMatchObject({ score: 0, label: 'No' });
  });

  // Minor: NaN wind is ignored for the penalty (good) but windWord(NaN) falls through to
  // "breezy". JSON can't carry NaN, so this only bites if a caller computes wind itself.
  // Fixed by: treat non-finite numbers like null, e.g. `if (windKmh === null || !Number.isFinite(windKmh))`.
  it('describes NaN wind like missing wind', () => {
    expect(score({ 0: { windKmh: NaN } })?.reason).toBe('Dry for 24h+');
  });
});

describe('scoreSpot edge cases: surface tags', () => {
  // Rain in hour -1 ended 0.5h ago; unknown surfaces use 3h -> 50.
  const justAfterRain = (surface: string | undefined) =>
    score({ [-1]: { precipitationMm: 1 } }, { surface });

  it.each(['', 'Concrete', 'metal', 'paved', 'concrete:lanes'])(
    'treats surface "%s" as unknown (middle drying time)',
    (surface) => {
      expect(justAfterRain(surface)?.score).toBe(50);
    },
  );

  it('dries paving stones like concrete', () => {
    expect(justAfterRain('paving_stones')?.score).toBe(55);
  });

  // Was a bug: DRYING_HOURS is a plain object, so `DRYING_HOURS[surface]` finds inherited properties.
  // surface=constructor/toString/... returns a function, `drying` becomes NaN, the NaN penalty
  // is silently dropped, and a soaking-wet spot scores 100 with the reason "Dry for 0h".
  // OSM surface values are free text, so this is reachable from real data.
  // Fixed by: `const known = surface !== undefined && Object.hasOwn(DRYING_HOURS, surface);`
  // (or make DRYING_HOURS a Map / `Object.create(null)`).
  it.each(['constructor', 'toString', 'hasOwnProperty', '__proto__'])(
    'treats surface "%s" as unknown rather than dry',
    (surface) => {
      expect(justAfterRain(surface)?.score).toBe(50);
    },
  );
});

describe('scoreSpot edge cases: indoor and covered tags', () => {
  const rainy = {
    [-1]: { precipitationMm: 3 },
    0: { precipitationMm: 3 },
    1: { precipitationMm: 3 },
  };

  it.each(['yes', 'roof', 'arcade'])('treats covered=%s as covered', (covered) => {
    expect(score(rainy, { covered })).toEqual({
      score: 100,
      label: 'Go',
      reason: 'Covered, light wind',
    });
  });

  it('treats covered=no as outdoor', () => {
    expect(score(rainy, { covered: 'no' })?.reason).toBe('Raining now');
  });

  it('ignores the wet surface under cover after rain', () => {
    expect(
      score({ [-1]: { precipitationMm: 10 } }, { covered: 'yes', surface: 'wood' })?.score,
    ).toBe(100);
  });

  it('says just "Covered" when wind is missing', () => {
    expect(score({ 0: { windKmh: null } }, { covered: 'yes' })?.reason).toBe('Covered');
  });

  it('still applies cold under cover', () => {
    expect(score({ 0: { temperatureC: 0 } }, { covered: 'yes' })).toMatchObject({
      score: 60,
      reason: 'Freezing risk (0°C)',
    });
  });

  it('lets indoor win over covered=no and any weather', () => {
    expect(score(rainy, { indoor: 'room', covered: 'no' })?.score).toBe(100);
  });

  it('scores covered spots as null when weather is missing (unlike indoor)', () => {
    expect(scoreSpot({ hours: [], now: NOW, tags: { covered: 'yes' } })).toBeNull();
  });

  // Was a bug: isYes('') is true, so an empty tag value (e.g. from a normaliser that maps missing
  // values to '') makes the spot covered or indoor. Fix in isYes:
  //   const v = value?.trim().toLowerCase(); return !!v && v !== 'no' && v !== 'false';
  // which also handles "No" and the (invalid but seen in OSM) "false".
  it('treats covered="" as not covered', () => {
    expect(score(rainy, { covered: '' })?.reason).toBe('Raining now');
  });

  it('treats indoor="" as not indoor', () => {
    expect(score(rainy, { indoor: '' })?.reason).toBe('Raining now');
  });

  it('treats covered="No" (capitalised) as not covered', () => {
    expect(score(rainy, { covered: 'No' })?.reason).toBe('Raining now');
  });
});
