import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Map as LeafletMap } from 'leaflet';
import type { BBox, Place, Spot } from '@skate/shared';
import type { LatLon } from './geo';
import { LocateButton } from './LocateButton';
import { MapView, type PanRequest } from './MapView';
import { moveMap } from './motion';
import { PlaceSearch } from './PlaceSearch';
import { scoreSpots, useWeatherByCell } from './scoring';
import { SpotDetails } from './SpotDetails';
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
  // The Spot itself, not just its id, so the details stay open when it's panned out of view.
  const [selected, setSelected] = useState<Spot | null>(null);
  const [panRequest, setPanRequest] = useState<PanRequest | null>(null);
  const [userPosition, setUserPosition] = useState<LatLon | null>(null);
  const spotsHeading = useRef<HTMLHeadingElement>(null);
  // Focus to move once the panel has re-rendered (the target may not exist yet when we decide).
  // State, not a ref, so a request always causes a render even when nothing else changes.
  const [focusRequest, setFocusRequest] = useState<{ rowId?: string } | null>(null);

  useEffect(() => {
    if (!focusRequest) return;
    const row = focusRequest.rowId
      ? document.querySelector<HTMLElement>(`[data-spot-id="${CSS.escape(focusRequest.rowId)}"]`)
      : null;
    // The row if it's still in the list, otherwise the list's heading.
    (row ?? spotsHeading.current)?.focus();
  }, [focusRequest]);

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
    setSelected(null);
    // Move focus to the results, not the map: the list is what keyboard users can act on.
    setFocusRequest({});
  }

  function handleLocated(lat: number, lon: number) {
    setUserPosition({ lat, lon });
    if (map) moveMap(map, [lat, lon], LOCATION_ZOOM);
  }

  async function handleRetry() {
    await spotsQuery.refetch();
    // The Retry button disappears on success; don't leave keyboard focus on a removed element.
    spotsHeading.current?.focus();
  }

  /** From the list: open the details and zoom in on the spot. */
  function handleListSelect(spot: Spot) {
    setSelected(spot);
    setPanRequest({ lat: spot.lat, lon: spot.lon, zoomIn: true, requestedAt: Date.now() });
  }

  /** From the map: open the details and centre the spot, so the taller mobile panel can't hide it. */
  function handleMarkerSelect(spot: Spot) {
    setSelected(spot);
    setPanRequest({ lat: spot.lat, lon: spot.lon, zoomIn: false, requestedAt: Date.now() });
  }

  function handleBack() {
    setFocusRequest({ rowId: selected?.id });
    setSelected(null);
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
          selectedId={selected?.id ?? null}
          panRequest={panRequest}
          onSpotClick={handleMarkerSelect}
          onBoundsChange={setBounds}
          onMapReady={handleMapReady}
        />

        <section
          className={selected ? 'panel panel--details' : 'panel'}
          {...(selected
            ? { 'aria-labelledby': 'details-heading' }
            : { 'aria-label': 'Spots in view' })}
        >
          {!selected && (
            <h2 id="spots-heading" ref={spotsHeading} tabIndex={-1}>
              Spots in view
            </h2>
          )}
          {/* Same slot in both views, so React keeps it mounted: a live region only announces
              changes once it exists. */}
          <p role="status" className={selected ? 'visually-hidden' : 'panel__status'}>
            {/* Empty while details are open: map moves there would announce a list that's hidden. */}
            {selected ? '' : status}
          </p>
          {selected ? (
            <SpotDetails
              spot={selected}
              now={now}
              userPosition={userPosition}
              onBack={handleBack}
            />
          ) : (
            <>
              {spotsQuery.isError && (
                <button type="button" onClick={() => void handleRetry()}>
                  Retry
                </button>
              )}
              <SpotList spots={scored} onSelect={handleListSelect} />
            </>
          )}
        </section>
      </main>
    </div>
  );
}
