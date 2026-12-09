import { useEffect, useState } from 'react';
import { MapContainer, Marker, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import {
  divIcon,
  type DivIcon,
  type LatLngBounds,
  type LatLngBoundsExpression,
  type Map as LeafletMap,
} from 'leaflet';
import type { BBox, Spot } from '@skate/shared';
import { loadView, saveView } from './lastView';
import { moveMap, prefersReducedMotion } from './motion';
import { browserStorage } from './queryCache';
import { scoreDisplay, type ScoredSpot, type Tone } from './scoring';

export const DEFAULT_CENTER: [number, number] = [51.5074, -0.1278]; // London
export const DEFAULT_ZOOM = 13;
const SPOT_ZOOM = 16;
// Stop panning onto wrapped copies of the world, whose longitudes beyond ±180 the API can't use.
const WORLD_BOUNDS: LatLngBoundsExpression = [
  [-90, -180],
  [90, 180],
];
const MAP_LABEL =
  'Map of skate spots. Use arrow keys to pan and plus or minus to zoom. ' +
  'The same spots are listed in the spots panel.';
const PLACING_LABEL =
  'Map for placing a new spot. The pin is at the centre: use arrow keys to move the map ' +
  'under it, and plus or minus to zoom.';

/** A request to centre the map on a spot. `requestedAt` lets the same spot be requested again. */
export interface PanRequest {
  lat: number;
  lon: number;
  /** Zoom in to street level as well as centring. */
  zoomIn: boolean;
  requestedAt: number;
}

interface MapViewProps {
  spots: ScoredSpot[];
  /** The spot whose details are open: its marker gets a highlight ring. */
  selectedId: string | null;
  /** Saved spots get a star on their marker. */
  savedIds: ReadonlySet<string>;
  /** Show a crosshair at the centre for placing a new spot; a click then centres the map there. */
  placing: boolean;
  panRequest: PanRequest | null;
  onSpotClick: (spot: Spot) => void;
  onBoundsChange: (bounds: BBox) => void;
  onMapReady: (map: LeafletMap) => void;
}

export function MapView({
  spots,
  selectedId,
  savedIds,
  placing,
  panRequest,
  onSpotClick,
  onBoundsChange,
  onMapReady,
}: MapViewProps) {
  const animate = !prefersReducedMotion();
  // Read once: later moves are saved, but must not re-centre the map.
  const [initial] = useState(() =>
    loadView(browserStorage(), {
      lat: DEFAULT_CENTER[0],
      lon: DEFAULT_CENTER[1],
      zoom: DEFAULT_ZOOM,
    }),
  );

  return (
    <MapContainer
      center={[initial.lat, initial.lon]}
      zoom={initial.zoom}
      maxBounds={WORLD_BOUNDS}
      maxBoundsViscosity={1}
      zoomAnimation={animate}
      inertia={animate}
      fadeAnimation={animate}
      markerZoomAnimation={animate}
      className="map"
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
        // CORS requests, so the service worker can cache real responses for offline use.
        // Without it tiles are "opaque", and Chrome counts each cached one as ~7 MB of quota.
        crossOrigin="anonymous"
      />
      <MapSetup onReady={onMapReady} label={placing ? PLACING_LABEL : MAP_LABEL} />
      <BoundsWatcher onChange={onBoundsChange} />
      <PanToSpot request={panRequest} />
      <SpotMarkers
        spots={spots}
        selectedId={selectedId}
        savedIds={savedIds}
        onSpotClick={onSpotClick}
      />
      {placing && <PlacingCrosshair />}
    </MapContainer>
  );
}

function MapSetup({ onReady, label }: { onReady: (map: LeafletMap) => void; label: string }) {
  const map = useMap();

  useEffect(() => {
    map.getContainer().setAttribute('aria-label', label);
  }, [map, label]);

  useEffect(() => {
    // MapContainer doesn't pass ARIA attributes through, so set them on Leaflet's container.
    const container = map.getContainer();
    container.setAttribute('role', 'region');
    // Markers are unlabelled noise to screen readers; the spots list carries the same content.
    map.getPane('overlayPane')?.setAttribute('aria-hidden', 'true');
    // Safe only because markers use keyboard={false}, so nothing in this pane is focusable.
    map.getPane('markerPane')?.setAttribute('aria-hidden', 'true');
    // Leaflet's zoom buttons are links with role="button", which Enter activates but Space
    // doesn't. Make Space work like a real button.
    const zoomControls = container.querySelector('.leaflet-control-zoom');
    const pressOnSpace = (event: Event) => {
      if (
        event instanceof KeyboardEvent &&
        event.key === ' ' &&
        event.target instanceof HTMLElement
      ) {
        event.preventDefault();
        event.target.click();
      }
    };
    zoomControls?.addEventListener('keydown', pressOnSpace);
    onReady(map);
    return () => zoomControls?.removeEventListener('keydown', pressOnSpace);
  }, [map, onReady]);

  useEffect(() => {
    // Leaflet only re-measures on window resize. The panel growing for details shrinks the map
    // without one, and the map would centre spots on its old, taller size (hidden behind the panel).
    // invalidateSize keeps the same centre in the new size.
    const observer = new ResizeObserver(() => map.invalidateSize());
    observer.observe(map.getContainer());
    return () => observer.disconnect();
  }, [map]);

  return null;
}

function BoundsWatcher({ onChange }: { onChange: (bounds: BBox) => void }) {
  const map = useMapEvents({
    moveend: () => {
      onChange(toBBox(map.getBounds()));
      const centre = map.getCenter().wrap();
      saveView(browserStorage(), { lat: centre.lat, lon: centre.lng, zoom: map.getZoom() });
    },
  });

  useEffect(() => {
    onChange(toBBox(map.getBounds()));
  }, [map, onChange]);

  return null;
}

function PanToSpot({ request }: { request: PanRequest | null }) {
  const map = useMap();

  useEffect(() => {
    if (!request) return;
    const zoom = request.zoomIn ? Math.max(map.getZoom(), SPOT_ZOOM) : map.getZoom();
    moveMap(map, [request.lat, request.lon], zoom);
  }, [map, request]);

  return null;
}

/** The pin for a new spot is always the map centre; clicking somewhere moves it there. */
function PlacingCrosshair() {
  const map = useMapEvents({
    click: (event) => moveMap(map, event.latlng, map.getZoom()),
  });
  return <div className="map-crosshair" aria-hidden="true" />;
}

// Clicking a marker opens the same detail panel as the list, so there's one detail view to keep
// accessible instead of a popup as well.
function SpotMarkers({
  spots,
  selectedId,
  savedIds,
  onSpotClick,
}: {
  spots: ScoredSpot[];
  selectedId: string | null;
  savedIds: ReadonlySet<string>;
  onSpotClick: (spot: Spot) => void;
}) {
  return spots.map((scored) => {
    const { spot } = scored;
    const display = scoreDisplay(scored);
    const selected = spot.id === selectedId;
    return (
      <Marker
        key={spot.id}
        position={[spot.lat, spot.lon]}
        icon={markerIcon(display.tone, display.symbol, selected, savedIds.has(spot.id))}
        zIndexOffset={selected ? 1000 : 0}
        // The spots list is the keyboard route; 50 extra tab stops on the map would get in the way.
        keyboard={false}
        eventHandlers={{ click: () => onSpotClick(spot) }}
      />
    );
  });
}

const iconCache = new Map<string, DivIcon>();

/**
 * An HTML badge rather than an image: no icon files to bundle, and it can show a symbol as well
 * as a colour, so the score isn't conveyed by colour alone.
 */
function markerIcon(tone: Tone, symbol: string, selected: boolean, saved: boolean): DivIcon {
  const key = `${tone}:${symbol}:${selected}:${saved}`;
  let icon = iconCache.get(key);
  if (!icon) {
    icon = divIcon({
      className: 'spot-marker-icon',
      html:
        `<span class="spot-marker score-badge--${tone}${selected ? ' spot-marker--selected' : ''}">${symbol}</span>` +
        (saved ? '<span class="spot-marker__saved">★</span>' : ''),
      // 40px tap target around the 28px badge (CSS centres it), so close markers are easier to hit.
      iconSize: [40, 40],
      iconAnchor: [20, 20],
    });
    iconCache.set(key, icon);
  }
  return icon;
}

function toBBox(bounds: LatLngBounds): BBox {
  // maxBounds keeps the view on one world, but clamp anyway: the API rejects values beyond ±180/±90.
  const clamp = (value: number, limit: number) => round(Math.max(-limit, Math.min(limit, value)));
  return [
    clamp(bounds.getWest(), 180),
    clamp(bounds.getSouth(), 90),
    clamp(bounds.getEast(), 180),
    clamp(bounds.getNorth(), 90),
  ];
}

// ~10 m precision is plenty, and keeps query keys and URLs short.
function round(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}
