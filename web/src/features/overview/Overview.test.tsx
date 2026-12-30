import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider
} from '@tanstack/react-router'
import { api } from '@/lib/api'
import { useBranch } from '@/lib/branch-store'
import { formatMoney } from '@/lib/calc'
import { useMonth } from '@/lib/month-store'
import { Overview } from './Overview'

vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: vi.fn() }))

const room = (id: number, name: string, floor: number, extra = {}) => ({
  id,
  name,
  floor,
  isActive: true,
  tenantName: null,
  phone: null,
  ...extra
})
const inv = (roomId: number, roomName: string, total: number, paidAt: string | null) => ({
  id: roomId,
  roomId,
  roomName,
  tenantName: `Khách ${roomId}`,
  phone: '0901000000',
  total,
  paid: paidAt ? total : 0,
  paidAt,
  month: '2026-12'
})
// What GET /debts answers for these invoices (one person each), unless a test says otherwise.
const debtsOf = (list: object[]) =>
  (list as ReturnType<typeof inv>[])
    .filter((i) => i.total > i.paid)
    .sort((a, b) => b.total - a.total)
    .map((i) => ({
      roomId: i.roomId,
      roomName: i.roomName,
      branchId: 1,
      tenantName: i.tenantName,
      phone: i.phone,
      total: i.total - i.paid,
      months: [{ invoiceId: i.id, month: i.month, owed: i.total - i.paid }]
    }))
const series = [{ month: '2026-12', collected: 3_000_000, outstanding: 1_500_000, electricUsage: 100, waterUsage: 9 }]

// What GET /cashflow answers: this month and, when given, the month before, as [collected, spent].
const cash = (now: [number, number], prev?: [number, number], extra = {}) => ({
  month: '2026-12',
  collected: now[0],
  spent: now[1],
  profit: now[0] - now[1],
  depositKept: 0,
  outstanding: 0,
  powerMissing: false,
  powerMissingBefore: false,
  items: [],
  branches: null,
  series: [...(prev ? [['2026-11', prev] as const] : []), ['2026-12', now] as const].map(
    ([month, [collected, spent]]) => ({
      month,
      collected,
      spent,
      profit: collected - spent
    })
  ),
  ...extra
})

function serve(
  rooms: object[],
  invoices: object[],
  pending: object[],
  st = { collected: 3_000_000, outstanding: 1_500_000, series },
  debts: object[] = debtsOf(invoices),
  flow: object = cash([3_000_000, 0])
) {
  vi.mocked(api).mockImplementation(async (_m, path) => {
    if (path.startsWith('/debts')) return debts
    if (path.startsWith('/cashflow')) return flow
    if (path.startsWith('/stats')) return st
    if (path.startsWith('/invoices')) return { invoices, pending }
    if (path.startsWith('/incidents')) return []
    return rooms
  })
}

