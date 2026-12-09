import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import type { Map as LeafletMap } from 'leaflet';
import {
  isCustomSpot,
  newSavedFromSpot,
  savedToSpot,
  type BBox,
  type NewSavedSpot,
  type Place,
  type Spot,
} from '@skate/shared';
import { AccountView } from './AccountView';
import { AddSpotView } from './AddSpotView';
import type { LatLon } from './geo';
import { LocateButton } from './LocateButton';
import { MapView, type PanRequest } from './MapView';
import { moveMap } from './motion';
import { PlaceSearch } from './PlaceSearch';
import { useAccount, useSavedSpots } from './saved/useSaved';
import { UpdatePrompt } from './UpdatePrompt';
import { useTakingLong } from './useTakingLong';
import { SavedView, savedStatus } from './SavedView';
import { scoreSpots, useWeatherByCell } from './scoring';
import { SpotDetails } from './SpotDetails';
import { SpotList } from './SpotList';
import { spotsInView, spotsStatus, useSpots } from './spots';
import { useNow } from './useNow';

const PLACE_ZOOM = 14;
const LOCATION_ZOOM = 15;
// Scores change by the hour; re-scoring every 5 minutes keeps them current without a reload.
const RESCORE_INTERVAL_MS = 5 * 60 * 1000;

type ListView = 'nearby' | 'saved';

/** Where focus should go after the next render; the first one that exists wins. */
interface FocusRequest {
  rowId?: string;
  elementId?: string;
  element?: HTMLElement | null;
}
/** Views that replace the list in the panel until closed. Spot details sit above both. */
type Overlay = 'account' | 'add' | null;

// Longer than a normal load, short enough that a sleeping server gets explained quickly.
const SLOW_LOAD_MS = 8000;

