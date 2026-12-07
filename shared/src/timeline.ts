import { RAIN_SOON_HOURS, scoreSpot, type ScoreInput, type ScoreResult } from './score.js';
import type { WeatherHour } from './weather.js';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
export const HOURS_PER_DAY = 24;

/** The score for one hour of the forecast. `result` is null when that hour has no data. */
export interface TimelineHour {
  time: number;
  result: ScoreResult | null;
}

/** A run of consecutive hours, from `start` up to (not including) `end`, unix ms. */
export interface TimeWindow {
  start: number;
  end: number;
  hours: number;
}

export interface TimelineDay {
  /** UTC instant of the day's local midnight. */
  start: number;
  /** Indexed by local hour 0–23; null for hours outside the timeline (e.g. already past). */
  hours: Array<TimelineHour | null>;
  /** Every run of Go hours within this day, of any length. */
  goWindows: TimeWindow[];
}

/**
 * Scores the current hour and every forecast hour after it. Each future hour is scored as if
 * it were "now", so forecast rain counts as recent rain for the hours that follow it.
 */
export function scoreTimeline({ hours, now, tags }: ScoreInput): TimelineHour[] {
  const times = [...new Set(hours.map((hour) => hour.time))]
    .filter((time) => Number.isFinite(time) && time + HOUR_MS > now)
    .sort((a, b) => a - b);
  const rainKnown = rainKnownAt(hours);

  return times.map((time) => ({
    time,
    // Near the end of the forecast the rain for this hour or the next ones is unknown, and
    // scoreSpot would read that as dry. Better to show "no data" than an optimistic Go.
    result: hasRainOutlook(time, rainKnown)
      ? // The current hour uses the real time, so it matches the score shown in the list.
        scoreSpot({ hours, now: Math.max(now, time), tags })
      : null,
  }));
}

function rainKnownAt(hours: WeatherHour[]): Set<number> {
  return new Set(
    hours
      .filter((hour) => hour.precipitationMm !== null && Number.isFinite(hour.precipitationMm))
      .map((hour) => hour.time),
  );
}

/** This hour's rain and the next RAIN_SOON_HOURS hours' rain are all in the data. */
function hasRainOutlook(time: number, rainKnown: Set<number>): boolean {
  for (let i = 0; i <= RAIN_SOON_HOURS; i++) {
    if (!rainKnown.has(time + i * HOUR_MS)) return false;
  }
  return true;
}

/** The first run of at least `minHours` consecutive Go hours, or null if there's none. */
export function nextGoWindow(timeline: TimelineHour[], minHours = 2): TimeWindow | null {
  return goRuns(timeline).find((run) => run.hours >= minHours) ?? null;
}

/** Splits the timeline into the spot's local calendar days, given its offset from UTC. */
export function groupByDay(timeline: TimelineHour[], utcOffsetSeconds: number): TimelineDay[] {
  const offsetMs = utcOffsetSeconds * 1000;
  const days = new Map<number, TimelineDay>();

  for (const hour of timeline) {
    const local = hour.time + offsetMs;
    const start = Math.floor(local / DAY_MS) * DAY_MS - offsetMs;
    let day = days.get(start);
    if (!day) {
      day = { start, hours: Array<TimelineHour | null>(HOURS_PER_DAY).fill(null), goWindows: [] };
      days.set(start, day);
    }
    day.hours[Math.floor((hour.time - start) / HOUR_MS)] = hour;
  }

  return [...days.values()].map((day) => ({
    ...day,
    goWindows: goRuns(day.hours.filter((hour): hour is TimelineHour => hour !== null)),
  }));
}

/** Runs of consecutive Go hours; a gap in the data or any other label ends a run. */
function goRuns(timeline: TimelineHour[]): TimeWindow[] {
  const runs: TimeWindow[] = [];
  let run: TimeWindow | null = null;

  for (const hour of timeline) {
    if (hour.result?.label !== 'Go') {
      run = null;
      continue;
    }
    if (run && run.end === hour.time) {
      run.end += HOUR_MS;
      run.hours += 1;
    } else {
      run = { start: hour.time, end: hour.time + HOUR_MS, hours: 1 };
      runs.push(run);
    }
  }
  return runs;
}
