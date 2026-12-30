import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router'
import { closeOverlays, Dialogs } from '@/components/Dialogs'
import { api, ApiError } from '@/lib/api'
import { BRANCHES_KEY, useBranch } from '@/lib/branch-store'
import { RoomsPage } from './RoomsPage'

vi.mock('@/lib/api', async (orig) => ({ ...(await orig<typeof import('@/lib/api')>()), api: vi.fn() }))
const mockApi = vi.mocked(api)
afterEach(() => {
  act(closeOverlays) // the overlay store outlives a test
  vi.restoreAllMocks()
})
const closeAndReset = () => cleanup()

const tenant = (id: number, name: string, isMain = false, phone: string | null = null) => ({ id, name, phone, isMain })
const room = (id: number, name: string, floor: number, extra: object = {}) => ({
  id,
  branchId: 1,
  name,
  floor,
  monthlyRent: 2_500_000,
  initialElectric: 0,
  initialWater: 0,
  isActive: true,
  tenantName: null,
  hasInvoices: false,
  fees: [{ feeId: 1, name: 'Rác', amount: 20000 }],
  tenants: [],
  ...extra
})
const rooms = [
  room(1, 'P101', 1, { tenants: [tenant(1, 'An', true, '0901'), tenant(2, 'Bình')] }),
  room(2, 'T1', 0),
  room(3, 'P102', 1, { isActive: false, fees: [] })
]
const items = [
  { id: 1, name: 'Rác', amount: 20000 },
  { id: 2, name: 'Internet', amount: 100000 }
]

let data: object[] = rooms
let settings = { electricPrice: 3500, waterPrice: 15000, waterMode: 'meter' }
beforeEach(() => {
  data = rooms
  settings = { electricPrice: 3500, waterPrice: 15000, waterMode: 'meter' }
  useBranch.setState({ branchId: 1 })
})

function routes(path: string) {
  if (path.startsWith('/incidents')) return []
  if (path === '/rooms?branchId=1' || path === '/rooms') return data
  if (path === '/fees?branchId=1') return items
  if (path === '/settings?branchId=1') return settings
  return null
}

const setup = async (phone = false) => {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (q) => ({ matches: phone, media: q, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
  )
  mockApi.mockReset()
  mockApi.mockImplementation(async (method, path) => (method === 'GET' ? routes(path) : { id: 9 }) as never)
  const root = createRootRoute()
  const index = createRoute({ getParentRoute: () => root, path: '/', component: () => <RoomsPage /> })
  const router = createRouter({ routeTree: root.addChildren([index]), history: createMemoryHistory() })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
      <Dialogs />
    </QueryClientProvider>
  )
  await screen.findByRole('heading', { level: 2, name: 'Trệt' })
}

const editName = async (name: string) => {
  await userEvent.click(screen.getByRole('button', { name: new RegExp(`^Sửa\\s*phòng ${name}$`) }))
  const dlg = within(document.querySelector<HTMLElement>('#modal')!)
  return { dlg, input: dlg.getByLabelText<HTMLInputElement>('Tên phòng') }
}

it('a room name over 30 characters is refused', async () => {
  await setup()
  const { dlg, input } = await editName('P101')
  await userEvent.clear(input)
  await userEvent.type(input, 'a'.repeat(31))
  expect(input.validationMessage).toBe('Tên phòng tối đa 30 ký tự.')
  await userEvent.click(dlg.getByRole('button', { name: 'Lưu phòng' }))
  expect(mockApi.mock.calls.some(([method]) => method === 'PUT')).toBe(false)
  await userEvent.type(input, '{Backspace}  ') // 30 once trimmed
  expect(input.validationMessage).toBe('')
})

it('an unchanged longer name does not block other edits', async () => {
  const long = 'x'.repeat(40)
  data = [room(1, long, 0)]
  await setup()
  const { dlg, input } = await editName(long)
  expect(input.validationMessage).toBe('')
  await userEvent.click(dlg.getByRole('button', { name: 'Lưu phòng' }))
  await waitFor(() => expect(mockApi.mock.calls.some(([method]) => method === 'PUT')).toBe(true))
})

it('the table keeps the full name of a cut one reachable', async () => {
  await setup()
  expect(screen.getByTitle('P101')).toHaveClass('truncate')
})

