import { createLockedMap, MAX_ZOOM, VN_BOUNDS } from './map-lock'

const fake = () => {
  const tiles = { addTo: vi.fn(() => tiles), on: vi.fn() }
  const map = {
    setMinZoom: vi.fn(),
    getBoundsZoom: vi.fn(() => 6),
    fitBounds: vi.fn(),
    invalidateSize: vi.fn(),
    on: vi.fn()
  }
  const L = { map: vi.fn(() => map), tileLayer: vi.fn(() => tiles) }
  return { L, map, tiles }
}

it('locks the map to the mainland box and never wraps the tiles', () => {
  const { L, map, tiles } = fake()
  const el = document.createElement('div')
  const onError = vi.fn()
  createLockedMap(L as never, el, { onTileError: onError })
  expect(L.map).toHaveBeenCalledWith(
    el,
    expect.objectContaining({
      maxBounds: VN_BOUNDS,
      maxBoundsViscosity: 1,
      maxZoom: MAX_ZOOM,
      bounceAtZoomLimits: false, // a pinch never dips below minZoom
      touchZoom: 'center' // nor drags the view past the box
    })
  )
  expect(VN_BOUNDS).toEqual([
    [8.3, 102.0],
    [23.5, 109.6]
  ])
  expect(L.tileLayer).toHaveBeenCalledWith(
    'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    expect.objectContaining({ noWrap: true, attribution: '© OpenStreetMap' })
  )
  expect(map.getBoundsZoom).toHaveBeenCalledWith(VN_BOUNDS, true)
  expect(map.setMinZoom).toHaveBeenCalledWith(6)
  expect(tiles.on).toHaveBeenCalledWith('tileerror', onError)
})

it('recomputes the minimum zoom when the container resizes', () => {
  let resize = () => {}
  globalThis.ResizeObserver = class {
    constructor(cb: () => void) {
      resize = cb
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  } as never
  const { L, map } = fake()
  createLockedMap(L as never, document.createElement('div'))
  map.setMinZoom.mockClear()
  map.getBoundsZoom.mockReturnValue(7)
  resize()
  expect(map.invalidateSize).toHaveBeenCalled()
  expect(map.setMinZoom).toHaveBeenCalledWith(7)
})

it('turns the map animations off under reduced motion, on otherwise', () => {
  const on = fake()
  createLockedMap(on.L as never, document.createElement('div'))
  expect(on.L.map).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ zoomAnimation: true, fadeAnimation: true, markerZoomAnimation: true })
  )
  const real = window.matchMedia
  window.matchMedia = ((q: string) => ({ matches: true, media: q })) as never
  const off = fake()
  createLockedMap(off.L as never, document.createElement('div'))
  window.matchMedia = real
  expect(off.L.map).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ zoomAnimation: false, fadeAnimation: false, markerZoomAnimation: false })
  )
})
