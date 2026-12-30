import type { LatLngBoundsExpression, Map as LeafletMap, TileLayer } from 'leaflet'

type Leaflet = typeof import('leaflet')

// Owner ruling: the map never shows the sea or islands, so the view is locked to the Vietnam mainland box.
export const VN_BOUNDS: LatLngBoundsExpression = [
  [8.3, 102.0],
  [23.5, 109.6]
]
// Inside the mainland box (pins and searches outside it are ignored).
export const insideVN = (lat: number, lng: number) => {
  const [[s, w], [n, e]] = VN_BOUNDS as [[number, number], [number, number]]
  return lat >= s && lat <= n && lng >= w && lng <= e
}
// A point as it is saved (6 decimals); null outside the mainland box.
export const toPos = (lat: number, lng: number) =>
  insideVN(lat, lng) ? { latitude: Math.round(lat * 1e6) / 1e6, longitude: Math.round(lng * 1e6) / 1e6 } : null
export type Pos = NonNullable<ReturnType<typeof toPos>>
export const MAX_ZOOM = 18
export const TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
export const ATTRIBUTION = '© OpenStreetMap'

export const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches

// A locked map in `el`: pan limited to the box, zoom-out stops where the box fills the view (kept right on resize).
// Moves must go through setView/panTo/fitBounds (never flyTo: its in-between frames ignore the limits).
// `onTileError` / `onTileLoad` report the tile fetches. Call `dispose` on unmount.
export function createLockedMap(
  L: Leaflet,
  el: HTMLElement,
  tile: { onTileError?: () => void; onTileLoad?: () => void } = {}
) {
  const animate = !reducedMotion()
  const map: LeafletMap = L.map(el, {
    maxBounds: VN_BOUNDS,
    maxBoundsViscosity: 1,
    maxZoom: MAX_ZOOM,
    bounceAtZoomLimits: false, // a pinch never dips below minZoom
    touchZoom: 'center', // nor drags the view past the box
    zoomControl: true,
    zoomAnimation: animate,
    fadeAnimation: animate,
    markerZoomAnimation: animate
  })
  const tiles: TileLayer = L.tileLayer(TILE_URL, { noWrap: true, maxZoom: MAX_ZOOM, attribution: ATTRIBUTION }).addTo(
    map
  )
  if (tile.onTileError) tiles.on('tileerror', tile.onTileError)
  if (tile.onTileLoad) tiles.on('tileload', tile.onTileLoad)
  const lock = () => {
    const min = map.getBoundsZoom(VN_BOUNDS, true)
    map.setMinZoom(min)
    if (map.getZoom?.() < min) map.setZoom(min, { animate: false }) // a wider window: snap, no frames past the box
  }
  lock()
  map.fitBounds(VN_BOUNDS, { animate: false })
  const watch = new ResizeObserver(() => {
    map.invalidateSize()
    lock()
  })
  watch.observe(el)
  // Leaflet 1.9 never cancels the timer that ends a zoom animation: after map.remove() it moves a map with no panes
  // and throws on `_leaflet_pos`. Its own guard is this flag.
  map.on('unload', () => {
    ;(map as unknown as { _animatingZoom: boolean })._animatingZoom = false
  })
  return { map, animate, dispose: () => watch.disconnect() }
}