export function App() {
  const [map, setMap] = useState<LeafletMap | null>(null);
  const [bounds, setBounds] = useState<BBox | null>(null);
  // The Spot itself, not just its id, so the details stay open when it's panned out of view.
  const [selected, setSelected] = useState<Spot | null>(null);
  const [listView, setListView] = useState<ListView>('nearby');
  const [overlay, setOverlay] = useState<Overlay>(null);
  const [panRequest, setPanRequest] = useState<PanRequest | null>(null);
  const [userPosition, setUserPosition] = useState<LatLon | null>(null);
  const spotsHeading = useRef<HTMLHeadingElement>(null);
  // Focus to move once the panel has re-rendered (the target may not exist yet when we decide).
  // State, not a ref, so a request always causes a render even when nothing else changes.
  const [focusRequest, setFocusRequest] = useState<FocusRequest | null>(null);
  // The control that opened the account or add-spot view, so closing it can return there.
  const overlayOpener = useRef<HTMLElement | null>(null);
  // Messages for things that happen where there's no other live region (e.g. a deleted spot,
  // whose details are gone).
  const [announcement, setAnnouncement] = useState('');

  useEffect(() => {
    if (!focusRequest) return;
    const target =
      (focusRequest.rowId
        ? document.querySelector<HTMLElement>(`[data-spot-id="${CSS.escape(focusRequest.rowId)}"]`)
        : null) ??
      (focusRequest.elementId ? document.getElementById(focusRequest.elementId) : null) ??
      (focusRequest.element?.isConnected ? focusRequest.element : null);
    // The requested target if it still exists, otherwise the list's heading.
    (target ?? spotsHeading.current)?.focus();
  }, [focusRequest]);

  function announce(message: string) {
    // Clear first, so the same message twice in a row is still announced.
    flushSync(() => setAnnouncement(''));
    setAnnouncement(message);
  }

  const { user } = useAccount();
  const saved = useSavedSpots();
  const savedSpots = useMemo(() => saved.spots.map(savedToSpot), [saved.spots]);
  const savedIds = useMemo(() => new Set(savedSpots.map((spot) => spot.id)), [savedSpots]);

  const spotsQuery = useSpots(bounds);
  const osmSpots = spotsQuery.data?.spots;
  // Custom spots aren't in OSM, so add them to the map and the Nearby list here. They don't
  // depend on Overpass, so they still show when it's down.
  const allSpots = useMemo(
    () => [...(osmSpots ?? []), ...savedSpots.filter(isCustomSpot)],
    [osmSpots, savedSpots],
  );
  const visible = useMemo(() => (bounds ? spotsInView(allSpots, bounds) : []), [allSpots, bounds]);

  // Weather is only fetched for the cells of spots actually in view.
  const weather = useWeatherByCell(visible);
  const cells = [...weather.values()];
  const now = useNow(RESCORE_INTERVAL_MS);
  // Markers cover every loaded spot, so they're already there when the map is panned (off-screen
  // ones show "?" until their weather loads). The list and status cover only the spots in view.
  const scoredAll = scoreSpots(allSpots, weather, now);
  const visibleIds = new Set(visible.map((spot) => spot.id));
  const scored = scoredAll.filter((s) => visibleIds.has(s.spot.id));
  // Saved spots can be anywhere, so they fetch weather for their own cells (cached per cell).
  const savedWeather = useWeatherByCell(savedSpots);
  const scoredSaved = scoreSpots(savedSpots, savedWeather, now);
  const selectedSaved = selected
    ? saved.spots.find((entry) => savedToSpot(entry).id === selected.id)
    : undefined;

  const loading =
    (!spotsQuery.data && spotsQuery.fetchStatus === 'fetching') ||
    cells.some((cell) => cell.isPending);
  const loadingSlowly = useTakingLong(loading, SLOW_LOAD_MS);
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
    offline: spotsQuery.offline || spotsQuery.unreachable,
    unreachable: spotsQuery.unreachable,
    slow: loadingSlowly,
  });

  const handleMapReady = useCallback((instance: LeafletMap) => setMap(instance), []);

  function handlePlace(place: Place) {
    if (map) moveMap(map, [place.lat, place.lon], PLACE_ZOOM);
    // While placing a new spot, searching only moves the crosshair: keep the form open, and
    // put focus back in it (the search results it came from have closed).
    if (overlay === 'add') {
      announce(`Pin moved to ${place.name}.`);
      setFocusRequest({ elementId: 'add-spot-name' });
      return;
    }
    setSelected(null);
    setOverlay(null);
    setListView('nearby');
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
    // While placing a new spot, a click on the map moves the crosshair instead.
    if (overlay === 'add') return;
    setOverlay(null);
    setSelected(spot);
    setPanRequest({ lat: spot.lat, lon: spot.lon, zoomIn: false, requestedAt: Date.now() });
  }

  function handleBack() {
    setFocusRequest({ rowId: selected?.id });
    setSelected(null);
  }

  function showList(view: ListView) {
    setListView(view);
    setOverlay(null);
  }

  function openOverlay(next: Exclude<Overlay, null>) {
    overlayOpener.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setSelected(null);
    setOverlay(next);
  }

  /** Back to the list, with focus on whatever opened the view (or the list heading). */
  function closeOverlay() {
    setOverlay(null);
    setFocusRequest({ element: overlayOpener.current });
  }

  async function handleRemoveSaved() {
    if (!selectedSaved || !selected) return;
    await saved.remove(selectedSaved.id);
    // A custom spot no longer exists once removed, so leave its details.
    if (isCustomSpot(selected)) {
      setSelected(null);
      setFocusRequest({});
      announce(`${selected.name} deleted.`);
    }
  }

  async function handleAddSpot(spot: NewSavedSpot) {
    const created = await saved.add(spot);
    setOverlay(null);
    setListView('saved');
    setFocusRequest({ rowId: savedToSpot(created).id });
    announce(`${created.name} added to your saved spots.`);
  }

  function mapCentre(): LatLon | null {
    if (!map) return null;
    // wrap() keeps longitude within ±180 even if the map was panned across the antimeridian.
    const centre = map.getCenter().wrap();
    return { lat: centre.lat, lon: centre.lng };
  }

  const showingList = !selected && !overlay;
  // The pin is the map centre; the bounds update when the map stops moving.
  const pin = bounds
    ? `${round3((bounds[1] + bounds[3]) / 2)}, ${round3((bounds[0] + bounds[2]) / 2)}`
    : null;
  const panelLabel = selected
    ? 'details-heading'
    : overlay === 'account'
      ? 'account-heading'
      : overlay === 'add'
        ? 'add-spot-heading'
        : 'spots-heading';

  return (
    <div className="app">
      <header className="toolbar">
        <h1 className="visually-hidden">Skate Spot Finder</h1>
        <PlaceSearch onSelect={handlePlace} />
        <LocateButton onLocated={handleLocated} />
        <button type="button" className="toolbar__account" onClick={() => openOverlay('account')}>
          {user ? 'Account' : 'Sign in'}
        </button>
        {/* Visible state; the change itself is announced by UpdatePrompt's live region. */}
        {spotsQuery.offline && <span className="offline-badge">Offline</span>}
      </header>
      <UpdatePrompt onDismiss={() => setFocusRequest({ elementId: panelLabel })} />

      <main className="main">
        <MapView
          spots={scoredAll}
          selectedId={selected?.id ?? null}
          savedIds={savedIds}
          placing={overlay === 'add'}
          panRequest={panRequest}
          onSpotClick={handleMarkerSelect}
          onBoundsChange={setBounds}
          onMapReady={handleMapReady}
        />

        <section
          className={
            overlay === 'account'
              ? 'panel panel--full'
              : selected || overlay
                ? 'panel panel--details'
                : 'panel'
          }
          aria-labelledby={panelLabel}
        >
          {showingList && (
            <h2 id="spots-heading" ref={spotsHeading} tabIndex={-1}>
              {listView === 'saved' ? 'Saved spots' : 'Spots in view'}
            </h2>
          )}
          {showingList && (
            <div className="view-switch" role="group" aria-label="Spots to show">
              <button
                type="button"
                aria-pressed={listView === 'nearby'}
                onClick={() => showList('nearby')}
              >
                Nearby
              </button>
              <button
                type="button"
                aria-pressed={listView === 'saved'}
                onClick={() => showList('saved')}
              >
                Saved ({saved.spots.length})
              </button>
            </div>
          )}
          {/* Same slot in every view, so React keeps it mounted: a live region only announces
              changes once it exists. */}
          <p role="status" className={showingList ? 'panel__status' : 'visually-hidden'}>
            {/* Empty in other views: map moves there would announce a list that's hidden. */}
            {!showingList
              ? ''
              : listView === 'saved'
                ? savedStatus(scoredSaved, saved.isPending, saved.isError)
                : status}
          </p>
          {selected ? (
            <SpotDetails
              // Keyed by spot, so messages and the note field start fresh for each spot.
              key={selected.id}
              spot={selected}
              now={now}
              userPosition={userPosition}
              saved={selectedSaved}
              onSave={() => saved.add(newSavedFromSpot(selected))}
              onRemove={handleRemoveSaved}
              onSaveNote={(note) =>
                selectedSaved ? saved.update(selectedSaved.id, { note }) : Promise.resolve()
              }
              onBack={handleBack}
            />
          ) : overlay === 'account' ? (
            <AccountView onClose={closeOverlay} />
          ) : overlay === 'add' ? (
            <AddSpotView
              getCentre={mapCentre}
              pin={pin}
              onSave={handleAddSpot}
              onCancel={closeOverlay}
            />
          ) : listView === 'saved' ? (
            <SavedView
              spots={scoredSaved}
              mode={saved.mode}
              isPending={saved.isPending}
              isError={saved.isError}
              onRetry={saved.retry}
              onSelect={handleListSelect}
              onAddSpot={() => openOverlay('add')}
              onAccount={() => openOverlay('account')}
            />
          ) : (
            <>
              {spotsQuery.isError && (
                <button type="button" onClick={() => void handleRetry()}>
                  Retry
                </button>
              )}
              <SpotList spots={scored} onSelect={handleListSelect} savedIds={savedIds} />
            </>
          )}
        </section>
      </main>
      <p role="status" className="visually-hidden">
        {announcement}
      </p>
    </div>
  );
}

function round3(value: number): string {
  return value.toFixed(3);
}