it('has no summary band of room counts', async () => {
  await setup()
  expect(screen.queryByText(/phòng trống$/, { selector: 'p' })).toBeNull()
  expect(document.querySelector('.band-end')).toBeNull()
})

it('lists rooms by floor from the ground up, with tags and the vacant count', async () => {
  await setup()
  expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Trệt', 'Tầng 1'])
  const p101 = screen.getAllByText('P101')[0].closest<HTMLElement>('tr,li')!
  expect(within(p101).getByText('An và 1 người nữa')).toBeInTheDocument()
  expect(within(p101).getByText('Đang thuê')).toBeInTheDocument()
  expect(within(p101).getByText('1 khoản phí')).toBeInTheDocument()
  expect(
    within(screen.getAllByText('T1')[0].closest<HTMLElement>('tr,li')!).getByText('Phòng trống')
  ).toBeInTheDocument()
  expect(
    within(screen.getAllByText('P102')[0].closest<HTMLElement>('tr,li')!).getByText('Ngừng cho thuê')
  ).toBeInTheDocument()
  expect(within(p101).getByRole('link', { name: /Lịch sử\s*phòng P101/ })).toHaveAttribute('href', '#/phong/1')
})

it('desktop: each floor is a table; phone: cards, same facts', async () => {
  await setup()
  expect(screen.getAllByRole('table')).toHaveLength(2)
  expect(within(screen.getAllByRole('table')[1]).getAllByRole('row')).toHaveLength(1 + 2) // header + P101 + P102
  closeAndReset()
  await setup(true)
  expect(screen.queryByRole('table')).toBeNull()
  const p101 = screen.getAllByText('P101')[0].closest('li')!
  expect(within(p101).getByText('An và 1 người nữa')).toBeInTheDocument()
  await userEvent.click(within(p101).getByRole('button', { name: 'Người thuê và phí phòng P101' }))
  expect(within(p101).getByText('đứng tên')).toBeVisible()
})

it('the details panel opens with the toggle button', async () => {
  await setup()
  const btn = screen.getByRole('button', { name: 'Người thuê và phí phòng P101' })
  expect(btn).toHaveAttribute('aria-expanded', 'false')
  await userEvent.click(btn)
  expect(btn).toHaveAttribute('aria-expanded', 'true')
  const panel = document.getElementById('more-1')!
  expect(panel).toBeVisible()
  expect(within(panel).getByText('đứng tên')).toBeInTheDocument()
  expect(within(panel).getByText('Chưa có SĐT')).toBeInTheDocument()
})

it('"Thêm người thuê" in a room opens the real tenant form with that room picked', async () => {
  await setup()
  await userEvent.click(screen.getByRole('button', { name: 'Người thuê và phí phòng T1' }))
  await userEvent.click(within(document.getElementById('more-2')!).getByRole('button', { name: /Thêm người thuê/ }))
  const dlg = await screen.findByRole('dialog')
  expect(within(dlg).getByRole('heading', { name: 'Thêm người thuê' })).toBeInTheDocument()
  expect(within(dlg).getByLabelText('Phòng')).toHaveValue('2')
  expect(location.hash).not.toBe('#/nguoi-thue')
})

it('adding a tenant from a room reads the list once; a failed read says the save worked', async () => {
  await setup()
  await userEvent.click(screen.getByRole('button', { name: 'Người thuê và phí phòng T1' }))
  await userEvent.click(within(document.getElementById('more-2')!).getByRole('button', { name: /Thêm người thuê/ }))
  const dlg = await screen.findByRole('dialog')
  await userEvent.type(within(dlg).getByLabelText('Họ tên'), 'Cường')
  mockApi.mockClear()
  mockApi.mockImplementation(async (method, path) => {
    if (method === 'GET' && path === '/rooms?branchId=1') throw new Error('mất mạng')
    return { id: 9 } as never
  })
  await userEvent.click(within(dlg).getByRole('button', { name: /^Lưu/ }))
  expect(await screen.findByText(/Đã lưu nhưng chưa tải lại được danh sách\. mất mạng/)).toBeInTheDocument()
  expect(mockApi.mock.calls.filter((c) => c[1] === '/rooms?branchId=1' && c[0] === 'GET')).toHaveLength(1)
})

