import { useCallback, useMemo, useRef, useState } from 'react';
import type { Map as LeafletMap } from 'leaflet';
import type { BBox, Place, Spot } from '@skate/shared';
import { LocateButton } from './LocateButton';
import { MapView, type SpotSelection } from './MapView';
import { moveMap } from './motion';
import { PlaceSearch } from './PlaceSearch';
import { SpotList } from './SpotList';
import { spotsInView, spotsStatus, useSpots } from './spots';

const PLACE_ZOOM = 14;
const LOCATION_ZOOM = 15;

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

  const status = spotsStatus({
    tooLarge: spotsQuery.tooLarge,
    isError: spotsQuery.isError,
    errorMessage: spotsQuery.error?.message,
    data: spotsQuery.data,
    visibleCount: visible.length,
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
          spots={allSpots ?? []}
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
          <SpotList spots={visible} onSelect={handleSpot} />
        </section>
      </main>
    </div>
  );
}
