import type { SpotTags } from './index.js';
import type { WeatherHour } from './weather.js';

// Pure by design: no I/O and no clock. `now` is passed in, so the same inputs always give the
// same score, the client and server can both run it, and tests can pin any moment in time.

export type ScoreLabel = 'Go' | 'Maybe' | 'Wait' | 'No';

export interface ScoreResult {
  /** 0 (don't bother) to 100 (perfect). */
  score: number;
  label: ScoreLabel;
  /** Short human reason, e.g. "Dry for 5h, light wind". */
  reason: string;
}

export interface ScoreInput {
  hours: WeatherHour[];
  /** The moment to score for, unix ms. */
  now: number;
  tags: SpotTags;
}

const HOUR_MS = 60 * 60 * 1000;

// --- Tunable rules. Each is a named constant so tuning is a one-line change (plus a test). ---

/** Rain in the current hour at or above this (mm) counts as "raining now". */
export const RAIN_NOW_MM = 0.1;
export const RAIN_NOW_PENALTY = 70;

/**
 * Rain at or above this (mm) in any of the next RAIN_SOON_HOURS hours. Same as RAIN_NOW_MM:
 * with a higher value, all-day drizzle scored "Wait" (as if it would clear) instead of "No".
 */
export const RAIN_SOON_MM = RAIN_NOW_MM;
export const RAIN_SOON_HOURS = 2;
export const RAIN_SOON_PENALTY = 40;

/**
 * An hour with at least this much rain (mm) leaves the surface wet. Same as RAIN_NOW_MM, so
 * drizzle that counts as "raining" while it falls also counts as wet once it stops.
 */
export const WET_RAIN_MM = RAIN_NOW_MM;
/** How far back to look for rain. */
export const RECENT_RAIN_HOURS = 24;
/** Penalty just after rain stops; it fades linearly to 0 over the drying time. */
export const WET_MAX_PENALTY = 60;

/** Hours a surface takes to dry after rain. Concrete dries fastest, wood slowest (per SPEC). */
export const DRYING_HOURS: Readonly<Record<string, number>> = {
  concrete: 2,
  'concrete:plates': 2,
  paving_stones: 2,
  asphalt: 3,
  wood: 6,
};
/** Unknown or other surfaces use the middle value (asphalt). */
export const DEFAULT_DRYING_HOURS = 3;
/** Humid air slows drying. */
export const HUMID_PCT = 85;
export const HUMID_DRYING_FACTOR = 1.5;
/** A lot of rain soaks in and takes longer to dry. */
export const HEAVY_RAIN_MM = 5;
export const HEAVY_RAIN_DRYING_FACTOR = 2;

/** Wind thresholds (km/h, strictly above) and penalties. */
export const WIND_RULES = [
  { above: 50, penalty: 50, reason: 'Very windy' },
  { above: 35, penalty: 30, reason: 'Windy' },
  { above: 25, penalty: 10, reason: 'Breezy' },
] as const;

/** Temperature thresholds (°C) and penalties. */
export const COLD_RULES = [
  { below: 2, penalty: 40, reason: 'Freezing risk' },
  { below: 5, penalty: 10, reason: 'Cold' },
] as const;
export const HEAT_RULES = [
  { above: 32, penalty: 30, reason: 'Very hot' },
  { above: 28, penalty: 10, reason: 'Hot' },
] as const;

/** Lowest score for each label. */
export const LABEL_THRESHOLDS: ReadonlyArray<{ min: number; label: ScoreLabel }> = [
  { min: 75, label: 'Go' },
  { min: 50, label: 'Maybe' },
  { min: 25, label: 'Wait' },
  { min: 0, label: 'No' },
];

// --- Scoring ---

interface Penalty {
  points: number;
  reason: string;
}

/**
 * Scores a spot for skating at `now`. Returns null when the weather doesn't cover `now`
 * (indoor spots are scored anyway, since weather doesn't affect them).
 */
