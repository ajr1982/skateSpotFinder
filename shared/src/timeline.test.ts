import { describe, expect, it } from 'vitest';
import { scoreSpot, type ScoreLabel } from './score.js';
import { groupByDay, nextGoWindow, scoreTimeline, type TimelineHour } from './timeline.js';
import type { WeatherHour } from './weather.js';

const HOUR_MS = 60 * 60 * 1000;
const CURRENT_HOUR = Date.parse('2026-06-01T12:00:00Z');
const NOW = CURRENT_HOUR + 30 * 60 * 1000;

/** Dry, mild weather from 24h before to 48h after the current hour, with overrides by offset. */
function weather(overrides: Record<number, Partial<WeatherHour>> = {}): WeatherHour[] {
  const hours: WeatherHour[] = [];
  for (let offset = -24; offset <= 48; offset++) {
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

/** A timeline from labels, one per hour from the current hour; null means no data. */
function timeline(labels: Array<ScoreLabel | null>, start = CURRENT_HOUR): TimelineHour[] {
  return labels.map((label, i) => ({
    time: start + i * HOUR_MS,
    result: label && { score: 0, label, reason: '' },
  }));
}

describe('scoreTimeline', () => {
  it('starts at the current hour and runs to the end of the forecast', () => {
    const result = scoreTimeline({ hours: weather(), now: NOW, tags: {} });

    expect(result[0]?.time).toBe(CURRENT_HOUR);
    expect(result).toHaveLength(49);
    expect(result.slice(0, 47).every((hour) => hour.result?.label === 'Go')).toBe(true);
  });

  it('leaves hours unscored when their rain or the next 2 hours of rain is unknown', () => {
    // The data ends at +48h, and its last hour's rain is null (as the server sends it).
    const result = scoreTimeline({
      hours: weather({ 48: { precipitationMm: null }, 10: { precipitationMm: null } }),
      now: NOW,
      tags: {},
    });

    expect(result.map((hour, i) => [i, hour.result]).filter(([, r]) => r === null)).toEqual([
      [8, null],
      [9, null],
      [10, null],
      [46, null],
      [47, null],
      [48, null],
    ]);
  });

  it('scores each hour as "now", so forecast rain makes the following hours wet', () => {
    const result = scoreTimeline({
      hours: weather({ 3: { precipitationMm: 2 } }),
      now: NOW,
      tags: { surface: 'wood' },
    });

    expect(result[3]?.result?.reason).toBe('Raining now');
    expect(result[4]?.result?.reason).toMatch(/^Drying after rain/);
    expect(result[1]?.result?.reason).toBe('Rain expected within 2h');
  });

  it('uses the real time for the current hour, matching the list score', () => {
    // Rain in the previous hour ended 30 minutes before NOW: still drying, not fully wet.
    const hours = weather({ [-1]: { precipitationMm: 1 } });
    const input = { hours, now: NOW, tags: { surface: 'concrete' } };
    const [current] = scoreTimeline(input);

    expect(current?.result).toEqual(scoreSpot(input));
    expect(current?.result?.score).toBe(55); // 30 of 120 drying minutes gone: 60 * 0.75 = 45 off
  });

  it('ignores duplicated hours', () => {
    const hours = weather().flatMap((hour) => [hour, hour]);

    expect(scoreTimeline({ hours, now: NOW, tags: {} })).toHaveLength(49);
  });
});

describe('nextGoWindow', () => {
  it('counts a window that has already started', () => {
    expect(nextGoWindow(timeline(['Go', 'Go', 'No']))).toEqual({
      start: CURRENT_HOUR,
      end: CURRENT_HOUR + 2 * HOUR_MS,
      hours: 2,
    });
  });

  it('skips Go hours too short to count and returns the whole later run', () => {
    expect(nextGoWindow(timeline(['Go', 'Maybe', 'Go', 'Go', 'Go', 'Wait']))).toEqual({
      start: CURRENT_HOUR + 2 * HOUR_MS,
      end: CURRENT_HOUR + 5 * HOUR_MS,
      hours: 3,
    });
  });

  it('does not join Go hours across a gap in the data', () => {
    const gappy = [...timeline(['Go']), ...timeline(['Go'], CURRENT_HOUR + 2 * HOUR_MS)];

    expect(nextGoWindow(gappy)).toBeNull();
  });

  it('treats hours without data as breaking a run', () => {
    expect(nextGoWindow(timeline(['Go', null, 'Go']))).toBeNull();
  });

  it('honours a custom minimum length', () => {
    expect(nextGoWindow(timeline(['Go', 'No']), 1)?.hours).toBe(1);
    expect(nextGoWindow(timeline(['Go', 'Go']), 3)).toBeNull();
  });
});

describe('groupByDay', () => {
  it('puts each hour under its local hour of the local day', () => {
    // 12:00 UTC on 1 June is 13:00 in a UTC+1 zone; 11 hours later is midnight there.
    const days = groupByDay(timeline(Array<ScoreLabel>(13).fill('Go')), 3600);

    expect(days).toHaveLength(2);
    expect(days[0]?.start).toBe(Date.parse('2026-05-31T23:00:00Z'));
    expect(days[0]?.hours.findIndex((hour) => hour !== null)).toBe(13);
    expect(days[1]?.hours[0]?.time).toBe(Date.parse('2026-06-01T23:00:00Z'));
    expect(days[1]?.hours[1]?.time).toBe(Date.parse('2026-06-02T00:00:00Z'));
  });

  it('handles half-hour zones', () => {
    // India is UTC+5:30, so its hours start at :30 UTC: 06:30 UTC is 12:00 local.
    const start = Date.parse('2026-06-01T06:30:00Z');
    const [day] = groupByDay(timeline(['Go', 'Go'], start), 5.5 * 3600);

    expect(day?.start).toBe(Date.parse('2026-05-31T18:30:00Z'));
    expect(day?.hours[12]?.time).toBe(start);
    expect(day?.goWindows).toEqual([{ start, end: start + 2 * HOUR_MS, hours: 2 }]);
  });

  it('handles zones behind UTC', () => {
    // 12:00 UTC is 07:00 in UTC-5, so the day started at 05:00 UTC.
    const [day] = groupByDay(timeline(['Go']), -5 * 3600);

    expect(day?.start).toBe(Date.parse('2026-06-01T05:00:00Z'));
    expect(day?.hours[7]?.time).toBe(CURRENT_HOUR);
  });

  it('lists Go runs per day, split at midnight', () => {
    // Local midnight in UTC is 12 hours after CURRENT_HOUR.
    const labels: ScoreLabel[] = [...Array<ScoreLabel>(10).fill('No'), 'Go', 'Go', 'Go', 'Maybe'];
    const days = groupByDay(timeline(labels), 0);

    expect(days[0]?.goWindows).toEqual([
      { start: CURRENT_HOUR + 10 * HOUR_MS, end: CURRENT_HOUR + 12 * HOUR_MS, hours: 2 },
    ]);
    expect(days[1]?.goWindows).toEqual([
      { start: CURRENT_HOUR + 12 * HOUR_MS, end: CURRENT_HOUR + 13 * HOUR_MS, hours: 1 },
    ]);
  });
});
