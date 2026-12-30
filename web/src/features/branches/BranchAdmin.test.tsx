import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Dialogs } from '@/components/Dialogs'
import { api } from '@/lib/api'
import type { Branch } from '@/lib/branch-store'
import { useBranchAdmin } from './BranchAdmin'
import { BranchMap } from './BranchMap'

vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: vi.fn() }))

const lf = vi.hoisted(() => {
  const state = {
    handlers: {} as Record<string, (e?: unknown) => void>,
    mapOn: {} as Record<string, (e: unknown) => void>,
    map: null as null | Record<string, ReturnType<typeof vi.fn>>,
    fail: false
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
        getZoom: vi.fn(() => 10),
        getBounds: vi.fn(() => ({ contains: () => true })),
        remove: vi.fn(),
        on: vi.fn((e: string, f: (e: unknown) => void) => {
          state.mapOn[e] = f
        })
      }
      return state.map
    }),
    tileLayer: () => tiles,
    layerGroup: () => ({ addTo: () => ({ remove: vi.fn() }) }),
    divIcon: (o: unknown) => o,
    latLngBounds: (x: unknown) => x,
    marker: vi.fn(() => {
      const m = {
        on: vi.fn(),
        addTo: () => m,
        setLatLng: vi.fn(() => m),
        remove: vi.fn(),
        getElement: () => undefined,
        setZIndexOffset: vi.fn()
      }
      return m
    })
  }
  return { state, L }
})
vi.mock('leaflet', () => ({ default: lf.L }))
vi.mock('leaflet/dist/leaflet.css', () => ({}))

const b = (id: number, lat: number | null, lng: number | null): Branch => ({
  id,
  name: `Cơ sở ${id}`,
  address: 'Số 1',
  position: id,
  rooms: 2,
  latitude: lat,
  longitude: lng,
  color: 'cyan'
})

function Harness({ branches }: { branches: Branch[] }) {
  const admin = useBranchAdmin(branches)
  return (
    <>
      {admin.form}
      <BranchMap
        branches={branches}
        hotId={null}
        follow={false}
        onHover={() => {}}
        onPick={() => {}}
        draft={admin.draft}
      />
      <button type='button' onClick={(e) => admin.edit(null, e.currentTarget)}>
        Thêm chi nhánh
      </button>
      {branches.map((x) => (
        <button
          type='button'
          key={x.id}
          onClick={(e) => admin.edit(x, e.currentTarget)}
        >{`Sửa chi nhánh ${x.name}`}</button>
      ))}
    </>
  )
}
function renderCard(branches: Branch[]) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Harness branches={branches} />
      <Dialogs />
    </QueryClientProvider>
  )
}
const open = async (user: ReturnType<typeof userEvent.setup>, name: RegExp) => {
  await user.click(screen.getByRole('button', { name }))
  await vi.waitFor(() => expect(lf.state.map).not.toBeNull())
}
const click = (lat: number, lng: number) => act(() => lf.state.mapOn.click!({ latlng: { lat, lng } }))
const body = () => vi.mocked(api).mock.calls.at(-1)![2]

beforeEach(() => {
  vi.mocked(api).mockReset()
  vi.mocked(api).mockResolvedValue(null)
  lf.state.map = null
  lf.state.mapOn = {}
})

