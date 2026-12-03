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
}

/** The single sentence announced in the status region. */
export function spotsStatus({
  tooLarge,
  isError,
  errorMessage,
  data,
  visibleCount,
}: SpotsStatusInput): string {
  if (tooLarge) return 'Zoom in to see spots.';
  if (isError) return errorMessage ?? 'Could not load spots.';
  if (!data) return 'Loading spots…';

  const count =
    visibleCount === 0
      ? 'No spots in view. Try moving the map or searching another place.'
      : `${visibleCount} ${visibleCount === 1 ? 'spot' : 'spots'} in view.`;
  if (!data.stale) return count;

  const time = new Date(data.fetchedAt).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
  return `${count} Live data is unavailable, showing data saved ${time}.`;
}
