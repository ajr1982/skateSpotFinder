import { useCallback, useMemo, useRef, useState } from 'react';
import type { Map as LeafletMap } from 'leaflet';
import type { BBox, Place, Spot } from '@skate/shared';
import { LocateButton } from './LocateButton';
import { MapView, type SpotSelection } from './MapView';
import { moveMap } from './motion';
import { PlaceSearch } from './PlaceSearch';
import { scoreSpots, useWeatherByCell } from './scoring';
import { SpotList } from './SpotList';
import { spotsInView, spotsStatus, useSpots } from './spots';
import { useNow } from './useNow';

const PLACE_ZOOM = 14;
const LOCATION_ZOOM = 15;
// Scores change by the hour; re-scoring every 5 minutes keeps them current without a reload.
const RESCORE_INTERVAL_MS = 5 * 60 * 1000;

export function App() {
  const [map, setMap] = useState<LeafletMap | null>(null);
  const [bounds, setBounds] = useState<BBox | null>(null);
  const [selection, setSelection] = useState<SpotSelection | null>(null);
  const spotsHeading = useRef<HTMLHeadingElement>(null);

  const spotsQuery = useSpots(bounds);
  const allSpots = spotsQuery.data?.spots;
  const visible = useMemo(
    () => (allSpots && bounds ? spotsInView(allSpots, bounds) : []),
    [allSpots, bounds],
  );

  // Weather is only fetched for the cells of spots actually in view.
  const weather = useWeatherByCell(visible);
  const cells = [...weather.values()];
  const now = useNow(RESCORE_INTERVAL_MS);
  // Markers cover every loaded spot, so they're already there when the map is panned (off-screen
  // ones show "?" until their weather loads). The list and status cover only the spots in view.
  const scoredAll = scoreSpots(allSpots ?? [], weather, now);
  const visibleIds = new Set(visible.map((spot) => spot.id));
  const scored = scoredAll.filter((s) => visibleIds.has(s.spot.id));

  const status = spotsStatus({
    tooLarge: spotsQuery.tooLarge,
    isError: spotsQuery.isError,
    errorMessage: spotsQuery.error?.message,
    data: spotsQuery.data,
    visibleCount: visible.length,
    scoredCount: scored.filter((s) => s.result).length,
    goCount: scored.filter((s) => s.result?.label === 'Go').length,
    weatherPending: cells.some((cell) => cell.isPending),
    weatherFailed: cells.some((cell) => !cell.isPending && !cell.data),
    weatherStale: cells.some((cell) => cell.data?.stale),
  });

  const handleMapReady = useCallback((instance: LeafletMap) => setMap(instance), []);

  function handlePlace(place: Place) {
    if (map) moveMap(map, [place.lat, place.lon], PLACE_ZOOM);
    // Move focus to the results, not the map: the list is what keyboard users can act on.
    spotsHeading.current?.focus();
  }

  function handleLocated(lat: number, lon: number) {
    if (map) moveMap(map, [lat, lon], LOCATION_ZOOM);
  }

  async function handleRetry() {
    await spotsQuery.refetch();
    // The Retry button disappears on success; don't leave keyboard focus on a removed element.
    spotsHeading.current?.focus();
  }

  function handleSpot(spot: Spot) {
    setSelection({ id: spot.id, requestedAt: Date.now() });
  }

  return (
    <div className="app">
      <header className="toolbar">
        <h1 className="visually-hidden">Skate Spot Finder</h1>
        <PlaceSearch onSelect={handlePlace} />
        <LocateButton onLocated={handleLocated} />
      </header>

      <main className="main">
        <MapView
          spots={scoredAll}
          selection={selection}
          onBoundsChange={setBounds}
          onMapReady={handleMapReady}
        />

        <section className="panel" aria-labelledby="spots-heading">
          <h2 id="spots-heading" ref={spotsHeading} tabIndex={-1}>
            Spots in view
          </h2>
          <p role="status" className="panel__status">
            {status}
          </p>
          {spotsQuery.isError && (
            <button type="button" onClick={() => void handleRetry()}>
              Retry
            </button>
          )}
          <SpotList spots={scored} onSelect={handleSpot} />
        </section>
      </main>
    </div>
  );
}
