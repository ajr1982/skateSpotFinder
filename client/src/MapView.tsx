import { useEffect, useRef } from 'react';
import { CircleMarker, MapContainer, Popup, TileLayer, useMap, useMapEvents } from 'react-leaflet';
import type {
  LatLngBounds,
  LatLngBoundsExpression,
  CircleMarker as LeafletCircleMarker,
  Map as LeafletMap,
} from 'leaflet';
import type { BBox, Spot } from '@skate/shared';
import { kindLabel } from './SpotList';
import { moveMap, prefersReducedMotion } from './motion';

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
  'The same spots are listed under Spots in view.';

/** A spot chosen outside the map (e.g. from the list). `requestedAt` re-triggers re-selecting the same spot. */
export interface SpotSelection {
  id: string;
  requestedAt: number;
}

interface MapViewProps {
  spots: Spot[];
  selection: SpotSelection | null;
  onBoundsChange: (bounds: BBox) => void;
  onMapReady: (map: LeafletMap) => void;
}

export function MapView({ spots, selection, onBoundsChange, onMapReady }: MapViewProps) {
  const animate = !prefersReducedMotion();

  return (
    <MapContainer
      center={DEFAULT_CENTER}
      zoom={DEFAULT_ZOOM}
      maxBounds={WORLD_BOUNDS}
      maxBoundsViscosity={1}
      zoomAnimation={animate}
      fadeAnimation={animate}
      markerZoomAnimation={animate}
      className="map"
    >
      <TileLayer
        attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
        url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
      />
      <MapSetup onReady={onMapReady} />
      <BoundsWatcher onChange={onBoundsChange} />
      <SpotMarkers spots={spots} selection={selection} />
    </MapContainer>
  );
}

function MapSetup({ onReady }: { onReady: (map: LeafletMap) => void }) {
  const map = useMap();

  useEffect(() => {
    // MapContainer doesn't pass ARIA attributes through, so set them on Leaflet's container.
    const container = map.getContainer();
    container.setAttribute('role', 'region');
    container.setAttribute('aria-label', MAP_LABEL);
    // The marker SVG is unlabelled noise to screen readers; the spots list carries the same content.
    map.getPane('overlayPane')?.setAttribute('aria-hidden', 'true');
    onReady(map);
  }, [map, onReady]);

  return null;
}

function BoundsWatcher({ onChange }: { onChange: (bounds: BBox) => void }) {
  const map = useMapEvents({ moveend: () => onChange(toBBox(map.getBounds())) });

  useEffect(() => {
    onChange(toBBox(map.getBounds()));
  }, [map, onChange]);

  return null;
}

function SpotMarkers({ spots, selection }: { spots: Spot[]; selection: SpotSelection | null }) {
  const map = useMap();
  const markers = useRef(new Map<string, LeafletCircleMarker>());

  useEffect(() => {
    if (!selection) return;
    const marker = markers.current.get(selection.id);
    if (!marker) return;

    const openPopup = () => marker.openPopup();
    map.once('moveend', openPopup);
    moveMap(map, marker.getLatLng(), Math.max(map.getZoom(), SPOT_ZOOM));
    return () => {
      map.off('moveend', openPopup);
    };
  }, [map, selection]);

  return spots.map((spot) => (
    // Circle markers are plain SVG, avoiding Leaflet's default icon images, which break under bundlers.
    <CircleMarker
      key={spot.id}
      center={[spot.lat, spot.lon]}
      radius={9}
      pathOptions={{ color: '#1d3557', weight: 2, fillColor: '#457b9d', fillOpacity: 0.9 }}
      ref={(marker) => {
        if (marker) markers.current.set(spot.id, marker);
        else markers.current.delete(spot.id);
      }}
    >
      <Popup autoPan={!prefersReducedMotion()}>
        <strong>{spot.name}</strong>
        <br />
        {kindLabel(spot)}
      </Popup>
    </CircleMarker>
  ));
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