export function scoreSpot({ hours: input, now, tags }: ScoreInput): ScoreResult | null {
  if (isYes(tags.indoor)) {
    return { score: 100, label: 'Go', reason: "Indoor: weather doesn't matter" };
  }

  const hours = cleanSeries(input);
  const index = hours.findIndex((hour) => hour.time <= now && now < hour.time + HOUR_MS);
  const current = hours[index];
  if (!current) return null;

  const covered = isYes(tags.covered);
  const penalties: Penalty[] = [];
  const add = (penalty: Penalty | null) => {
    if (penalty && penalty.points > 0) penalties.push(penalty);
  };

  const rainingNow = (current.precipitationMm ?? 0) >= RAIN_NOW_MM;
  const lastRain = findLastRain(hours, index, now);
  if (!covered) {
    if (rainingNow) add({ points: RAIN_NOW_PENALTY, reason: 'Raining now' });
    add(rainSoonPenalty(hours, current));
    // Rain now already covers a wet surface; don't count it twice.
    if (!rainingNow) add(wetPenalty(hours, now, current, tags.surface, lastRain));
  }
  add(windPenalty(current.windKmh));
  add(temperaturePenalty(current.temperatureC));

  const total = penalties.reduce((sum, penalty) => sum + penalty.points, 0);
  const score = Math.max(0, Math.min(100, 100 - total));
  // Explain the biggest problem; ties go to the rule checked first (rain before wind etc.).
  const worst = penalties.reduce<Penalty | null>(
    (top, penalty) => (top === null || penalty.points > top.points ? penalty : top),
    null,
  );

  return {
    score,
    label: labelFor(score),
    reason: worst ? worst.reason : dryReason(hours, now, lastRain, current.windKmh, covered),
  };
}

export function labelFor(score: number): ScoreLabel {
  return LABEL_THRESHOLDS.find((threshold) => score >= threshold.min)?.label ?? 'No';
}

/**
 * Sorted by time, one entry per hour, non-finite values as null and negative rain as 0.
 * Returns a copy: the caller's array is never changed.
 */
function cleanSeries(hours: WeatherHour[]): WeatherHour[] {
  const byTime = new Map<number, WeatherHour>();
  for (const hour of hours) {
    const rain = finiteOrNull(hour.precipitationMm);
    byTime.set(hour.time, {
      time: hour.time,
      temperatureC: finiteOrNull(hour.temperatureC),
      precipitationMm: rain === null ? null : Math.max(0, rain),
      windKmh: finiteOrNull(hour.windKmh),
      humidityPct: finiteOrNull(hour.humidityPct),
    });
  }
  return [...byTime.values()].sort((a, b) => a.time - b.time);
}

function finiteOrNull(value: number | null): number | null {
  return value !== null && Number.isFinite(value) ? value : null;
}

function rainSoonPenalty(hours: WeatherHour[], current: WeatherHour): Penalty | null {
  // By time, not by array position, so gaps in the series can't stretch the window.
  const windowEnd = current.time + RAIN_SOON_HOURS * HOUR_MS;
  const upcoming = hours.filter((hour) => hour.time > current.time && hour.time <= windowEnd);
  const rainSoon = upcoming.some((hour) => (hour.precipitationMm ?? 0) >= RAIN_SOON_MM);
  return rainSoon ? { points: RAIN_SOON_PENALTY, reason: 'Rain expected within 2h' } : null;
}

/** The most recent past hour (within RECENT_RAIN_HOURS) wet enough to matter. */
function findLastRain(hours: WeatherHour[], index: number, now: number): WeatherHour | undefined {
  const windowStart = now - RECENT_RAIN_HOURS * HOUR_MS;
  for (let i = index - 1; i >= 0; i--) {
    const hour = hours[i];
    if (!hour || hour.time < windowStart) break;
    if ((hour.precipitationMm ?? 0) >= WET_RAIN_MM) return hour;
  }
  return undefined;
}

