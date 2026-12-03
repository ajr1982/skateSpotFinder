import { keepPreviousData, skipToken, useQuery } from '@tanstack/react-query';
import { isWithinSpanLimit, type BBox, type Spot, type SpotsResponse } from '@skate/shared';
import { fetchSpots } from './api';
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

  return { ...query, tooLarge };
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
}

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
}: SpotsStatusInput): string {
  if (tooLarge) return 'Zoom in to see spots.';
  if (isError) return errorMessage ?? 'Could not load spots.';
  if (!data) return 'Loading spots…';

  if (visibleCount === 0) {
    return withNotes('No spots in view. Try moving the map or searching another place.', data, {});
  }

  const spots = `${visibleCount} ${visibleCount === 1 ? 'spot' : 'spots'} in view`;
  // A partial count would be wrong ("none good" while some spots are still loading) and would
  // be re-announced as each weather cell arrives, so wait for all of it.
  const good = weatherPending
    ? ', checking weather…'
    : scoredCount === 0
      ? ''
      : goCount === 0
        ? ', none good to skate right now'
        : `, ${goCount} good to skate now`;
  const sentence = weatherPending ? `${spots}${good}` : `${spots}${good}.`;
  return withNotes(sentence, data, {
    weatherFailed: !weatherPending && weatherFailed,
    weatherStale,
  });
}

function withNotes(
  sentence: string,
  data: SpotsResponse,
  {
    weatherFailed = false,
    weatherStale = false,
  }: { weatherFailed?: boolean; weatherStale?: boolean },
): string {
  const notes = [sentence];
  if (data.stale) {
    const time = new Date(data.fetchedAt).toLocaleString(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
    notes.push(`Live data is unavailable, showing data saved ${time}.`);
  }
  if (weatherFailed) notes.push('Weather is unavailable right now for some spots.');
  if (weatherStale) notes.push('Weather may be out of date.');
  return notes.join(' ');
}
