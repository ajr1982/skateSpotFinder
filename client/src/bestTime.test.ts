import { describe, expect, it } from 'vitest';
import type { TimelineDay } from '@skate/shared';
import { dayLabel, daySummary, formatHour, windowHeadline } from './bestTime';

const HOUR_MS = 60 * 60 * 1000;
// Monday 1 June 2026, 12:30 UTC.
const NOW = Date.parse('2026-06-01T12:30:00Z');
const at = (iso: string) => Date.parse(iso);
// A forecast end well after every window in these tests.
const LATER = Date.parse('2026-06-08T00:00:00Z');

describe('formatHour', () => {
  it("shows the time in the spot's local time", () => {
    expect(formatHour(at('2026-06-01T12:00:00Z'), 0)).toBe('12:00');
    expect(formatHour(at('2026-06-01T12:00:00Z'), 3600)).toBe('13:00');
    expect(formatHour(at('2026-06-01T12:00:00Z'), -5 * 3600)).toBe('07:00');
  });
});

describe('dayLabel', () => {
  it('says Today and Tomorrow, then the weekday and date', () => {
    expect(dayLabel(at('2026-06-01T23:00:00Z'), NOW, 0)).toBe('Today');
    expect(dayLabel(at('2026-06-02T00:00:00Z'), NOW, 0)).toBe('Tomorrow');
    expect(dayLabel(at('2026-06-03T09:00:00Z'), NOW, 0)).toBe('Wed 3');
  });

  it('uses the local day, not the UTC day', () => {
    // 23:00 UTC is already Tuesday at UTC+2.
    expect(dayLabel(at('2026-06-01T23:00:00Z'), NOW, 2 * 3600)).toBe('Tomorrow');
  });
});

describe('windowHeadline', () => {
  const window = (startIso: string, hours: number) => ({
    start: at(startIso),
    end: at(startIso) + hours * HOUR_MS,
    hours,
  });

  it('says when there is no window', () => {
    expect(windowHeadline(null, NOW, 0, LATER)).toBe('No 2-hour Go window in the next 7 days.');
  });

  it('says good now when the window has started', () => {
    expect(windowHeadline(window('2026-06-01T12:00:00Z', 5), NOW, 0, LATER)).toBe(
      'Good to skate now, until 17:00.',
    );
  });

  it('gives the start day and time of a later window', () => {
    expect(windowHeadline(window('2026-06-02T14:00:00Z', 3), NOW, 0, LATER)).toBe(
      'Next good window: Tomorrow 14:00 to 17:00.',
    );
  });

  it('says midnight for a window ending at the end of the day', () => {
    expect(windowHeadline(window('2026-06-01T20:00:00Z', 4), NOW, 0, LATER)).toBe(
      'Next good window: Today 20:00 to midnight.',
    );
  });

  it('names the end day of a window that runs past midnight', () => {
    expect(windowHeadline(window('2026-06-01T22:00:00Z', 4), NOW, 0, LATER)).toBe(
      'Next good window: Today 22:00 to tomorrow 02:00.',
    );
    expect(windowHeadline(window('2026-06-01T20:00:00Z', 28), NOW, 0, LATER)).toBe(
      'Next good window: Today 20:00 to tomorrow midnight.',
    );
  });

  it("doesn't invent an end for a window that runs to the end of the forecast", () => {
    const end = at('2026-06-01T12:00:00Z') + 10 * HOUR_MS;
    expect(windowHeadline(window('2026-06-01T12:00:00Z', 10), NOW, 0, end)).toBe(
      'Good to skate now, for the rest of the forecast.',
    );
    expect(windowHeadline(window('2026-06-01T18:00:00Z', 4), NOW, 0, end)).toBe(
      'Next good window: Today 18:00 onwards, to the end of the forecast.',
    );
  });
});

describe('daySummary', () => {
  const dayStart = at('2026-06-01T00:00:00Z');
  const day = (goWindows: TimelineDay['goWindows'], withData = true): TimelineDay => ({
    start: dayStart,
    hours: Array.from({ length: 24 }, (_, i) =>
      withData
        ? { time: dayStart + i * HOUR_MS, result: { score: 0, label: 'No', reason: '' } }
        : null,
    ),
    goWindows,
  });

  it('lists the Go ranges, with 24:00 for one ending at midnight', () => {
    expect(
      daySummary(
        day([
          { start: dayStart + 10 * HOUR_MS, end: dayStart + 16 * HOUR_MS, hours: 6 },
          { start: dayStart + 22 * HOUR_MS, end: dayStart + 24 * HOUR_MS, hours: 2 },
        ]),
        0,
      ),
    ).toBe('Go 10:00 to 16:00, 22:00 to 24:00');
  });

  it('adds the Maybe ranges, so a mostly-Maybe day is told apart from an all-No one', () => {
    const withMaybe = day([
      { start: dayStart + 12 * HOUR_MS, end: dayStart + 13 * HOUR_MS, hours: 1 },
    ]);
    for (const hour of [9, 10, 11, 20]) {
      withMaybe.hours[hour] = {
        time: dayStart + hour * HOUR_MS,
        result: { score: 50, label: 'Maybe', reason: '' },
      };
    }
    expect(daySummary(withMaybe, 0)).toBe(
      'Go 12:00 to 13:00; Maybe 09:00 to 12:00, 20:00 to 21:00',
    );

    const onlyMaybe = day([]);
    onlyMaybe.hours[15] = {
      time: dayStart + 15 * HOUR_MS,
      result: { score: 50, label: 'Maybe', reason: '' },
    };
    expect(daySummary(onlyMaybe, 0)).toBe('No Go hours; Maybe 15:00 to 16:00');
  });

  it('says when a day has no Go hours, or no forecast at all', () => {
    expect(daySummary(day([]), 0)).toBe('No Go hours');
    expect(daySummary(day([], false), 0)).toBe('No forecast');
  });
});
