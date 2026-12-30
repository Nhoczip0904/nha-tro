import { act, render, screen } from '@testing-library/react'
import type { Branch } from '@/lib/branch-store'
import { BranchMap } from './BranchMap'

const lf = vi.hoisted(() => {
  const state = {
    handlers: {} as Record<string, () => void>,
    markers: [] as {
      ll: [number, number]
      opts: Record<string, unknown>
      on: ReturnType<typeof vi.fn>
      el: HTMLElement
      at: { lat: number; lng: number }
      setLatLng: ReturnType<typeof vi.fn>
      remove: ReturnType<typeof vi.fn>
    }[],
    map: null as null | Record<string, ReturnType<typeof vi.fn>>
  }
  const tiles: { addTo: () => unknown; on: (e: string, f: () => void) => void } = {
    addTo: () => tiles,
    on: (e, f) => {
      state.handlers[e] = f
    }
  }
  const L = {
    map: vi.fn(() => {
      state.map = {
        setMinZoom: vi.fn(),
        getBoundsZoom: vi.fn(() => 6),
        fitBounds: vi.fn(),
        invalidateSize: vi.fn(),
        setView: vi.fn(),
        panTo: vi.fn(),
        flyTo: vi.fn(),
        getZoom: vi.fn(() => 10),
        getBounds: vi.fn(() => ({ contains: () => true })),
        on: vi.fn(),
        remove: vi.fn()
      }
      return state.map
    }),
    tileLayer: () => tiles,
    layerGroup: () => ({ addTo: () => ({ remove: vi.fn(), addLayer: vi.fn() }) }),
    divIcon: (o: unknown) => o,
    latLngBounds: (x: unknown) => x,
    marker: vi.fn((ll: [number, number], opts: { icon: { html: HTMLElement } }) => {
      const el = document.createElement('div')
      el.className = 'leaflet-interactive'
      el.append(opts.icon.html)
      const m = {
        ll,
        opts,
        el,
        at: { lat: ll[0], lng: ll[1] },
        on: vi.fn(),
        addTo: () => m,
        getElement: () => el,
        setZIndexOffset: vi.fn(),
        setLatLng: vi.fn(),
        remove: vi.fn(),
        getLatLng: () => m.at
      }
      state.markers.push(m)
      return m
    })
  }
  return { state, L }
})
vi.mock('leaflet', () => ({ default: lf.L }))
vi.mock('leaflet/dist/leaflet.css', () => ({}))

const b = (id: number, lat: number | null): Branch => ({
  id,
  name: `B${id}`,
  address: null,
  position: id,
  rooms: 1,
  latitude: lat,
  longitude: lat === null ? null : 106,
  color: 'cyan'
})
const props = { hotId: null, follow: false, onHover: () => {}, onPick: () => {} }
const ready = () => vi.waitFor(() => expect(lf.state.map).not.toBeNull())

beforeEach(() => {
  lf.state.markers.length = 0
  lf.state.map = null
  lf.L.marker.mockClear()
})

it('shows the hint when no branch has a position', async () => {
  render(<BranchMap {...props} branches={[b(1, null)]} />)
  expect(screen.getByText('Chưa đặt vị trí chi nhánh nào. Thêm hoặc sửa chi nhánh để đặt.')).toBeInTheDocument()
})

it('does not rebuild the pins on a re-render, a hover or a new array with the same positions', async () => {
  const list = [b(1, 10), b(2, 11)]
  const { rerender } = render(<BranchMap {...props} branches={list} />)
  await vi.waitFor(() => expect(lf.L.marker).toHaveBeenCalledTimes(2))
  rerender(<BranchMap {...props} branches={[...list]} hotId={2} />)
  rerender(<BranchMap {...props} branches={[...list]} hotId={1} follow />)
  expect(lf.L.marker).toHaveBeenCalledTimes(2)
  expect(lf.state.markers[0]!.opts).toMatchObject({ keyboard: false })
  rerender(<BranchMap {...props} branches={[...list, b(3, 12)]} />)
  await vi.waitFor(() => expect(lf.L.marker).toHaveBeenCalledTimes(5))
})