it('adding a room: the floor follows the name, fees are sent per room, the list is read again', async () => {
  await setup()
  await userEvent.click(screen.getByRole('button', { name: 'Thêm phòng' }))
  const dlg = await screen.findByRole('dialog')
  await userEvent.type(within(dlg).getByLabelText('Tên phòng'), 'P203')
  expect(within(dlg).getByLabelText('Tầng')).toHaveValue('2')
  const rent = within(dlg).getByLabelText('Tiền thuê mỗi tháng (đ)')
  await userEvent.clear(rent)
  await userEvent.type(rent, '3000000')
  await userEvent.click(within(dlg).getByRole('switch', { name: 'Internet' }))
  await userEvent.click(within(dlg).getByRole('button', { name: 'Lưu phòng' }))
  expect(mockApi).toHaveBeenCalledWith('POST', '/rooms?branchId=1', {
    name: 'P203',
    floor: 2,
    fees: [
      { feeId: 1, on: true, amount: null },
      { feeId: 2, on: false, amount: null }
    ],
    monthlyRent: 3_000_000,
    initialElectric: 0,
    initialWater: 0,
    waterMode: null,
    waterPrice: null,
    waterStart: null,
    isActive: true
  })
  await vi.waitFor(() =>
    expect(mockApi.mock.calls.filter((c) => c[1] === '/rooms?branchId=1' && c[0] === 'GET')).toHaveLength(2)
  )
})

it('a server refusal stays in the form as an alert', async () => {
  await setup()
  await userEvent.click(screen.getByRole('button', { name: 'Thêm phòng' }))
  const dlg = await screen.findByRole('dialog')
  mockApi.mockRejectedValueOnce(new Error('Đã có phòng tên này.'))
  await userEvent.type(within(dlg).getByLabelText('Tên phòng'), 'P101')
  await userEvent.click(within(dlg).getByRole('button', { name: 'Lưu phòng' }))
  expect(await within(dlg).findByText('Đã có phòng tên này.')).toHaveAttribute('role', 'alert')
  expect(dlg).toBeInTheDocument()
})

it('editing a room starts from its own values and sends a changed fee amount', async () => {
  await setup()
  await userEvent.click(screen.getByRole('button', { name: /^Sửa\s*phòng P101$/ }))
  const dlg = await screen.findByRole('dialog')
  expect(within(dlg).getByRole('heading', { name: 'Sửa phòng P101' })).toBeInTheDocument()
  expect(within(dlg).getByLabelText('Tên phòng')).toHaveValue('P101')
  expect(within(dlg).getByLabelText('Tiền thuê mỗi tháng (đ)')).toHaveValue('2.500.000')
  const rac = within(dlg).getByLabelText('Mức phí Rác, phòng này')
  await userEvent.clear(rac)
  await userEvent.type(rac, '30000')
  await userEvent.click(within(dlg).getByRole('button', { name: 'Lưu phòng' }))
  expect(mockApi).toHaveBeenCalledWith(
    'PUT',
    '/rooms/1',
    expect.objectContaining({
      fees: [
        { feeId: 1, on: true, amount: 30000 },
        { feeId: 2, on: false, amount: null }
      ]
    })
  )
})

it('"Trả cả phòng" is on rooms with people only and opens the room move-out form', async () => {
  await setup()
  const rowOf = (n: string) => screen.getAllByText(n)[0].closest<HTMLElement>('tr,li')!
  expect(within(rowOf('T1')).queryByRole('button', { name: /Trả cả phòng/ })).not.toBeInTheDocument()
  const btn = within(rowOf('P101')).getByRole('button', { name: /Trả cả phòng/ })
  await userEvent.click(btn)
  const dlg = within(document.querySelector<HTMLElement>('#modal')!)
  expect(dlg.getByText('An')).toBeInTheDocument()
  expect(dlg.getByText('Bình')).toBeInTheDocument()
  expect(dlg.getByRole('button', { name: 'Trả cả phòng' })).toBeInTheDocument()
})

