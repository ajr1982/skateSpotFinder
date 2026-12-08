import { useQueries, useQuery } from '@tanstack/react-query';
import {
  isYes,
  scoreSpot,
  weatherCell,
  type ScoreLabel,
  type ScoreResult,
  type Spot,
  type WeatherResponse,
} from '@skate/shared';
import { fetchWeather } from './api';

const WEATHER_STALE_MS = 30 * 60 * 1000; // same as the server TTL, so weather shown is at most about an hour old

/** What the client knows about one weather cell right now. */
export interface CellWeather {
  data?: WeatherResponse;
  isPending: boolean;
}

export type WeatherByCell = Map<string, CellWeather>;

export interface ScoredSpot {
  spot: Spot;
  /** Null while weather is loading or when there's none for this spot. */
  result: ScoreResult | null;
  weather: 'ready' | 'loading' | 'unavailable';
}

export function cellKey({ lat, lon }: { lat: number; lon: number }): string {
  return `${lat},${lon}`;
}

/** Shared by the list and the detail view, so both read the same cached response. */
function weatherQuery(cell: { lat: number; lon: number }) {
  return {
    queryKey: ['weather', cell.lat, cell.lon],
    queryFn: ({ signal }: { signal: AbortSignal }) => fetchWeather(cell.lat, cell.lon, signal),
    staleTime: WEATHER_STALE_MS,
    refetchInterval: WEATHER_STALE_MS,
  };
}

/** One weather request per distinct cell among `spots` (nearby spots share a cell). */
export function useWeatherByCell(spots: Spot[]): WeatherByCell {
  const cells = uniqueCells(spots);

  return useQueries({
    queries: cells.map(weatherQuery),
    combine: (results) =>
      new Map(
        cells.map((cell, i) => [
          cellKey(cell),
          // A paused query (offline) isn't coming, so don't report it as loading forever.
          {
            data: results[i]?.data,
            isPending: (results[i]?.isPending ?? true) && results[i]?.fetchStatus !== 'paused',
          },
        ]),
      ),
  });
}

/** Weather for one spot's cell; usually already cached by the list. */
export function useSpotWeather(spot: Spot): CellWeather & { isError: boolean } {
  const { data, isPending, isError, fetchStatus } = useQuery(
    weatherQuery(weatherCell(spot.lat, spot.lon)),
  );
  return { data, isPending: isPending && fetchStatus !== 'paused', isError };
}

function uniqueCells(spots: Spot[]): Array<{ lat: number; lon: number }> {
  const cells = new Map<string, { lat: number; lon: number }>();
  for (const spot of spots) {
    const cell = weatherCell(spot.lat, spot.lon);
    cells.set(cellKey(cell), cell);
  }
  return [...cells.values()];
}

/**
 * Scores each spot and sorts best first (unscored spots last), then by name. Rows move as
 * weather arrives; focus stays on the same spot because list items are keyed by id.
 */
export function scoreSpots(spots: Spot[], weather: WeatherByCell, now: number): ScoredSpot[] {
  return spots
    .map((spot) => scoreOne(spot, weather.get(cellKey(weatherCell(spot.lat, spot.lon))), now))
    .sort(
      (a, b) =>
        (b.result?.score ?? -1) - (a.result?.score ?? -1) || a.spot.name.localeCompare(b.spot.name),
    );
}

export function scoreOne(spot: Spot, cell: CellWeather | undefined, now: number): ScoredSpot {
  // Indoor spots score without weather, so try even when there's no data yet.
  const result = scoreSpot({ hours: cell?.data?.hours ?? [], now, tags: spot.tags });
  if (result) return { spot, result, weather: 'ready' };
  // No entry yet means the cell hasn't been requested (the spot is off screen): still coming.
  return { spot, result: null, weather: !cell || cell.isPending ? 'loading' : 'unavailable' };
}

/** The display tone for a score label, e.g. for the best-time strip's cells. */
export function toneFor(label: ScoreLabel): Tone {
  return LABEL_DISPLAY[label].tone;
}

export type Tone = 'go' | 'maybe' | 'wait' | 'no' | 'unknown';

export interface ScoreDisplay {
  label: string;
  reason: string;
  /** Shown on the marker with the colour, so the score is never conveyed by colour alone. */
  symbol: string;
  tone: Tone;
}

export const LABEL_DISPLAY: Record<ScoreLabel, { symbol: string; tone: Tone }> = {
  Go: { symbol: '✓', tone: 'go' },
  Maybe: { symbol: '~', tone: 'maybe' },
  Wait: { symbol: '‖', tone: 'wait' },
  No: { symbol: '✕', tone: 'no' },
};

export function scoreDisplay({ spot, result, weather }: ScoredSpot): ScoreDisplay {
  if (result) {
    const { symbol, tone } = LABEL_DISPLAY[result.label];
    // Indoor spots get their own symbol (SPEC: "a distinct icon").
    const symbolShown = isYes(spot.tags.indoor) ? '⌂' : symbol;
    return { label: result.label, reason: result.reason, symbol: symbolShown, tone };
  }
  if (weather === 'loading') {
    return { label: 'Checking', reason: 'Weather loading', symbol: '?', tone: 'unknown' };
  }
  return { label: 'No data', reason: 'Weather unavailable', symbol: '?', tone: 'unknown' };
}