function wetPenalty(
  hours: WeatherHour[],
  now: number,
  current: WeatherHour,
  surface: string | undefined,
  lastRain: WeatherHour | undefined,
): Penalty | null {
  if (!lastRain) return null;

  const dryingHours = dryingTime(hours, now, current, surface);
  const hoursSinceRain = (now - (lastRain.time + HOUR_MS)) / HOUR_MS;
  const wetness = Math.max(0, 1 - hoursSinceRain / dryingHours);
  if (wetness === 0) return null;

  const hoursLeft = Math.max(1, Math.ceil(dryingHours - hoursSinceRain));
  return {
    points: Math.round(WET_MAX_PENALTY * wetness),
    reason: `Drying after rain (about ${hoursLeft}h left)`,
  };
}

export function dryingTime(
  hours: WeatherHour[],
  now: number,
  current: WeatherHour,
  surface: string | undefined,
): number {
  // Object.hasOwn: OSM tags are free text, and "constructor" or "__proto__" must not match
  // properties every object inherits.
  let drying =
    surface !== undefined && Object.hasOwn(DRYING_HOURS, surface)
      ? (DRYING_HOURS[surface] ?? DEFAULT_DRYING_HOURS)
      : DEFAULT_DRYING_HOURS;
  if ((current.humidityPct ?? 0) > HUMID_PCT) drying *= HUMID_DRYING_FACTOR;

  const windowStart = now - RECENT_RAIN_HOURS * HOUR_MS;
  const recentRainMm = hours
    .filter((hour) => hour.time >= windowStart && hour.time + HOUR_MS <= now)
    .reduce((sum, hour) => sum + (hour.precipitationMm ?? 0), 0);
  if (recentRainMm >= HEAVY_RAIN_MM) drying *= HEAVY_RAIN_DRYING_FACTOR;

  return drying;
}

function windPenalty(windKmh: number | null): Penalty | null {
  if (windKmh === null) return null;
  const rule = WIND_RULES.find((r) => windKmh > r.above);
  return rule
    ? { points: rule.penalty, reason: `${rule.reason} (${Math.round(windKmh)} km/h)` }
    : null;
}

function temperaturePenalty(temperatureC: number | null): Penalty | null {
  if (temperatureC === null) return null;
  const rule =
    COLD_RULES.find((r) => temperatureC < r.below) ??
    HEAT_RULES.find((r) => temperatureC > r.above);
  return rule
    ? { points: rule.penalty, reason: `${rule.reason} (${Math.round(temperatureC)}°C)` }
    : null;
}

function dryReason(
  hours: WeatherHour[],
  now: number,
  lastRain: WeatherHour | undefined,
  windKmh: number | null,
  covered: boolean,
): string {
  const dry = covered
    ? 'Covered'
    : lastRain
      ? `Dry for ${Math.floor((now - (lastRain.time + HOUR_MS)) / HOUR_MS)}h`
      : dryWithoutRain(hours, now);
  return windKmh === null ? dry : `${dry}, ${windWord(windKmh)}`;
}

/** Only claim as many dry hours as the data actually covers. */
function dryWithoutRain(hours: WeatherHour[], now: number): string {
  const first = hours[0];
  const hoursOfHistory = first ? Math.floor((now - first.time) / HOUR_MS) : 0;
  if (hoursOfHistory >= RECENT_RAIN_HOURS) return `Dry for ${RECENT_RAIN_HOURS}h+`;
  return hoursOfHistory >= 1 ? `Dry for ${hoursOfHistory}h+` : 'Dry now';
}

function windWord(windKmh: number): string {
  if (windKmh < 5) return 'calm';
  if (windKmh < 15) return 'light wind';
  return 'breezy';
}

/**
 * OSM uses yes/no plus more specific values (e.g. covered=roof, indoor=room), so anything
 * other than empty, "no" or "false" (in any case) counts as yes.
 */
export function isYes(value: string | undefined): boolean {
  const normalized = value?.trim().toLowerCase();
  return !!normalized && normalized !== 'no' && normalized !== 'false';
}