it('after the whole room moved out, the "Trả cả phòng" button is gone and focus lands on that room\'s Sửa', async () => {
  const saved = rooms[0]
  rooms[0] = room(1, 'P101', 1, { isActive: false, tenants: [tenant(1, 'An', true)] }) // inactive: no bill part
  try {
    await setup()
    mockApi.mockImplementation((async (method: string, path: string) => {
      if (method === 'POST') {
        rooms[0] = room(1, 'P101', 1, { isActive: false })
        return { tenants: [], closingInvoiceId: null }
      }
      return routes(path)
    }) as never)
    const rowOf = () => screen.getAllByText('P101')[0].closest<HTMLElement>('tr,li')!
    await userEvent.click(within(rowOf()).getByRole('button', { name: /Trả cả phòng/ }))
    const dlg = within(document.querySelector<HTMLElement>('#modal')!)
    await userEvent.click(dlg.getByRole('button', { name: 'Trả cả phòng' }))
    await waitFor(() => expect(within(rowOf()).queryByRole('button', { name: /Trả cả phòng/ })).toBeNull())
    await waitFor(() => expect(document.activeElement).toBe(within(rowOf()).getByRole('button', { name: /^Sửa/ })))
  } finally {
    rooms[0] = saved
  }
})

const two = [
  { id: 1, name: 'Nhà chính', address: null, position: 0, rooms: 1 },
  { id: 2, name: 'Cơ sở Hai', address: null, position: 1, rooms: 1 }
]
const setupTwo = async (state: { branchId: number | null; last: number }) => {
  useBranch.setState(state)
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (q) => ({ matches: false, media: q, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
  )
  mockApi.mockReset()
  mockApi.mockImplementation((async (m: string, path: string) => {
    if (path === '/branches') return two
    if (path === '/rooms?branchId=1') return [room(1, 'P101', 1)]
    if (path === '/rooms?branchId=2') return [room(2, 'P101', 1, { branchId: 2 })]
    if (path.startsWith('/fees?branchId=')) return items
    if (path.startsWith('/incidents')) return []
    return m === 'GET' ? null : { id: 9 }
  }) as never)
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  client.setQueryData(BRANCHES_KEY, two) // the Layout has loaded them before any page
  const root = createRootRoute()
  const index = createRoute({ getParentRoute: () => root, path: '/', component: () => <RoomsPage /> })
  const router = createRouter({ routeTree: root.addChildren([index]), history: createMemoryHistory() })
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
      <Dialogs />
    </QueryClientProvider>
  )
  return client
}

it('"Tất cả" in the store: one branch only (the last chosen), no branch headings, Thêm phòng enabled', async () => {
  await setupTwo({ branchId: null, last: 2 })
  expect(await screen.findByRole('heading', { level: 2, name: 'Tầng 1' })).toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: 'Nhà chính' })).toBeNull()
  expect(screen.queryByText('Chọn chi nhánh để thêm phòng.')).toBeNull()
  expect(screen.getByRole('button', { name: /Thêm phòng/ })).toBeEnabled()
  expect(mockApi).toHaveBeenCalledWith('GET', '/rooms?branchId=2')
  expect(mockApi).not.toHaveBeenCalledWith('GET', '/rooms')
  expect(mockApi).not.toHaveBeenCalledWith('GET', '/fees?branchId=1')
  expect(useBranch.getState().branchId).toBeNull() // derived, the store keeps "Tất cả" for Tổng quan
})

it('a room saved, deleted or switched on/off refreshes the branch list (its room counts)', async () => {
  const client = await setupTwo({ branchId: 1, last: 1 })
  const spy = vi.spyOn(client, 'invalidateQueries')
  await userEvent.click(await screen.findByRole('button', { name: 'Thêm phòng' }))
  const dlg = await screen.findByRole('dialog')
  await userEvent.type(within(dlg).getByLabelText('Tên phòng'), 'P203')
  await userEvent.click(within(dlg).getByRole('button', { name: 'Lưu phòng' }))
  await vi.waitFor(() => expect(spy).toHaveBeenCalledWith(expect.objectContaining({ queryKey: BRANCHES_KEY })))
})

it('a reload also reads the repairs again: a closing bill may have billed one', async () => {
  const client = await setupTwo({ branchId: 1, last: 1 })
  const spy = vi.spyOn(client, 'invalidateQueries')
  await userEvent.click(await screen.findByRole('button', { name: 'Thêm phòng' }))
  const dlg = await screen.findByRole('dialog')
  await userEvent.type(within(dlg).getByLabelText('Tên phòng'), 'P203')
  await userEvent.click(within(dlg).getByRole('button', { name: 'Lưu phòng' }))
  await vi.waitFor(() => expect(spy).toHaveBeenCalledWith({ queryKey: ['incidents'] }))
})

