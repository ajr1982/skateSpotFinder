import type { LatLngExpression, Map as LeafletMap } from 'leaflet';

export function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Leaflet doesn't honour prefers-reduced-motion itself, and flyTo's zoom-out/pan/zoom-in
 * animation is exactly the kind of motion that setting asks us to avoid.
 * Both paths fire `moveend` when done.
 */
export function moveMap(map: LeafletMap, center: LatLngExpression, zoom: number): void {
  if (prefersReducedMotion()) map.setView(center, zoom, { animate: false });
  else map.flyTo(center, zoom);
}