async function renderPage() {
  const root = createRootRoute({ component: Outlet })
  const r = createRoute({ getParentRoute: () => root, path: '/', component: Overview })
  const inv = createRoute({ getParentRoute: () => root, path: '/hoa-don', component: () => <p>Hóa đơn</p> })
  const flow = createRoute({ getParentRoute: () => root, path: '/thu-chi', component: () => <p>Thu chi</p> })
  const router = createRouter({
    routeTree: root.addChildren([r, inv, flow]),
    history: createMemoryHistory({ initialEntries: ['/'] })
  })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  await screen.findByRole('heading', { level: 1, name: 'Tổng quan' })
  return router
}

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  )
  vi.mocked(api).mockReset()
  useMonth.setState({ month: '2026-12', room: null })
  window.location.hash = ''
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('Overview', () => {
  const rooms = [
    room(1, 'Phòng 1', 1, { tenantName: 'Khách 1' }),
    room(2, 'Phòng 2', 1, { tenantName: 'Khách 2' }),
    room(3, 'Phòng 3', 2, { tenantName: 'Khách 3' }),
    room(4, 'Phòng 4', 2, { tenantName: 'Khách 4' }),
    room(5, 'Phòng 5', 0)
  ]
  const invoices = [inv(1, 'Phòng 1', 1_500_000, null), inv(2, 'Phòng 2', 3_000_000, '2026-12-05')]
  const pending = [{ roomId: 3, roomName: 'Phòng 3', tenantName: 'Khách 3' }]
  const kpiCells = async () => {
    await screen.findByText('Còn nợ, tính mọi tháng')
    const kpis = document.querySelector('.kpis') as HTMLElement
    return [...kpis.querySelectorAll('.kpi')].map((k) => k.textContent)
  }
  const card = async (title: string) =>
    (await screen.findByRole('heading', { name: title })).closest('section, [data-slot=card]') as HTMLElement

  it('four KPI cards: the amount, a link line, and the detail in a tooltip', async () => {
    const prev = { month: '2026-11', collected: 1_500_000, outstanding: 500_000, electricUsage: 1, waterUsage: 1 }
    serve(
      rooms,
      invoices,
      pending,
      { collected: 3_000_000, outstanding: 1_500_000, series: [prev, ...series] },
      undefined,
      cash([3_000_000, 1_200_000], [1_500_000, 300_000])
    )
    await renderPage()
    expect(await kpiCells()).toEqual([
      'Đã thu tháng 12/20263.000.000 đ67% của 4.500.000 đ ›Còn nợ 1.500.000 đ',
      'Lãi tháng 12/2026, sau khi chi1.800.000 đ↑ 50% so với tháng trước ›Thu 3.000.000 đ, chi 1.200.000 đ',
      'Phòng đang thuê4 / 5 phòngXem 1 phòng trống ›Còn 1 phòng trống',
      'Cần thu so tháng trước↑ 125%Xem biểu đồ ›Tháng trước cần thu 2.000.000 đ'
    ])
    const paid = screen.getByRole('button', { name: /^Đã thu/ })
    expect(paid).toHaveAccessibleDescription('Còn nợ 1.500.000 đ')
  })

  it('a KPI card scrolls to the block that explains it', async () => {
    const user = userEvent.setup()
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    vi.stubGlobal('matchMedia', () => ({ matches: false }))
    serve(rooms, invoices, pending)
    await renderPage()
    await user.click(await screen.findByRole('button', { name: /^Đã thu/ }))
    expect(scroll.mock.contexts[0]).toBe(document.getElementById('tq-doanh-thu'))
    await user.click(screen.getByRole('button', { name: /^Phòng đang thuê/ }))
    expect(scroll.mock.contexts[1]).toBe(document.getElementById('tq-phong'))
  })

  it.each([
    [
      'a loss now',
      cash([1_000_000, 1_092_000], [9_500_000, 446_000]),
      'Lỗ',
      '-92.000 đ',
      'Tháng trước lãi 9.054.000 đ'
    ],
    ['a loss before', cash([900_000, 250_000], [0, 1_200_000]), 'Lãi', '650.000 đ', 'Tháng trước lỗ 1.200.000 đ'],
    [
      'exactly nothing left before',
      cash([900_000, 250_000], [500_000, 500_000]),
      'Lãi',
      '650.000 đ',
      'Tháng trước lãi 0 đ'
    ],
    ['less than before', cash([900_000, 0], [1_000_000, 0]), 'Lãi', '900.000 đ', '↓ 10% so với tháng trước'],
    ['the same', cash([900_000, 0], [900_000, 0]), 'Lãi', '900.000 đ', '0% so với tháng trước'],
    [
      'no power bill the month before',
      cash([900_000, 250_000], [1_000_000, 0], { powerMissingBefore: true }),
      'Lãi',
      '650.000 đ',
      'Tháng trước chưa có tiền điện'
    ],
    ['nothing in or out yet', cash([0, 0], [1_000_000, 0]), 'Lãi', '0 đ', 'Tháng trước lãi 1.000.000 đ'],
    [
      'no power bill yet',
      cash([900_000, 250_000], [1_000_000, 0], { powerMissing: true }),
      'Lãi',
      '650.000 đ',
      'Chưa có tiền điện, lãi thật thấp hơn'
    ],
    [
      'no power bill yet, at a loss',
      cash([100_000, 250_000], [1_000_000, 0], { powerMissing: true }),
      'Lỗ',
      '-150.000 đ',
      'Chưa có tiền điện, lỗ thật nhiều hơn'
    ]
  ])('the profit card: %s', async (_case, flow, word, amount, line) => {
    serve(rooms, invoices, pending, undefined, undefined, flow)
    await renderPage()
    expect((await kpiCells())[1]).toContain(`${word} tháng 12/2026, sau khi chi${amount}${line} ›`)
  })

  it('the profit card says when kept deposits are in it, and opens Thu chi', async () => {
    serve(rooms, invoices, pending, undefined, undefined, cash([900_000, 250_000], undefined, { depositKept: 200_000 }))
    const router = await renderPage()
    expect((await kpiCells())[1]).toContain('Thu 900.000 đ (có 200.000 đ giữ lại từ cọc), chi 250.000 đ')
    await userEvent.click(screen.getByRole('button', { name: /^Lãi tháng/ }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/thu-chi'))
  })

  it('has no change figure when the month before is empty, and nothing due', async () => {
    serve(rooms, [], [], { collected: 0, outstanding: 0, series }, undefined, cash([0, 0]))
    await renderPage()
    expect(await kpiCells()).toEqual([
      'Đã thu tháng 12/20260 đChưa có hóa đơn ›Chưa có hóa đơn tháng này',
      'Lãi tháng 12/2026, sau khi chi0 đChưa có số tháng trước ›Thu 0 đ, chi 0 đ',
      'Phòng đang thuê4 / 5 phòngXem 1 phòng trống ›Còn 1 phòng trống',
      'Cần thu so tháng trước—Xem biểu đồ ›Chưa có số tháng trước'
    ])
  })

  it('"Nợ nhiều nhất" is gone; the room tile map too', async () => {
    serve(rooms, invoices, pending)
    await renderPage()
    await screen.findByText('Còn nợ, tính mọi tháng')
    expect(screen.queryByText('Nợ nhiều nhất')).toBeNull()
    expect(document.querySelector('.floor, .room, .detail')).toBeNull()
  })

  it('debt list: everyone who owes with their total (five, then the rest on demand), and the rooms without readings', async () => {
    const user = userEvent.setup()
    const many = [10, 20, 30, 40, 50, 60, 70].map((n) => inv(n, `P${n}`, n * 100_000, null))
    many.push(inv(80, 'P80', 9_000_000, '2026-12-01'))
    serve(
      many.map((i) => room(i.roomId, i.roomName, 1, { tenantName: `Khách ${i.roomId}` })),
      many,
      [{ roomId: 10, roomName: 'P10', tenantName: 'x' }]
    )
    await renderPage()
    const block = await card('Còn nợ, tính mọi tháng')
    const rows = () =>
      within(block)
        .getAllByRole('listitem')
        .map((r) => r.textContent)
    expect(rows()).toHaveLength(7) // 5 debts, "Xem thêm", the pending rooms
    expect(rows()[0]).toBe(
      'Phòng P70, Khách 70Nợ tháng 12 · 09010000007.000.000 đGọi P70 Khách 70Thu tiền P70 Khách 70'
    )
    expect(rows()[6]).toBe('1 phòng chưa lập hóa đơnP10Nhập số')
    expect(within(block).getByText(formatMoney(28_000_000))).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Gọi P70 Khách 70' })).toHaveAttribute('href', 'tel:0901000000')
    await user.click(within(block).getByRole('button', { name: 'Xem thêm 2 người nợ' }))
    expect(rows()).toHaveLength(8)
  })

  it('debts of earlier months stay on the list, oldest first, and a partly paid one says so', async () => {
    const old = {
      roomId: 2,
      roomName: '203',
      branchId: 1,
      tenantName: 'Minh',
      phone: null,
      total: 4_840_000,
      months: [
        { invoiceId: 90, month: '2026-11', owed: 2_420_000 },
        { invoiceId: 91, month: '2026-12', owed: 2_420_000 }
      ]
    }
    const part = { ...old, roomId: 3, roomName: '301', tenantName: 'Lan', total: 1000, partlyPaid: true }
    part.months = [{ invoiceId: 92, month: '2026-12', owed: 1000 }]
    serve(rooms, [{ ...inv(3, '301', 2000, null), id: 92, paid: 1000 }], [], undefined, [old, part])
    await renderPage()
    const block = await card('Còn nợ, tính mọi tháng')
    expect(within(block).getByText('Nợ 2 tháng: tháng 11 và tháng 12')).toBeInTheDocument()
    expect(within(block).getByText('Nợ tháng 12, đã trả một phần')).toBeInTheDocument()
    expect(within(block).getByText(formatMoney(4_841_000))).toBeInTheDocument()
    expect(vi.mocked(api)).not.toHaveBeenCalledWith('GET', expect.stringMatching(/^\/invoices\?month=2026-11/))
  })

  it('"Thu tiền" opens the collect form right under that row', async () => {
    const user = userEvent.setup()
    serve(rooms, invoices, pending)
    await renderPage()
    const button = await screen.findByRole('button', { name: 'Thu tiền Phòng 1 Khách 1' })
    await user.click(button)
    expect(button).toHaveAttribute('aria-expanded', 'true')
    const form = within(button.closest('li')!).getByRole('form', { name: 'Thu tiền phòng Phòng 1, Khách 1' })
    await user.click(within(form).getByRole('button', { name: 'Hủy' }))
    expect(screen.queryByRole('form')).toBeNull()
    expect(button).toHaveFocus()
  })

  it('the debt block comes first, and a tenant without a phone has no Gọi', async () => {
    serve(rooms, [{ ...invoices[0], phone: null }], pending)
    await renderPage()
    const block = await card('Còn nợ, tính mọi tháng')
    expect(within(block).queryByRole('link', { name: /^Gọi/ })).toBeNull()
    const kpis = document.querySelector('.kpis') as HTMLElement
    expect(block.compareDocumentPosition(kpis) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('the name on a debt opens the invoice screen at that room and its oldest month', async () => {
    const user = userEvent.setup()
    serve(rooms, invoices, pending)
    await renderPage()
    await user.click(await screen.findByRole('link', { name: 'Phòng Phòng 1, Khách 1' }))
    expect(useMonth.getState().room).toBe(1)
    expect(window.location.hash).toBe('#/hoa-don')
  })

  const tiles = (block: HTMLElement) =>
    within(within(block).getByRole('list'))
      .getAllByRole('link')
      .map((l) => l.textContent)

  it('"Phòng": one tile per active room, vacant, then not billed, unpaid, paid, each by name', async () => {
    serve(
      [
        room(1, 'P10', 1),
        room(2, 'P2', 1, { tenantName: 'An' }),
        room(3, 'P3', 1, { tenantName: 'Bình' }),
        room(4, 'P4', 1, { tenantName: 'Chi' }),
        room(5, 'P1', 1),
        room(6, 'P6', 1, { tenantName: 'Dũng' }),
        room(7, 'P7', 1, { isActive: false })
      ],
      [inv(2, 'P2', 467_000, null), inv(4, 'P4', 3_000_000, '2026-12-02')],
      [{ roomId: 3, roomName: 'P3', tenantName: 'Bình' }]
    )
    await renderPage()
    const block = await card('Phòng tháng 12/2026')
    expect(tiles(block)).toEqual([
      'P1Trống, phòng trống',
      'P10Trống, phòng trống',
      'P3Nhập số, Bình, chưa nhập số',
      'P6Không cần lập, Dũng, không cần lập',
      'P2nợ 467k, Khách 2, còn nợ 467.000 đ',
      'P4đã thu, Khách 4, đã thu'
    ])
    expect(block).toHaveTextContent('Trống 2Chưa lập 1Chưa thu 1Đã thu 1')
    expect(within(block).getByText('Chưa thu', { selector: 'span' })).toHaveClass('text-owe-text')
    expect(within(block).getByRole('link', { name: /^P1Trống|^P1 ?, phòng trống/ })).toHaveAttribute('href', '#/phong')
    expect(within(block).getByRole('link', { name: /^P2/ })).toHaveAttribute('href', '#/hoa-don')
  })

  const saved = (newWater: number | null) => ({ newElectric: 110, newWater, fees: [], version: 1 })
  const two = [room(1, 'P1', 1, { tenantName: 'An' }), room(2, 'P2', 1, { tenantName: 'Bình' })]

  it('a room with both readings saved: "Đã ghi số" tile with a green border; one reading stays as before', async () => {
    serve(
      two,
      [],
      [
        { roomId: 1, roomName: 'P1', tenantName: 'An', saved: saved(25) },
        { roomId: 2, roomName: 'P2', tenantName: 'Bình', saved: saved(null) }
      ]
    )
    await renderPage()
    const block = await card('Phòng tháng 12/2026')
    expect(tiles(block)).toEqual(['P1Đã ghi số, An, đã ghi số', 'P2Nhập số, Bình, chưa nhập số'])
    const [done, half] = within(block).getAllByRole('link')
    expect(done).toHaveClass('border-brand-700')
    expect(done.className).not.toMatch(/border-b-/)
    expect(half).not.toHaveClass('border-brand-700')
    expect(half).toHaveClass('border-b-4')
  })

  it.each([
    ['every pending room is noted', 25, 25, 'Lập hóa đơn'],
    ['one still needs a reading', 25, null, 'Nhập số']
  ])('to-do row counts rooms not billed; %s', async (_name, first, second, action) => {
    serve(
      two,
      [],
      [
        { roomId: 1, roomName: 'P1', tenantName: 'An', saved: saved(first) },
        { roomId: 2, roomName: 'P2', tenantName: 'Bình', saved: saved(second) }
      ]
    )
    await renderPage()
    const block = await card('Còn nợ, tính mọi tháng')
    expect(within(block).getByRole('listitem')).toHaveTextContent(`2 phòng chưa lập hóa đơnP1, P2${action}`)
    expect(within(block).getByRole('link', { name: action })).toHaveAttribute('href', '#/hoa-don')
  })

  it('"Phòng": above 16 rooms the paid ones fold into one line; the rest stay as tiles', async () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => room(i + 1, `P${i + 1}`, 1, { tenantName: 'An' }))
    const paidBut2 = (n: number) => many(n).map((r) => inv(r.id, r.name, 500_000, r.id === 2 ? null : '2026-12-02'))
    serve(many(17), paidBut2(17), [])
    await renderPage()
    const block = await card('Phòng tháng 12/2026')
    const fold = within(block).getByText('16 phòng đã thu').closest('details')!
    expect(fold).not.toHaveAttribute('open')
    expect(within(fold).getAllByRole('link', { hidden: true })).toHaveLength(16)
    expect(
      within(block)
        .getByRole('link', { name: /còn nợ 500/ })
        .closest('details')
    ).toBeNull()
    expect(block).toHaveTextContent('Đã thu 16')
  })

  it('"Phòng": 16 rooms or fewer are all shown', async () => {
    serve(
      Array.from({ length: 16 }, (_, i) => room(i + 1, `P${i + 1}`, 1, { tenantName: 'An' })),
      Array.from({ length: 16 }, (_, i) => inv(i + 1, `P${i + 1}`, 500_000, '2026-12-02')),
      []
    )
    await renderPage()
    const block = await card('Phòng tháng 12/2026')
    expect(block.querySelector('details')).toBeNull()
    expect(within(block).getAllByRole('link')).toHaveLength(16)
  })

  it('"Phòng": a vacant room that still owes is one tile showing both, counted twice', async () => {
    serve([room(1, 'P1', 1)], [inv(1, 'P1', 500_000, null)], [])
    await renderPage()
    const block = await card('Phòng tháng 12/2026')
    expect(tiles(block)).toEqual(['P1Trốngnợ 500k, Khách 1, phòng trống, còn nợ 500.000 đ'])
    expect(block).toHaveTextContent('Trống 1Chưa thu 1Đã thu 0')
    expect(block).not.toHaveTextContent('Chưa lập')
  })

  it('"Phòng": several invoices count as unpaid while any is; a paid closing invoice with a pending room is not billed', async () => {
    serve(
      [room(1, 'P1', 1, { tenantName: 'Mới' }), room(2, 'P2', 1, { tenantName: 'Sau' })],
      [
        inv(1, 'P1', 300_000, null),
        { ...inv(1, 'P1', 200_000, null), id: 11 },
        { ...inv(1, 'P1', 900_000, '2026-12-02'), id: 12 },
        inv(2, 'P2', 800_000, '2026-12-02')
      ],
      [{ roomId: 2, roomName: 'P2', tenantName: 'Sau' }]
    )
    await renderPage()
    expect(tiles(await card('Phòng tháng 12/2026'))).toEqual([
      'P2Nhập số, Sau, chưa nhập số',
      'P1nợ 500k, Khách 1, còn nợ 500.000 đ'
    ])
  })

  it('"Phòng": shows every room, and "Chưa thu 0" is not red', async () => {
    serve(
      Array.from({ length: 30 }, (_, i) => room(i + 1, `P${i + 1}`, 1)),
      [],
      []
    )
    await renderPage()
    const block = await card('Phòng tháng 12/2026')
    expect(tiles(block)).toHaveLength(30)
    expect(within(block).getByText('Chưa thu', { selector: 'span' })).not.toHaveClass('text-owe-text')
  })

  it('"Phòng": nothing is drawn as paid when the invoices fail to load', async () => {
    serve(rooms, invoices, pending)
    const base = vi.mocked(api).getMockImplementation()!
    vi.mocked(api).mockImplementation(async (m, path, ...rest) => {
      if (path.startsWith('/invoices')) throw new Error('Lỗi tải hóa đơn.')
      return base(m, path, ...rest)
    })
    await renderPage()
    expect(await screen.findByRole('alert')).toHaveTextContent('Lỗi tải hóa đơn.')
    expect(document.querySelector('#tq-phong')).toBeNull()
  })

  it('empty state: nothing to do', async () => {
    serve([room(1, 'P1', 1, { tenantName: 'An' })], [inv(1, 'P1', 1_000_000, '2026-12-02')], [])
    await renderPage()
    expect(within(await card('Còn nợ, tính mọi tháng')).getByText('Không có việc nào cần làm.')).toBeInTheDocument()
  })

  it('a month without rented rooms still shows who owes', async () => {
    serve([room(1, 'P1', 1, { isActive: false })], [], [], undefined, debtsOf([inv(1, 'P1', 500_000, null)]))
    await renderPage()
    expect(await screen.findByRole('button', { name: 'Thu tiền P1 Khách 1' })).toBeInTheDocument()
  })

  it('tells when no room is rented this month, and when the house has no rooms', async () => {
    serve([room(1, 'Phòng 1', 1, { isActive: false })], [], [])
    await renderPage()
    expect(await screen.findByText(/Không có phòng nào đang cho thuê trong tháng này/)).toBeInTheDocument()
  })

  it('shows the three setup steps for an empty house', async () => {
    serve([], [], [], { collected: 0, outstanding: 0, series: [] })
    await renderPage()
    expect(await screen.findByText('Nhà chưa có phòng nào. Làm theo ba bước:')).toBeInTheDocument()
    expect(screen.getAllByRole('listitem')).toHaveLength(3)
  })

  it('shows the error with a retry when loading fails', async () => {
    vi.mocked(api).mockRejectedValue(new Error('Không kết nối được máy chủ.'))
    await renderPage()
    expect(await screen.findByRole('alert')).toHaveTextContent('Không kết nối được máy chủ.')
    expect(screen.getByRole('button', { name: 'Thử lại' })).toBeInTheDocument()
  })

  it('the 12-month chart: hover shows "Tháng MM/YYYY", a click sets that month and opens the invoices', async () => {
    const user = userEvent.setup()
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: () => void) {
          cb()
        }
        observe() {}
        disconnect() {}
      }
    )
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(600)
    const two = [{ month: '2026-11', collected: 1_000_000, outstanding: 0, electricUsage: 5, waterUsage: 1 }, ...series]
    serve(
      rooms,
      invoices,
      pending,
      { collected: 3_000_000, outstanding: 1_500_000, series: two },
      undefined,
      cash([3_000_000, 700_000], [1_200_000, 250_000])
    )
    useMonth.setState({ room: 3 })
    const router = await renderPage()
    const chart = (await screen.findByRole('group', { name: 'Doanh thu và chi 12 tháng' })).closest(
      'figure'
    ) as HTMLElement
    const bars = within(chart).getAllByRole('button')
    await user.hover(bars[0])
    expect(within(chart).getByRole('status')).toHaveTextContent(
      'Tháng 11/2026Đã thu: 1.200.000 đCòn nợ: 0 đĐã chi: 250.000 đ'
    )
    await user.click(bars[0])
    expect(useMonth.getState().month).toBe('2026-11')
    expect(useMonth.getState().room).toBeNull() // the month opens, not an old room
    await waitFor(() => expect(router.state.location.pathname).toBe('/hoa-don'))
  })

  it('no room rented this month, but money spent: the chart still shows', async () => {
    const none = [{ month: '2026-12', collected: 0, outstanding: 0, electricUsage: 0, waterUsage: 0 }]
    serve(
      [room(5, 'Phòng 5', 0, { isActive: false })],
      [],
      [],
      { collected: 0, outstanding: 0, series: none },
      [],
      cash([0, 90_000])
    )
    await renderPage()
    await screen.findByText(/Không có phòng nào đang cho thuê/)
    expect(screen.getByRole('table', { name: 'Doanh thu và chi 12 tháng' })).toHaveTextContent('90.000 đ')
  })

  it('keeps the electricity and water charts below the revenue chart', async () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(cb: () => void) {
          cb()
        }
        observe() {}
        disconnect() {}
      }
    )
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(600)
    serve(rooms, invoices, pending)
    await renderPage()
    expect(await screen.findByRole('group', { name: 'Điện (kWh)' })).toBeInTheDocument()
    expect(screen.getByRole('group', { name: 'Nước (m³)' })).toBeInTheDocument()
  })

  // "Tất cả" with `n` branches of `size` rented rooms each; in every branch room 1 owes, room 2 is vacant.
  const serveMany = (n: number, size: number) => {
    const list = Array.from({ length: n }, (_, b) => ({ id: b + 1, name: `Nhà ${b + 1}`, position: b }))
    const all = list.flatMap((b) =>
      Array.from({ length: size }, (_, i) =>
        room(b.id * 100 + i + 1, `P${i + 1}`, 1, { branchId: b.id, tenantName: i === 1 ? null : 'An' })
      )
    )
    const bills = all.flatMap((r) =>
      r.tenantName ? [inv(r.id, r.name, 500_000, r.id % 100 === 1 ? null : '2026-12-02')] : []
    )
    vi.mocked(api).mockImplementation(async (_m, path) => {
      if (path === '/branches') return list
      if (path.startsWith('/stats/branches')) return []
      if (path.startsWith('/debts')) return []
      if (path.startsWith('/cashflow')) return cash([0, 0])
      if (path.startsWith('/stats')) return { collected: 0, outstanding: 0, series }
      if (path.startsWith('/invoices')) return { invoices: bills, pending: [] }
      return all
    })
    useBranch.setState({ branchId: null })
  }

  it('"Tất cả": above 5 rooms a card folds its paid ones; vacant and unpaid stay as tiles', async () => {
    serveMany(2, 6)
    await renderPage()
    const block = await card('Nhà 1')
    const fold = within(block).getByText('4 phòng đã thu').closest('details')!
    expect(fold).not.toHaveAttribute('open')
    expect(within(within(block).getByRole('list', { name: 'Phòng của Nhà 1' })).getAllByRole('link')).toHaveLength(2)
  })

  it('"Tất cả": a card with 5 rooms shows them all', async () => {
    serveMany(2, 5)
    await renderPage()
    const block = await card('Nhà 1')
    expect(block.querySelector('details')).toBeNull()
    expect(within(block).getAllByRole('link')).toHaveLength(5)
  })

  it.each([
    [2, false],
    [3, true]
  ])('"Tất cả" with %i branches: three columns of four tiles only from three branches', async (n, three) => {
    serveMany(n, 2)
    await renderPage()
    const list = await screen.findByRole('list', { name: 'Phòng của Nhà 1' })
    const cards = (await card('Nhà 1')).parentElement!
    expect(cards).toHaveClass('lg:grid-cols-2')
    expect(cards.classList.contains('xl:grid-cols-3')).toBe(three)
    expect(list).toHaveClass('grid-cols-4', 'lg:grid-cols-5')
    expect(list.classList.contains('xl:grid-cols-4')).toBe(three)
  })

  describe('with two branches', () => {
    const two = [
      { id: 1, name: 'Nhà chính', address: null, position: 0, rooms: 2 },
      { id: 2, name: 'Cơ sở Hai', address: null, position: 1, rooms: 2 }
    ]
    let emptySecond = false
    beforeEach(() => {
      emptySecond = false
    })
    const serveTwo = () =>
      vi.mocked(api).mockImplementation(async (_m, path) => {
        if (path === '/branches') return two
        if (path.startsWith('/cashflow')) return cash([1_000_000, 400_000])
        if (path.startsWith('/stats/branches')) {
          return [
            { id: 1, name: 'Nhà chính', rooms: 2, vacant: 1, paid: 1_000_000, owed: 500_000, pending: 1 },
            { id: 2, name: 'Cơ sở Hai', rooms: 2, vacant: 1, paid: 0, owed: 700_000, pending: 0 }
          ]
        }
        if (path.startsWith('/stats')) return { collected: 1_000_000, outstanding: 1_200_000, series }
        const bills = [inv(1, 'P101', 500_000, null), inv(3, 'P101', 700_000, null)]
        if (path.startsWith('/debts')) return debtsOf(bills).map((d) => ({ ...d, branchId: d.roomId === 3 ? 2 : 1 }))
        if (path.startsWith('/invoices')) return { invoices: bills, pending: [] }
        return [
          room(1, 'P101', 1, { tenantName: 'An', branchId: 1 }),
          room(2, 'P102', 1, { branchId: 1 }),
          room(3, 'P101', 1, { tenantName: 'Bình', branchId: 2 }),
          room(4, 'P102', 1, { branchId: 2 })
        ].slice(0, emptySecond ? 2 : 4)
      })

    it('a branch without rooms says so', async () => {
      emptySecond = true
      serveTwo()
      useBranch.setState({ branchId: null })
      await renderPage()
      expect(within(await card('Cơ sở Hai')).getByText('Chưa có phòng nào.')).toBeInTheDocument()
    })

    it('one card per branch, Mở <tên> picks that branch', async () => {
      const user = userEvent.setup()
      serveTwo()
      useBranch.setState({ branchId: null })
      await renderPage()
      await screen.findByRole('button', { name: 'Mở Cơ sở Hai' })
      expect(screen.getByRole('button', { name: 'Mở Nhà chính' })).toBeInTheDocument()
      expect(vi.mocked(api)).toHaveBeenCalledWith('GET', expect.stringMatching(/^\/stats\/branches\?month=2026-12$/))
      await user.click(screen.getByRole('button', { name: 'Mở Cơ sở Hai' }))
      expect(useBranch.getState().branchId).toBe(2)
    })

    it('"Tất cả": to-dos and vacant rooms say which branch, since P101 is in both', async () => {
      serveTwo()
      useBranch.setState({ branchId: null })
      await renderPage()
      const todo = within(await card('Còn nợ, tính mọi tháng'))
      await waitFor(() => expect(todo.getAllByRole('listitem')).toHaveLength(2))
      expect(todo.getAllByRole('listitem').map((d) => d.textContent)).toEqual([
        'Phòng P101, Khách 3 · Cơ sở HaiNợ tháng 12 · 0901000000700.000 đGọi P101 Cơ sở Hai Khách 3Thu tiền P101 Cơ sở Hai Khách 3',
        'Phòng P101, Khách 1 · Nhà chínhNợ tháng 12 · 0901000000500.000 đGọi P101 Nhà chính Khách 1Thu tiền P101 Nhà chính Khách 1'
      ])
      expect(screen.getByRole('heading', { name: 'Phòng theo chi nhánh tháng 12/2026' })).toBeInTheDocument()
      const main = await card('Nhà chính')
      expect(main).toHaveTextContent('Đã thu 1.000.000 đ')
      expect(within(main).getByRole('link', { name: /P102/ })).toBeInTheDocument()
    })

    it('"Tất cả": the name on a debt switches to its branch before opening the room', async () => {
      const user = userEvent.setup()
      serveTwo()
      useBranch.setState({ branchId: null })
      await renderPage()
      const todo = within(await card('Còn nợ, tính mọi tháng'))
      await user.click(todo.getByRole('link', { name: 'Phòng P101, Khách 3' }))
      expect(useBranch.getState().branchId).toBe(2)
      expect(useMonth.getState().room).toBe(3)
    })

    it('"Tất cả": the charts stack one colour per branch', async () => {
      vi.stubGlobal(
        'ResizeObserver',
        class {
          constructor(cb: () => void) {
            cb()
          }
          observe() {}
          disconnect() {}
        }
      )
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(600)
      const user = userEvent.setup()
      const split = [
        {
          ...series[0],
          branches: [
            { id: 1, collected: 3_000_000, outstanding: 500_000, electricUsage: 70, waterUsage: 5 },
            { id: 2, collected: 0, outstanding: 1_000_000, electricUsage: 30, waterUsage: 4 }
          ]
        }
      ]
      serveTwo()
      const base = vi.mocked(api).getMockImplementation()!
      vi.mocked(api).mockImplementation(async (m, path, ...rest) =>
        path.startsWith('/stats?')
          ? { collected: 3_000_000, outstanding: 1_500_000, series: split }
          : base(m, path, ...rest)
      )
      useBranch.setState({ branchId: null })
      await renderPage()
      const chart = (await screen.findByRole('group', { name: 'Doanh thu và chi 12 tháng' })).closest(
        'figure'
      ) as HTMLElement
      await user.hover(within(chart).getAllByRole('button')[0])
      expect(within(chart).getByRole('status')).toHaveTextContent('Nhà chính: 3.500.000 đ')
      expect(within(chart).getByRole('status')).toHaveTextContent('Cơ sở Hai: 1.000.000 đĐã chi: 400.000 đ')
    })

    it('one branch selected: no branch names in the to-dos', async () => {
      serveTwo()
      useBranch.setState({ branchId: 1, last: 1 })
      await renderPage()
      await screen.findByText('Còn nợ, tính mọi tháng')
      expect(within(await card('Còn nợ, tính mọi tháng')).queryByText(/Nhà chính/)).toBeNull()
    })

    it('has no branch switcher of its own: the header chip and the picker page choose the branch', async () => {
      serveTwo()
      useBranch.setState({ branchId: 1, last: 1 })
      await renderPage()
      await screen.findByRole('button', { name: 'Tháng trước' })
      expect(screen.queryByRole('button', { name: /^Chi nhánh:/ })).toBeNull()
    })
  })
})