it('moves the map only for a hover that comes from the list, and never with flyTo', async () => {
  const list = [b(1, 10)]
  const { rerender } = render(<BranchMap {...props} branches={list} />)
  await vi.waitFor(() => expect(lf.L.marker).toHaveBeenCalled())
  const map = lf.state.map!
  map.setView!.mockClear()
  rerender(<BranchMap {...props} branches={list} hotId={1} />)
  expect(map.setView).not.toHaveBeenCalled()
  rerender(<BranchMap {...props} branches={list} hotId={null} />)
  rerender(<BranchMap {...props} branches={list} hotId={1} follow />)
  expect(map.setView).toHaveBeenCalledWith(expect.anything(), 13, { animate: true })
  expect(map.flyTo).not.toHaveBeenCalled()
})

it('one failed tile does not cover a map that has loaded tiles; all failing does', async () => {
  render(<BranchMap {...props} branches={[b(1, 10)]} />)
  await ready()
  act(() => lf.state.handlers.tileerror!())
  expect(screen.getByText('Không tải được bản đồ')).toBeInTheDocument()
  act(() => lf.state.handlers.tileload!())
  expect(screen.queryByText('Không tải được bản đồ')).toBeNull()
  act(() => lf.state.handlers.tileerror!())
  expect(screen.queryByText('Không tải được bản đồ')).toBeNull()
})

it('removes the map on unmount', async () => {
  const { unmount } = render(<BranchMap {...props} branches={[b(1, 10)]} />)
  await ready()
  const map = lf.state.map!
  unmount()
  expect(map.remove).toHaveBeenCalled()
})

describe('placing a pin for the form', () => {
  const draft = (o: object = {}) => ({
    id: null,
    name: '',
    color: 'cyan' as const,
    pos: null,
    focus: 0,
    onPick: vi.fn(),
    ...o
  })
  const click = (lat: number, lng: number) => {
    const on = lf.state.map!.on!.mock.calls.find((c) => c[0] === 'click')![1] as (e: unknown) => void
    on({ latlng: { lat, lng } })
  }
  const chip = (i: number) => lf.state.markers[i]!.el.querySelector('.pin-chip')!.textContent

  it('a click places, rounded, and only inside the mainland box; nothing without the form', async () => {
    const d = draft()
    const { rerender } = render(<BranchMap {...props} branches={[]} draft={d} />)
    await ready()
    click(10.7768904321, 106.7009801234)
    click(16, 112)
    expect(d.onPick.mock.calls).toEqual([[{ latitude: 10.77689, longitude: 106.70098 }]])
    rerender(<BranchMap {...props} branches={[]} draft={null} />)
    click(10, 106)
    expect(d.onPick).toHaveBeenCalledTimes(1)
  })

  it('the hint follows the pin and the empty overlay is out of the way', async () => {
    const { rerender } = render(<BranchMap {...props} branches={[]} draft={draft()} />)
    expect(screen.getByText('Bấm lên bản đồ để đặt vị trí')).toBeInTheDocument()
    expect(screen.queryByText(/Chưa đặt vị trí chi nhánh nào/)).toBeNull()
    rerender(<BranchMap {...props} branches={[]} draft={draft({ pos: { latitude: 10, longitude: 106 } })} />)
    expect(screen.getByText('Bấm chỗ khác hoặc kéo ghim để đổi')).toBeInTheDocument()
  })

  it('one draggable pin with the typed name; dragging moves it, outside the box snaps back', async () => {
    const d = draft({ pos: { latitude: 10, longitude: 106 } })
    const { rerender } = render(<BranchMap {...props} branches={[]} draft={d} />)
    await vi.waitFor(() => expect(lf.state.markers).toHaveLength(1))
    const m = lf.state.markers[0]!
    expect(m.opts).toMatchObject({ draggable: true })
    expect(chip(0)).toBe('Chi nhánh mới')
    rerender(<BranchMap {...props} branches={[]} draft={{ ...d, name: 'Kho' }} />)
    expect(chip(0)).toBe('Kho')
    expect(lf.state.markers).toHaveLength(1)
    const dragend = m.on.mock.calls.find((c) => c[0] === 'dragend')![1] as () => void
    m.at = { lat: 11.1234567, lng: 106.5 }
    dragend()
    expect(d.onPick).toHaveBeenCalledWith({ latitude: 11.123457, longitude: 106.5 })
    m.at = { lat: 16, lng: 112 }
    m.setLatLng.mockClear()
    dragend()
    expect(d.onPick).toHaveBeenCalledTimes(1)
    expect(m.setLatLng).toHaveBeenCalledWith([10, 106])
    rerender(<BranchMap {...props} branches={[]} draft={null} />)
    expect(m.remove).toHaveBeenCalled()
  })

  it('other pins fade and stop taking clicks, the edited one is hidden, and they are not rebuilt', async () => {
    const list = [b(1, 10), b(2, 11)]
    const { rerender } = render(<BranchMap {...props} branches={list} />)
    await vi.waitFor(() => expect(lf.state.markers).toHaveLength(2))
    const [one, two] = lf.state.markers
    rerender(<BranchMap {...props} branches={list} draft={draft({ id: 2 })} />)
    expect(one!.el).toHaveClass('opacity-45')
    expect(one!.el).not.toHaveClass('leaflet-interactive')
    expect(two!.el).not.toBeVisible()
    expect(lf.L.marker).toHaveBeenCalledTimes(2)
    rerender(<BranchMap {...props} branches={list} draft={null} />)
    expect(one!.el).toHaveClass('leaflet-interactive')
    expect(one!.el).not.toHaveClass('opacity-45')
    expect(two!.el.style.display).toBe('')
  })

  it('a new search answer zooms there', async () => {
    const pos = { latitude: 10, longitude: 106 }
    const { rerender } = render(<BranchMap {...props} branches={[]} draft={draft()} />)
    await ready()
    rerender(<BranchMap {...props} branches={[]} draft={draft({ pos, focus: 1 })} />)
    expect(lf.state.map!.setView).toHaveBeenCalledWith([10, 106], 17, { animate: true })
  })
})