describe('search and filter', () => {
  const many = [
    room(1, 'P101', 1, { tenants: [tenant(1, 'Nguyễn Văn Ân', true, '0901 234 567')] }),
    room(2, 'P102', 1, { tenants: [{ ...tenant(2, 'Lê Bình', true, '0912345678'), idNumber: '079123456789' }] }),
    room(3, 'P201', 2),
    room(4, 'P202', 2, { isActive: false }),
    room(5, 'T1', 0)
  ]
  const box = () => screen.getByRole('searchbox', { name: 'Tìm phòng' })
  const names = () => [...document.querySelectorAll('.r-no')].map((e) => e.textContent)
  const headings = () => screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)
  beforeEach(() => {
    data = many
  })

  it('has the search box and the chips with counts, "Ngừng cho thuê" only when some exist', async () => {
    await setup()
    expect(box()).toHaveAttribute('placeholder', 'Tìm số phòng, tên hoặc SĐT người thuê')
    expect(
      within(screen.getByRole('group', { name: 'Trạng thái phòng' }))
        .getAllByRole('button')
        .map((t) => t.textContent)
    ).toEqual(['Tất cả5', 'Đang thuê2', 'Trống2', 'Ngừng cho thuê1'])
    closeAndReset()
    data = many.filter((r) => r.isActive)
    await setup()
    expect(screen.queryByRole('button', { name: /^Ngừng cho thuê/ })).toBeNull()
  })

  it('searches live by room, tenant name (no accents) and phone (spaces ignored), never the CCCD', async () => {
    await setup()
    await userEvent.type(box(), 'p20')
    expect(names()).toEqual(['P201', 'P202'])
    await userEvent.clear(box())
    await userEvent.type(box(), 'nguyen van an')
    expect(names()).toEqual(['P101'])
    await userEvent.clear(box())
    await userEvent.type(box(), '0912 345')
    expect(names()).toEqual(['P102'])
    await userEvent.clear(box())
    await userEvent.type(box(), '079123456789')
    expect(names()).toEqual([])
    expect(screen.getByText('Không có phòng khớp.')).toBeInTheDocument()
  })

  it('status chips and the floor select combine; floors with no match are hidden; the summary says X / Y', async () => {
    await setup()
    expect(screen.getByRole('status')).toBeEmptyDOMElement() // no filter, nothing to report
    await userEvent.click(screen.getByRole('button', { name: /^Trống/ }))
    expect(names()).toEqual(['T1', 'P201'])
    expect(screen.getByText('Hiện 2 / 5 phòng')).toBeInTheDocument()
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Tầng' }), '2')
    expect(names()).toEqual(['P201'])
    expect(headings()).toEqual(['Tầng 2'])
    expect(
      within(screen.getByRole('combobox', { name: 'Tầng' }))
        .getAllByRole('option')
        .map((o) => o.textContent)
    ).toEqual(['Tất cả tầng', 'Trệt', 'Tầng 1', 'Tầng 2'])
  })

  it('an empty result offers "Xóa bộ lọc", which brings everything back', async () => {
    await setup()
    await userEvent.type(box(), 'zzz')
    expect(screen.getByText('Không có phòng khớp.')).toBeInTheDocument()
    expect(screen.queryByRole('table')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Xóa bộ lọc' }))
    expect(box()).toHaveValue('')
    expect(names()).toHaveLength(5)
    expect(screen.getByRole('status')).toBeEmptyDOMElement() // no filter, nothing to report
  })

  it('the filter resets when the branch changes', async () => {
    await setup()
    await userEvent.type(box(), 'P101')
    expect(names()).toEqual(['P101'])
    mockApi.mockImplementation(
      async (m, path) => (m === 'GET' ? (path.startsWith('/fees') ? items : many) : null) as never
    )
    act(() => useBranch.setState({ branchId: 2, last: 2 }))
    await waitFor(() => expect(box()).toHaveValue(''))
  })
})

type Dlg = Awaited<ReturnType<typeof editName>>['dlg']

