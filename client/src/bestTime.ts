import type { TimelineDay, TimeWindow } from '@skate/shared';

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

// Times are shown in the spot's local time: shift by its UTC offset, then format as UTC.
// A fixed en-GB locale keeps the 24-hour clock and labels consistent (the UI is English-only).
const hourFormat = new Intl.DateTimeFormat('en-GB', {
  hour: '2-digit',
  minute: '2-digit',
  timeZone: 'UTC',
});
const dayFormat = new Intl.DateTimeFormat('en-GB', {
  weekday: 'short',
  day: 'numeric',
  timeZone: 'UTC',
});

export function formatHour(time: number, utcOffsetSeconds: number): string {
  return hourFormat.format(time + utcOffsetSeconds * 1000);
}

/** "Today", "Tomorrow", then e.g. "Wed 9", for the local day containing `time`. */
export function dayLabel(time: number, now: number, utcOffsetSeconds: number): string {
  const daysAhead = localDay(time, utcOffsetSeconds) - localDay(now, utcOffsetSeconds);
  if (daysAhead === 0) return 'Today';
  if (daysAhead === 1) return 'Tomorrow';
  return dayFormat.format(time + utcOffsetSeconds * 1000);
}

/** The same, for use mid-sentence ("until tomorrow 03:00"). */
function dayInSentence(time: number, now: number, utcOffsetSeconds: number): string {
  const label = dayLabel(time, now, utcOffsetSeconds);
  return label === 'Today' || label === 'Tomorrow' ? label.toLowerCase() : label;
}

/**
 * The sentence at the top of the strip. `forecastEnd` is where the scored forecast stops: a
 * window reaching it has no known end, so we don't invent one.
 */
export function windowHeadline(
  goWindow: TimeWindow | null,
  now: number,
  utcOffsetSeconds: number,
  forecastEnd: number,
): string {
  if (!goWindow) return 'No 2-hour Go window in the next 7 days.';
  const openEnded = goWindow.end >= forecastEnd;
  if (goWindow.start <= now) {
    return openEnded
      ? 'Good to skate now, for the rest of the forecast.'
      : `Good to skate now, until ${endLabel(goWindow, now, utcOffsetSeconds)}.`;
  }
  const start = `${dayLabel(goWindow.start, now, utcOffsetSeconds)} ${formatHour(goWindow.start, utcOffsetSeconds)}`;
  return openEnded
    ? `Next good window: ${start} onwards, to the end of the forecast.`
    : `Next good window: ${start} to ${endLabel(goWindow, now, utcOffsetSeconds)}.`;
}

/**
 * The visible text beside each day's row, e.g. "Go 10:00 to 16:00, 18:00 to 20:00". "to", not
 * an en dash, because screen readers often skip dashes at default punctuation settings.
 */
export function daySummary(day: TimelineDay, utcOffsetSeconds: number): string {
  if (day.hours.every((hour) => hour === null || hour.result === null)) return 'No forecast';
  const range = (window: Pick<TimeWindow, 'start' | 'end'>) =>
    `${formatHour(window.start, utcOffsetSeconds)} to ${dayRangeEnd(window.end, day.start, utcOffsetSeconds)}`;
  const go =
    day.goWindows.length === 0 ? 'No Go hours' : `Go ${day.goWindows.map(range).join(', ')}`;
  // The strip shows every hour's label; the text gives at least Go and Maybe, so a mostly-Maybe
  // day isn't read out the same as an all-No one.
  const maybe = maybeWindows(day);
  return maybe.length === 0 ? go : `${go}; Maybe ${maybe.map(range).join(', ')}`;
}

/** Runs of consecutive Maybe hours in a day (end exclusive, like goWindows). */
function maybeWindows(day: TimelineDay): Array<{ start: number; end: number }> {
  const windows: Array<{ start: number; end: number }> = [];
  for (const hour of day.hours) {
    if (hour?.result?.label !== 'Maybe') continue;
    const last = windows.at(-1);
    if (last && last.end === hour.time) last.end = hour.time + HOUR_MS;
    else windows.push({ start: hour.time, end: hour.time + HOUR_MS });
  }
  return windows;
}

/** The end of a window: just the time when it ends the same day, else with the day too. */
function endLabel(goWindow: TimeWindow, now: number, utcOffsetSeconds: number): string {
  // `end` is exclusive: a window ending at local midnight belongs to the day before.
  const lastHour = goWindow.end - 1;
  const sameDay =
    localDay(lastHour, utcOffsetSeconds) === localDay(goWindow.start, utcOffsetSeconds);
  if (isLocalMidnight(goWindow.end, utcOffsetSeconds)) {
    return sameDay ? 'midnight' : `${dayInSentence(lastHour, now, utcOffsetSeconds)} midnight`;
  }
  const time = formatHour(goWindow.end, utcOffsetSeconds);
  return sameDay ? time : `${dayInSentence(goWindow.end, now, utcOffsetSeconds)} ${time}`;
}

/** A window ending at the next local midnight reads "24:00", not "00:00". */
function dayRangeEnd(end: number, dayStart: number, utcOffsetSeconds: number): string {
  return end === dayStart + DAY_MS ? '24:00' : formatHour(end, utcOffsetSeconds);
}

function isLocalMidnight(time: number, utcOffsetSeconds: number): boolean {
  return (time + utcOffsetSeconds * 1000) % DAY_MS === 0;
}

function localDay(time: number, utcOffsetSeconds: number): number {
  return Math.floor((time + utcOffsetSeconds * 1000) / DAY_MS);
}