it('the form: a changed list leaves the view alone; closing shows all branches again', async () => {
  const draft = { id: null, name: '', color: 'cyan' as const, pos: null, focus: 0, onPick: () => {} }
  const { rerender } = render(<BranchMap {...props} branches={[b(1, 10)]} />)
  await vi.waitFor(() => expect(lf.L.marker).toHaveBeenCalled())
  const map = lf.state.map!
  map.fitBounds!.mockClear()
  rerender(<BranchMap {...props} branches={[b(1, 10)]} draft={draft} />)
  rerender(<BranchMap {...props} branches={[b(1, 10), b(2, 11)]} draft={draft} />)
  expect(map.fitBounds).not.toHaveBeenCalled()
  rerender(<BranchMap {...props} branches={[b(1, 10), b(2, 11)]} draft={null} />)
  expect(map.fitBounds).toHaveBeenCalledTimes(1)
  expect(map.fitBounds).toHaveBeenCalledWith(
    [
      [10, 106],
      [11, 106]
    ],
    expect.objectContaining({ maxZoom: 15 })
  )
})

it('a pin wears its branch colour and is redrawn when the colour changes', async () => {
  const { rerender } = render(<BranchMap {...props} branches={[{ ...b(1, 10), color: 'pink' }]} />)
  await vi.waitFor(() => expect(lf.L.marker).toHaveBeenCalledTimes(1))
  expect(lf.state.markers[0]!.el.querySelector('.pin')).toHaveClass('tone-pink')
  rerender(<BranchMap {...props} branches={[{ ...b(1, 10), color: 'sand' }]} />)
  expect(lf.L.marker).toHaveBeenCalledTimes(2)
  expect(lf.state.markers[1]!.el.querySelector('.pin')).toHaveClass('tone-sand')
})

it('the draft pin takes the colour picked in the form, at once, and looks hot', async () => {
  const d = { id: null, name: '', pos: { latitude: 10, longitude: 106 }, focus: 0, onPick: () => {} }
  const { rerender } = render(<BranchMap {...props} branches={[]} draft={{ ...d, color: 'mint' }} />)
  await vi.waitFor(() => expect(lf.state.markers).toHaveLength(1))
  const pin = lf.state.markers[0]!.el.querySelector('.pin')!
  expect(pin).toHaveClass('tone-mint', 'hot')
  rerender(<BranchMap {...props} branches={[]} draft={{ ...d, color: 'gray' }} />)
  expect(pin).toHaveClass('tone-gray', 'hot')
  expect(pin).not.toHaveClass('tone-mint')
  expect(lf.state.markers).toHaveLength(1)
})
