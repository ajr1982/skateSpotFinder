import { useMemo } from 'react';
import {
  keepPreviousData,
  skipToken,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { isWithinSpanLimit, type BBox, type Spot, type SpotsResponse } from '@skate/shared';
import { ApiRequestError, fetchSpots } from './api';
import { formatUpdatedAt, useOnline } from './online';
import { useDebouncedValue } from './useDebouncedValue';

// Wait for the map to settle before fetching, so a pan doesn't fire a request per frame.
const BOUNDS_DEBOUNCE_MS = 300;

export function useSpots(bounds: BBox | null) {
  const debounced = useDebouncedValue(bounds, BOUNDS_DEBOUNCE_MS);
  const tooLarge = bounds !== null && !isWithinSpanLimit(bounds);
  const canFetch = debounced !== null && isWithinSpanLimit(debounced);

  const query = useQuery({
    queryKey: ['spots', debounced],
    queryFn: canFetch ? ({ signal }) => fetchSpots(debounced, signal) : skipToken,
    // Keep showing the previous markers while the next area loads, instead of flashing empty.
    placeholderData: keepPreviousData,
    staleTime: 5 * 60 * 1000,
  });

  const queryClient = useQueryClient();
  const online = useOnline();
  // "Lie-fi": the phone says it's online but requests fail (weak signal). Treat it like offline.
  const unreachable = online && query.error instanceof ApiRequestError && query.error.status === 0;
  const needsSaved = (!online || unreachable) && (!query.data || query.isPlaceholderData);
  // Offline, a query for a new area just waits. Show every area we have stored instead (the map
  // filters to the view), so a reload at a slightly different view still has its spots.
  // Memoised: a new object every render would redo the scoring memos in App on every tick.
  const savedData = useMemo(
    () => (needsSaved ? savedSpotsData(queryClient) : undefined),
    [needsSaved, queryClient],
  );

  return { ...query, data: savedData ?? query.data, tooLarge, offline: !online, unreachable };
}

/** All cached spots responses merged into one, dated by the oldest so the label is honest. */
export function savedSpotsData(queryClient: QueryClient): SpotsResponse | undefined {
  const responses = queryClient
    .getQueriesData<SpotsResponse>({ queryKey: ['spots'] })
    .flatMap(([, data]) => (data ? [data] : []));
  if (responses.length === 0) return undefined;
  const spots = new Map<string, Spot>();
  for (const response of responses) for (const spot of response.spots) spots.set(spot.id, spot);
  const oldest = responses.map((r) => r.fetchedAt).sort()[0] ?? new Date(0).toISOString();
  return { spots: [...spots.values()], fetchedAt: oldest, stale: false };
}

export function spotsInView(spots: Spot[], [minLon, minLat, maxLon, maxLat]: BBox): Spot[] {
  return spots
    .filter((s) => s.lon >= minLon && s.lon <= maxLon && s.lat >= minLat && s.lat <= maxLat)
    .sort((a, b) => a.name.localeCompare(b.name));
}

export interface SpotsStatusInput {
  tooLarge: boolean;
  isError: boolean;
  errorMessage?: string;
  data?: SpotsResponse;
  visibleCount: number;
  /** How many visible spots have a score, and how many of those are Go. */
  scoredCount?: number;
  goCount?: number;
  /** Weather for some visible spots is still loading: hold the Go count until it's all in. */
  weatherPending?: boolean;
  /** Weather for some visible spots couldn't be loaded. */
  weatherFailed?: boolean;
  /** True if any weather shown came from an expired cache entry. */
  weatherStale?: boolean;
  /** No connection (offline, or the server can't be reached): data shown is from earlier. */
  offline?: boolean;
  /** Online, but requests fail (weak signal). Changes the wording of `offline`. */
  unreachable?: boolean;
  /** Still loading after several seconds: probably the free API host waking up. */
  slow?: boolean;
}

// Not certain it's asleep (Overpass can be slow too), so it's worded as a possibility.
export const WAKING_UP = 'Still loading. If the server was asleep, this can take up to a minute.';

/** The single sentence announced in the status region. */
export function spotsStatus({
  tooLarge,
  isError,
  errorMessage,
  data,
  visibleCount,
  scoredCount = 0,
  goCount = 0,
  weatherPending = false,
  weatherFailed = false,
  weatherStale = false,
  offline = false,
  unreachable = false,
  slow = false,
}: SpotsStatusInput): string {
  if (tooLarge) return 'Zoom in to see spots.';
  if (offline && !unreachable && !data) {
    return "You're offline, and nothing for this area is stored on this device. Move the map to an area you viewed before.";
  }
  // With weak signal and stored data, say what's shown rather than just the error.
  if (isError && !(unreachable && data)) return errorMessage ?? 'Could not load spots.';
  if (!data) return slow ? `Loading spots… ${WAKING_UP}` : 'Loading spots…';

  if (visibleCount === 0) {
    return withNotes(
      offline
        ? `${offlinePrefix(unreachable)} No spots for this area are stored on this device.`
        : 'No spots in view. Try moving the map or searching another place.',
      data,
      { offline },
    );
  }

  const spots = `${visibleCount} ${visibleCount === 1 ? 'spot' : 'spots'} in view`;
  // A partial count would be wrong ("none good" while some spots are still loading) and would
  // be re-announced as each weather cell arrives, so wait for all of it.
  const good = weatherPending
    ? slow
      ? `, checking weather… ${WAKING_UP}`
      : ', checking weather…'
    : scoredCount === 0
      ? ''
      : goCount === 0
        ? ', none good to skate right now'
        : `, ${goCount} good to skate now`;
  const sentence = weatherPending ? `${spots}${good}` : `${spots}${good}.`;
  return withNotes(offline ? `${offlinePrefix(unreachable)} ${sentence}` : sentence, data, {
    weatherFailed: !weatherPending && weatherFailed,
    weatherStale,
    offline,
  });
}

function withNotes(
  sentence: string,
  data: SpotsResponse,
  {
    weatherFailed = false,
    weatherStale = false,
    offline = false,
  }: { weatherFailed?: boolean; weatherStale?: boolean; offline?: boolean },
): string {
  const notes = [sentence];
  if (offline) {
    notes.push(`Last updated ${formatUpdatedAt(data.fetchedAt)}.`);
    if (weatherFailed) notes.push('Some spots have no forecast offline.');
    return notes.join(' ');
  }
  if (data.stale) {
    notes.push(`Live data is unavailable, showing data from ${formatUpdatedAt(data.fetchedAt)}.`);
  }
  if (weatherFailed) notes.push('Weather is unavailable right now for some spots.');
  if (weatherStale) notes.push('Weather may be out of date.');
  return notes.join(' ');
}

function offlinePrefix(unreachable: boolean): string {
  return unreachable ? 'Can’t reach the server.' : 'Offline.';
}