describe('water in the room form', () => {
  const NEW_START = /^Số nước đang có trên đồng hồ \(m³\)/
  const branch = (waterMode: string, waterPrice: number) => {
    settings = { electricPrice: 3500, waterPrice, waterMode }
  }
  const edit = async (extra: object = {}) => {
    data = [room(1, 'P105', 0, extra)]
    await setup()
    return (await editName('P105')).dlg
  }
  const way = (dlg: Dlg) => dlg.getByLabelText<HTMLSelectElement>('Tính tiền nước')
  const first = (dlg: Dlg, text: string) => dlg.findByRole('option', { name: `Như cả nhà (${text})` })
  const save = (dlg: Dlg) => userEvent.click(dlg.getByRole('button', { name: 'Lưu phòng' }))
  const sent = () => mockApi.mock.calls.filter((c) => c[0] === 'PUT').map((c) => c[2])

  it.each([
    ['meter', 15000, '15.000 đ mỗi m³'],
    ['person', 60000, '60.000 đ mỗi người'],
    ['room', 100000, '100.000 đ mỗi phòng'],
    ['none', 0, 'không thu riêng']
  ])('the first choice says what the branch does: %s', async (mode, price, text) => {
    branch(mode, price)
    const dlg = await edit()
    expect(await first(dlg, text)).toBeInTheDocument()
    expect(way(dlg)).toHaveValue('')
    expect([...way(dlg).options].slice(1).map((o) => o.textContent)).toEqual([
      'Theo đồng hồ',
      'Theo đầu người',
      'Cố định mỗi phòng',
      'Không thu riêng'
    ])
    expect(dlg.queryByLabelText(/^Giá nước|^Tiền nước mỗi/)).toBeNull()
  })

  it('a room not by the meter still has its initial water field, for a later switch to the meter', async () => {
    branch('person', 60000)
    const dlg = await edit({ initialWater: 7 })
    await first(dlg, '60.000 đ mỗi người')
    expect(dlg.getByLabelText('Số điện ban đầu (kWh)')).toBeInTheDocument()
    const water = dlg.getByLabelText('Số nước ban đầu (m³)')
    expect(water).toHaveValue('7')
    await userEvent.clear(water)
    await userEvent.type(water, '1234')
    await save(dlg)
    expect(sent()).toEqual([
      expect.objectContaining({ initialWater: 1234, waterMode: null, waterPrice: null, waterStart: null })
    ])
  })

  it('a way of its own shows its price field; changing the way empties it, going back restores it', async () => {
    const dlg = await edit({ waterMode: 'room', waterPrice: 100000 })
    expect(way(dlg)).toHaveValue('room')
    expect(dlg.getByLabelText('Tiền nước mỗi tháng (đ)')).toHaveValue('100.000')
    await userEvent.selectOptions(way(dlg), 'Theo đầu người')
    expect(dlg.getByLabelText('Giá nước (đ mỗi người, mỗi tháng)')).toHaveValue('')
    await save(dlg)
    expect(sent()).toHaveLength(0) // required
    await userEvent.selectOptions(way(dlg), 'Cố định mỗi phòng')
    expect(dlg.getByLabelText('Tiền nước mỗi tháng (đ)')).toHaveValue('100.000')
  })

  it('an unchanged save sends the same way and price back', async () => {
    const dlg = await edit({ waterMode: 'room', waterPrice: 100000 })
    await save(dlg)
    expect(sent()).toEqual([expect.objectContaining({ waterMode: 'room', waterPrice: 100000, waterStart: null })])
  })

  it('sends a newly chosen way and price; "Không thu riêng" sends 0', async () => {
    const dlg = await edit()
    await userEvent.selectOptions(way(dlg), 'Theo đầu người')
    await userEvent.type(dlg.getByLabelText('Giá nước (đ mỗi người, mỗi tháng)'), '50000')
    await save(dlg)
    expect(sent()).toEqual([expect.objectContaining({ waterMode: 'person', waterPrice: 50000, waterStart: null })])
    closeAndReset()
    act(closeOverlays)
    const again = await edit()
    await userEvent.selectOptions(way(again), 'Không thu riêng')
    expect(again.queryByLabelText(/^Giá nước|^Tiền nước mỗi/)).toBeNull()
    await save(again)
    expect(sent()).toEqual([expect.objectContaining({ waterMode: 'none', waterPrice: 0 })])
  })

  it('back to the meter on a room that needs it: asks what the meter shows, required', async () => {
    const dlg = await edit({ waterMode: 'room', waterPrice: 100000, needsWaterStart: true, hasInvoices: true })
    await first(dlg, '15.000 đ mỗi m³')
    expect(dlg.queryByLabelText(NEW_START)).toBeNull()
    await userEvent.selectOptions(way(dlg), '') // as the branch, which is by the meter
    const start = dlg.getByLabelText(NEW_START)
    expect(start).toBeRequired()
    expect(dlg.getByText(/Để không tính nhầm/)).toBeInTheDocument()
    await save(dlg)
    expect(sent()).toHaveLength(0)
    await userEvent.type(start, '1.234')
    await save(dlg)
    expect(sent()).toEqual([expect.objectContaining({ waterMode: null, waterPrice: null, waterStart: 1234 })])
  })

  it('a room following a branch not by the meter asks too when it picks the meter itself', async () => {
    branch('person', 60000)
    const dlg = await edit({ needsWaterStart: true, hasInvoices: true })
    await first(dlg, '60.000 đ mỗi người')
    expect(dlg.queryByLabelText(NEW_START)).toBeNull()
    await userEvent.selectOptions(way(dlg), 'Theo đồng hồ')
    expect(dlg.getByLabelText(NEW_START)).toBeRequired()
  })

  it('a mistyped reading can be typed again until the next bill, and may stay empty', async () => {
    const dlg = await edit({ needsWaterStart: true, hasInvoices: true })
    await first(dlg, '15.000 đ mỗi m³')
    const start = dlg.getByLabelText(NEW_START)
    expect(start).not.toBeRequired()
    await userEvent.type(start, '100')
    await save(dlg)
    expect(sent()).toEqual([expect.objectContaining({ waterStart: 100 })])
    closeAndReset()
    act(closeOverlays)
    const again = await edit({ needsWaterStart: true, hasInvoices: true })
    await first(again, '15.000 đ mỗi m³')
    await save(again)
    expect(sent()).toEqual([expect.objectContaining({ waterStart: null })])
  })

  it('asks nothing when the newest bill is by the meter', async () => {
    const other = await edit({ waterMode: 'room', waterPrice: 100000, needsWaterStart: false })
    await first(other, '15.000 đ mỗi m³')
    await userEvent.selectOptions(way(other), 'Theo đồng hồ')
    expect(other.queryByLabelText(NEW_START)).toBeNull()
  })

  const serveWith = (get: (path: string) => unknown, put: () => unknown = () => ({ id: 9 })) =>
    mockApi.mockImplementation((async (method: string, path: string) =>
      method === 'GET' ? get(path) : put()) as never)

  it("the branch's way unknown: picking the meter on a room that needs a reading asks for it", async () => {
    data = [room(1, 'P105', 0, { needsWaterStart: true, hasInvoices: true })]
    await setup()
    serveWith((path) => {
      if (path.startsWith('/settings')) throw new Error('mất mạng')
      return routes(path)
    })
    const { dlg } = await editName('P105')
    expect(dlg.queryByLabelText(NEW_START)).toBeNull()
    await userEvent.selectOptions(way(dlg), 'Theo đồng hồ')
    expect(dlg.getByLabelText(NEW_START)).toBeRequired()
  })

  it.each([
    ["the branch's way", { needsWaterStart: true }],
    ["the room's newest bill", { needsWaterStart: false }]
  ])('refused because %s changed elsewhere: reads again and asks', async (_, opened) => {
    branch('person', 60000)
    const mine = { waterMode: 'room', waterPrice: 100000, hasInvoices: true }
    const dlg = await edit({ ...mine, ...opened })
    await first(dlg, '60.000 đ mỗi người')
    await userEvent.selectOptions(way(dlg), '')
    branch('meter', 15000) // another device
    data = [room(1, 'P105', 0, { ...mine, needsWaterStart: true })]
    const refusal = 'Vui lòng nhập số đang có trên đồng hồ nước.'
    serveWith(routes, () => {
      throw new ApiError(refusal, 409)
    })
    await save(dlg)
    expect(await dlg.findByText(refusal)).toBeInTheDocument()
    expect(dlg.getByLabelText(NEW_START)).toBeRequired()
    serveWith(routes)
    await userEvent.type(dlg.getByLabelText(NEW_START), '88')
    await save(dlg)
    expect(sent().at(-1)).toEqual(expect.objectContaining({ waterMode: null, waterStart: 88 }))
  })
})