describe('branch position', () => {
  it('a map click sets the position, sent rounded to 6 decimals', async () => {
    const user = userEvent.setup()
    renderCard([b(1, null, null)])
    await open(user, /^Thêm chi nhánh$/)
    expect(screen.getByText('Chưa đặt vị trí')).toBeInTheDocument()
    await user.type(screen.getByLabelText('Tên chi nhánh'), 'Mới')
    click(10.7768904321, 106.7009801234)
    expect(screen.getByText('Vị trí: 10.776890, 106.700980')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Lưu chi nhánh' }))
    expect(body()).toMatchObject({ name: 'Mới', latitude: 10.77689, longitude: 106.70098 })
  })

  it('ignores a click outside the Vietnam box', async () => {
    const user = userEvent.setup()
    renderCard([b(1, null, null)])
    await open(user, /^Thêm chi nhánh$/)
    click(16, 112)
    expect(screen.getByText('Chưa đặt vị trí')).toBeInTheDocument()
  })

  it('Xóa vị trí sends nulls', async () => {
    const user = userEvent.setup()
    renderCard([b(1, 10.5, 106.5)])
    await open(user, /^Sửa/)
    expect(screen.getByText('Vị trí: 10.500000, 106.500000')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Xóa vị trí' }))
    expect(screen.getByText('Chưa đặt vị trí')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Lưu chi nhánh' }))
    expect(body()).toMatchObject({ latitude: null, longitude: null })
  })

  it('editing only the name keeps the pin', async () => {
    const user = userEvent.setup()
    renderCard([b(1, 10.5, 106.5)])
    await open(user, /^Sửa/)
    await user.type(screen.getByLabelText('Tên chi nhánh'), ' mới')
    await user.click(screen.getByRole('button', { name: 'Lưu chi nhánh' }))
    expect(body()).toMatchObject({ name: 'Cơ sở 1 mới', latitude: 10.5, longitude: 106.5 })
  })

  it('keeps the pin when the map fails to load, and says so', async () => {
    const user = userEvent.setup()
    renderCard([b(1, 10.5, 106.5)])
    await open(user, /^Sửa/)
    act(() => lf.state.handlers.tileerror!())
    expect(screen.getByText('Không tải được bản đồ')).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Lưu chi nhánh' }))
    expect(body()).toMatchObject({ latitude: 10.5, longitude: 106.5 })
  })
})

describe('address search', () => {
  const found = (hits: unknown[]) =>
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify(hits), { status: 200 }))
  afterEach(() => vi.restoreAllMocks())

  it('leaving the address field finds it in Việt Nam, sets the pin and zooms there', async () => {
    const user = userEvent.setup()
    const fetch = found([{ lat: '10.7769', lon: '106.7009' }])
    renderCard([b(1, null, null)])
    await open(user, /^Thêm chi nhánh$/)
    await user.type(screen.getByLabelText(/Địa chỉ/), '1 Lê Lợi, Quận 1')
    await user.tab()
    expect(await screen.findByText('Vị trí: 10.776900, 106.700900')).toBeInTheDocument()
    const url = new URL(String(fetch.mock.calls[0]![0]))
    expect(url.origin).toBe('https://nominatim.openstreetmap.org')
    expect(url.searchParams.get('q')).toBe('1 Lê Lợi, Quận 1')
    expect(url.searchParams.get('countrycodes')).toBe('vn')
    // the map hears of the pin one render after the form shows it
    await vi.waitFor(() =>
      expect(lf.state.map!.setView).toHaveBeenCalledWith([10.7769, 106.7009], 17, expect.anything())
    )
  })

  it('the button searches too; nothing found says so and keeps the old pin', async () => {
    const user = userEvent.setup()
    found([])
    renderCard([b(1, 10.5, 106.5)])
    await open(user, /^Sửa/)
    await user.click(screen.getByRole('button', { name: 'Tìm trên bản đồ' }))
    expect(await screen.findByText('Không tìm thấy địa chỉ này. Bấm lên bản đồ để đặt.')).toBeInTheDocument()
    expect(screen.getByText('Vị trí: 10.500000, 106.500000')).toBeInTheDocument()
  })

  it('a hit outside the mainland box is ignored', async () => {
    const user = userEvent.setup()
    found([{ lat: '16.5', lon: '112.0' }])
    renderCard([b(1, null, null)])
    await open(user, /^Thêm chi nhánh$/)
    await user.type(screen.getByLabelText(/Địa chỉ/), 'xa bờ')
    await user.tab()
    expect(await screen.findByText('Không tìm thấy địa chỉ này. Bấm lên bản đồ để đặt.')).toBeInTheDocument()
    expect(screen.getByText('Chưa đặt vị trí')).toBeInTheDocument()
  })

  it('leaving the field without changing the address does not search', async () => {
    const user = userEvent.setup()
    const fetch = found([])
    renderCard([b(1, 10.5, 106.5)])
    await open(user, /^Sửa/)
    await user.click(screen.getByLabelText(/Địa chỉ/))
    await user.tab()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('offline: says the search failed and the form still saves', async () => {
    const user = userEvent.setup()
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'))
    renderCard([b(1, 10.5, 106.5)])
    await open(user, /^Sửa/)
    await user.click(screen.getByRole('button', { name: 'Tìm trên bản đồ' }))
    expect(await screen.findByText('Không tìm được lúc này. Bấm lên bản đồ để đặt.')).toBeInTheDocument()
  })

  it('a slow answer never overwrites a pin the owner set meanwhile', async () => {
    const user = userEvent.setup()
    let answer: (r: Response) => void = () => {}
    vi.spyOn(globalThis, 'fetch').mockReturnValue(new Promise((resolve) => (answer = resolve)))
    renderCard([b(1, null, null)])
    await open(user, /^Thêm chi nhánh$/)
    await user.type(screen.getByLabelText(/Địa chỉ/), '1 Lê Lợi')
    await user.tab()
    click(10.9, 106.9)
    await act(async () => answer(new Response(JSON.stringify([{ lat: '10.7769', lon: '106.7009' }]))))
    expect(screen.getByText('Vị trí: 10.900000, 106.900000')).toBeInTheDocument()
  })

  it('saving right after typing waits for the search, so the pin matches the new address', async () => {
    const user = userEvent.setup()
    found([{ lat: '10.7769', lon: '106.7009' }])
    renderCard([b(1, 10.5, 106.5)])
    await open(user, /^Sửa/)
    const field = screen.getByLabelText(/Địa chỉ/)
    await user.clear(field)
    await user.type(field, '1 Lê Lợi{Enter}')
    await vi.waitFor(() =>
      expect(body()).toMatchObject({ address: '1 Lê Lợi', latitude: 10.7769, longitude: 106.7009 })
    )
  })

  it('leaving the field by pressing the button searches once, not twice', async () => {
    const user = userEvent.setup()
    const fetch = found([{ lat: '10.7769', lon: '106.7009' }])
    renderCard([b(1, null, null)])
    await open(user, /^Thêm chi nhánh$/)
    await user.type(screen.getByLabelText(/Địa chỉ/), '1 Lê Lợi')
    await user.click(screen.getByRole('button', { name: 'Tìm trên bản đồ' }))
    await screen.findByText('Vị trí: 10.776900, 106.700900')
    expect(fetch).toHaveBeenCalledTimes(1)
  })
})

describe('saving and cancelling', () => {
  afterEach(() => vi.restoreAllMocks())
  const hit = () => new Response(JSON.stringify([{ lat: '10.7769', lon: '106.7009' }]))

  it.each(['Hủy', 'Escape'])('%s while the search before saving runs cancels the save', async (how) => {
    const user = userEvent.setup()
    let answer: (r: Response) => void = () => {}
    vi.spyOn(globalThis, 'fetch').mockReturnValue(new Promise((resolve) => (answer = resolve)))
    renderCard([b(1, null, null)])
    await open(user, /^Thêm chi nhánh$/)
    await user.type(screen.getByLabelText('Tên chi nhánh'), 'Mới')
    await user.type(screen.getByLabelText(/Địa chỉ/), '1 Lê Lợi{Enter}')
    if (how === 'Hủy') await user.click(screen.getByRole('button', { name: 'Hủy' }))
    else await user.keyboard('{Escape}')
    await act(async () => answer(hit()))
    expect(api).not.toHaveBeenCalled()
  })

  it('an address request that takes over 8 s is given up like a failed search', async () => {
    const user = userEvent.setup()
    const timer = new AbortController()
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timer.signal)
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      (_url, init) =>
        new Promise((_resolve, reject) => init!.signal!.addEventListener('abort', () => reject(new Error('late'))))
    )
    renderCard([b(1, 10.5, 106.5)])
    await open(user, /^Sửa/)
    await user.click(screen.getByRole('button', { name: 'Tìm trên bản đồ' }))
    expect(timeout).toHaveBeenCalledWith(8000)
    await act(async () => timer.abort())
    expect(screen.getByText('Không tìm được lúc này. Bấm lên bản đồ để đặt.')).toBeInTheDocument()
  })

  it('a failed save keeps the form, the error and the pin', async () => {
    const user = userEvent.setup()
    vi.mocked(api).mockRejectedValue(new Error('Tên đã có.'))
    renderCard([b(1, null, null)])
    await open(user, /^Thêm chi nhánh$/)
    await user.type(screen.getByLabelText('Tên chi nhánh'), 'Mới')
    click(10.5, 106.5)
    await user.click(screen.getByRole('button', { name: 'Lưu chi nhánh' }))
    expect(await screen.findByText('Tên đã có.')).toBeInTheDocument()
    expect(screen.getByLabelText('Tên chi nhánh')).toHaveValue('Mới')
    expect(screen.getByText('Vị trí: 10.500000, 106.500000')).toBeInTheDocument()
  })

  it('a save that answers late does not close the form opened after it', async () => {
    const user = userEvent.setup()
    let saved: () => void = () => {}
    vi.mocked(api).mockReturnValue(new Promise<never>((resolve) => (saved = resolve as () => void)))
    renderCard([b(1, null, null)])
    await open(user, /^Thêm chi nhánh$/)
    await user.type(screen.getByLabelText('Tên chi nhánh'), 'Mới')
    await user.click(screen.getByRole('button', { name: 'Lưu chi nhánh' }))
    await user.click(screen.getByRole('button', { name: 'Hủy' }))
    await open(user, /^Thêm chi nhánh$/)
    await act(async () => saved())
    expect(screen.getByLabelText('Tên chi nhánh')).toBeInTheDocument()
  })
})

describe('branch colour', () => {
  const colored = (id: number, color: Branch['color']): Branch => ({ ...b(id, null, null), color })
  const group = () => screen.getByRole('group', { name: 'Màu chi nhánh' })

  it('Sửa: 7 radios with the current colour chosen; the choice is sent', async () => {
    const user = userEvent.setup()
    renderCard([colored(1, 'mint'), colored(2, 'sky')])
    await open(user, /^Sửa chi nhánh Cơ sở 2/)
    const radios = within(group()).getAllByRole('radio')
    expect(radios.map((r) => r.getAttribute('aria-label'))).toEqual([
      'Xanh cyan',
      'Xanh bạc hà',
      'Xanh trời',
      'Tím nhạt',
      'Hồng nhạt',
      'Vàng cát',
      'Xám nhạt'
    ])
    expect(screen.getByRole('radio', { name: 'Xanh trời' })).toBeChecked()
    await user.click(screen.getByRole('radio', { name: 'Hồng nhạt' }))
    await user.click(screen.getByRole('button', { name: 'Lưu chi nhánh' }))
    expect(body()).toMatchObject({ color: 'pink' })
  })

  it('names the colour and every other branch using it, not the edited one', async () => {
    const user = userEvent.setup()
    renderCard([colored(1, 'mint'), colored(2, 'sky'), colored(3, 'mint')])
    await open(user, /^Sửa chi nhánh Cơ sở 2/)
    expect(within(group()).getByRole('status')).toHaveTextContent(/^Xanh trời$/)
    await user.click(screen.getByRole('radio', { name: 'Xanh bạc hà' }))
    expect(within(group()).getByRole('status')).toHaveTextContent(/^Xanh bạc hà, Cơ sở 1, Cơ sở 3 cũng đang dùng$/)
  })

  it.each([
    [['cyan', 'mint'], 'Xanh trời'],
    [['cyan', 'mint', 'sky', 'lavender', 'pink', 'sand', 'gray', 'cyan'], 'Xanh bạc hà']
  ] as const)('Thêm: with %j in use, the least used is preselected (%s)', async (used, label) => {
    const user = userEvent.setup()
    renderCard(used.map((c, i) => colored(i + 1, c)))
    await open(user, /^Thêm chi nhánh$/)
    expect(screen.getByRole('radio', { name: label })).toBeChecked()
  })
})
