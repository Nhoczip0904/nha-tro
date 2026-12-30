import { toast as sonner } from 'sonner'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  type AnyRouter
} from '@tanstack/react-router'
import { api } from '@/lib/api'
import { useBranch } from '@/lib/branch-store'
import { formatMoney } from '@/lib/calc'
import { useMonth } from '@/lib/month-store'
import { closeOverlays, Dialogs } from '@/components/Dialogs'
import { STATUS_TEXT } from '@/components/StatusBadge'
import { Toast } from '@/components/Toast'
import { drafts } from './drafts'
import { invoicesKey } from './useInvoicesView'
import { InvoicesPage } from './InvoicesPage'

vi.mock('@/lib/api', async (orig) => ({ ...(await orig<typeof import('@/lib/api')>()), api: vi.fn() }))
const mockApi = vi.mocked(api)

const MONTH = '2026-12'
const rooms = [
  {
    id: 1,
    name: 'P101',
    floor: 1,
    isActive: true,
    tenantName: 'An',
    phone: null,
    tenants: [],
    fees: [{ feeId: 1, name: 'Rác', amount: 20000 }]
  },
  {
    id: 2,
    name: 'P102',
    floor: 1,
    isActive: true,
    tenantName: 'Bình Đặng',
    phone: null,
    tenants: [{ id: 7, name: 'Bình Đặng', phone: null, isMain: true }],
    fees: []
  },
  { id: 3, name: 'P103', floor: 1, isActive: true, tenantName: null, phone: null, tenants: [], fees: [] }
]
const base = (o: object) => ({
  id: 5,
  branchId: 1,
  roomId: 1,
  roomName: 'P101',
  month: MONTH,
  tenantName: 'An',
  phone: null,
  rent: 3_100_000,
  oldElectric: 100,
  newElectric: 110,
  electricPrice: 3500,
  oldWater: 20,
  newWater: 25,
  waterPrice: 15000,
  fees: [] as { name: string; amount: number }[],
  total: 3_210_000,
  paidAt: null as string | null,
  isLatest: true,
  canDelete: true,
  closing: false,
  fromDate: null as string | null,
  toDate: null as string | null,
  days: 31,
  monthDays: 31,
  ...o
})
type Pay = { batchId: string; amount: number; paidOn: string; method: 'cash' | 'bank' | 'deposit' }
// A bill marked paid has all its money in, unless a test says otherwise.
const inv = (o: object) => {
  const i = base(o)
  return { paid: i.paidAt ? i.total : 0, payments: [] as Pay[], oldDebt: [] as { month: string; owed: number }[], ...i }
}
// What the server does after money moves.
const settle = (i: ReturnType<typeof inv>) => {
  i.paid = i.payments.reduce((a, p) => a + p.amount, 0)
  i.paidAt = i.paid >= i.total ? '2026-12-18T03:00:00Z' : null
}
const debtsOf = (list: ReturnType<typeof inv>[]) =>
  list
    .filter((i) => i.paid < i.total)
    .map((i) => ({
      roomId: i.roomId,
      roomName: i.roomName,
      branchId: 1,
      tenantName: i.tenantName,
      phone: null,
      total: i.total - i.paid,
      months: [{ invoiceId: i.id, month: i.month, owed: i.total - i.paid }]
    }))
const pendingRoom = {
  branchId: 1,
  electricPrice: 3500,
  waterPrice: 15000,
  roomId: 1,
  roomName: 'P101',
  tenantName: 'An',
  monthlyRent: 3_100_000,
  oldElectric: 100,
  oldWater: 20,
  fees: [{ name: 'Rác', amount: 20000 }],
  days: 31,
  monthDays: 31
}
const pendingTwo = { ...pendingRoom, roomId: 2, roomName: 'P102', tenantName: 'Bình Đặng', fees: [] }

let invoices: ReturnType<typeof inv>[]
let pending: (typeof pendingRoom & {
  waterMode?: 'person' | 'room' | 'none'
  people?: number
  incidents?: object[]
  heldIncidents?: object[]
  previous?: object
  saved?: object | null
})[]
let hold: Promise<void> | null // makes pay/unpay wait
let failPay: string | null
let bank: { bankBin: string | null; accountNo: string | null; accountName: string | null }
let bankGate: Promise<void> | null = null
let bankFail: string | null = null
const BANK = { bankBin: '970436', accountNo: '0123456789', accountName: 'NGUYEN VAN A' }
let holdFetch: Promise<void> | null // makes the month fetch answer late, with what it saw when asked
const calls = () => mockApi.mock.calls.map(([m, p]) => `${m} ${p}`)

afterEach(() =>
  act(() => {
    closeOverlays()
    sonner.dismiss() // toasts live in a global store too
  })
) // the overlay store outlives a test
beforeEach(() => {
  useMonth.setState({ month: MONTH, room: null })
  useBranch.setState({ branchId: 1 })
  drafts.clear()
  invoices = []
  pending = []
  hold = null
  failPay = null
  bank = { bankBin: null, accountNo: null, accountName: null }
  bankGate = null
  bankFail = null
  holdFetch = null
  mockApi.mockReset()
  mockApi.mockImplementation((async (method: string, path: string, body?: unknown) => {
    if (path === '/settings/bank?branchId=1') {
      await bankGate
      if (bankFail) throw new Error(bankFail)
      return bank
    }
    if (path === '/branches') return [{ id: 1, name: 'Nhà chính', address: null, position: 0, rooms: 3 }]
    if (path.startsWith('/power-bill')) {
      const billedAmount = invoices.reduce((a, i) => a + (i.newElectric - i.oldElectric) * i.electricPrice, 0)
      return { kwh: null, amount: null, version: null, billedKwh: 0, billedAmount, over: null }
    }
    if (path === '/branches') return [{ id: 1, name: 'Nhà chính', address: null, position: 0, rooms: 3 }]
    if (path === '/settings?branchId=1') return { electricPrice: 3500, waterPrice: 15000 }
    if (path === '/fees?branchId=1') return [{ id: 1, name: 'Rác', amount: 20000, roomCount: 1 }]
    if (path === '/rooms?branchId=1') return rooms
    if (path.startsWith('/invoices?month=')) {
      const seen = structuredClone({ invoices, pending })
      await holdFetch
      return seen
    }
    if (path === '/debts?branchId=1') return debtsOf(invoices)
    const collect = /^\/rooms\/(\d+)\/payments$/.exec(path)
    if (collect) {
      await hold
      if (failPay) throw new Error(failPay)
      const b = body as Pay
      const i = invoices.find((x) => x.roomId === Number(collect[1]) && x.paid < x.total)!
      i.payments.push({ batchId: b.batchId, amount: b.amount, paidOn: b.paidOn, method: b.method })
      settle(i)
      return { batchId: b.batchId, invoices: [i] }
    }
    const batch = /^\/payments\/(.+)$/.exec(path)
    if (batch) {
      if (failPay) throw new Error(failPay)
      for (const i of invoices) {
        i.payments = i.payments.filter((p) => p.batchId !== batch[1])
        settle(i)
      }
      return null
    }
    const m = /^\/invoices\/(\d+)\/(pay|unpay)$/.exec(path)
    if (m) {
      await hold
      if (failPay) throw new Error(failPay)
      const i = invoices.find((x) => x.id === Number(m[1]))!
      i.paidAt = m[2] === 'pay' ? '2026-12-18T03:00:00Z' : null
      i.paid = m[2] === 'pay' ? i.total : 0
      if (m[2] === 'unpay') i.payments = []
      return i
    }
    if (method === 'POST' && path === '/invoices') {
      const b = body as { roomId: number }
      const made = inv({
        id: 9,
        roomId: b.roomId,
        roomName: rooms.find((r) => r.id === b.roomId)!.name,
        total: 3_000_000
      })
      invoices.push(made)
      pending = pending.filter((p) => p.roomId !== b.roomId)
      return made
    }
    if (method === 'PUT') {
      const i = invoices.find((x) => `/invoices/${x.id}` === path)!
      Object.assign(i, { newElectric: (body as { newElectric: number }).newElectric, total: 3_300_000 })
      return i
    }
    if (method === 'DELETE') {
      invoices = invoices.filter((x) => `/invoices/${x.id}` !== path)
      return null
    }
    throw new Error(`unmocked ${method} ${path} ${JSON.stringify(body)}`)
  }) as typeof api)
})

let client: QueryClient
let router: AnyRouter
function renderPage(queries: { staleTime?: number } = {}) {
  const root = createRootRoute({
    component: () => (
      <>
        <Outlet />
        <Dialogs />
        <Toast />
      </>
    )
  })
  const route = createRoute({ getParentRoute: () => root, path: '/hoa-don', component: InvoicesPage })
  const readings = createRoute({ getParentRoute: () => root, path: '/hoa-don/ghi-so', component: () => 'trang ghi số' })
  router = createRouter({
    routeTree: root.addChildren([route, readings]),
    history: createMemoryHistory({ initialEntries: ['/hoa-don'] })
  })
  client = new QueryClient({ defaultOptions: { queries: { retry: false, ...queries } } })
  return render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
}
const tile = (name: string) => screen.findByRole('button', { name: new RegExp(`^${name}\\b`) })
const panel = (name: string) => screen.findByRole('complementary', { name: `Phòng ${name}` })
const fillReadings = async (user: ReturnType<typeof userEvent.setup>, room = 'P101', e = '110', w = '25') => {
  await user.type(await screen.findByLabelText(`Số điện mới, phòng ${room}`), e)
  await user.type(screen.getByLabelText(`Số nước mới, phòng ${room}`), w)
}

describe('sơ đồ phòng', () => {
  it('draws a tile per room by floor with its state', async () => {
    pending = [pendingRoom]
    invoices = [inv({ id: 6, roomId: 2, roomName: 'P102', tenantName: 'Bình Đặng', paidAt: '2026-12-18T03:00:00Z' })]
    renderPage()
    expect(await tile('P101')).toHaveAttribute('data-state', 'todo')
    expect(await tile('P102')).toHaveAttribute('data-state', 'paid')
    expect(await tile('P103')).toHaveAttribute('data-state', 'vacant')
    expect(screen.getByText('Tầng 1')).toBeInTheDocument()
  })

  it('owed and paid tiles differ in words and look, not only colour', async () => {
    pending = [pendingRoom]
    invoices = [
      inv({ id: 6, roomId: 2, roomName: 'P102', total: 3_480_000, paidAt: '2026-12-18T03:00:00Z' }),
      inv({ id: 7, roomId: 3, roomName: 'P103', total: 467_000 })
    ]
    renderPage()
    expect(await tile('P101')).toHaveTextContent(/^P101Nhập số/)
    const paid = await tile('P102')
    expect(paid).toHaveTextContent(/^P102đã thu, An, đã thu$/) // no amount; the check is an icon
    expect(paid.querySelector('svg[aria-hidden="true"]')).not.toBeNull()
    expect(paid).toHaveClass('bg-muted', 'text-muted-foreground')
    expect(paid.className).not.toMatch(/border-b-/)
    const owed = await tile('P103')
    expect(owed).toHaveTextContent(/^P103nợ 467k/)
    expect(owed).toHaveTextContent(`còn nợ ${formatMoney(467_000)}`)
    expect(owed).toHaveClass('border-b-4', 'border-b-owe')
  })

  it('the legend counts rooms per kind and hides kinds with none', async () => {
    pending = [pendingRoom]
    invoices = [inv({ id: 6, roomId: 2, roomName: 'P102', paidAt: '2026-12-18T03:00:00Z' })]
    renderPage()
    await tile('P101')
    const legend = screen.getByRole('list', { name: 'Chú thích màu' })
    const items = within(legend)
      .getAllByRole('listitem')
      .map((li) => li.textContent)
    expect(items).toEqual([`${STATUS_TEXT.todo}1`, `${STATUS_TEXT.paid}1`, `${STATUS_TEXT.vacant}1`])
  })

  it('shows the three numbers of the month', async () => {
    pending = [pendingRoom]
    invoices = [
      inv({ id: 6, roomId: 2, roomName: 'P102', total: 1_000_000, paidAt: '2026-12-18T03:00:00Z' }),
      inv({ id: 7, roomId: 3, roomName: 'P103', total: 500_000 })
    ]
    renderPage()
    const owed = await screen.findByText('Còn nợ')
    expect(owed.parentElement).toHaveTextContent(formatMoney(500_000))
    expect(screen.getAllByText('Đã thu').find((e) => e.tagName === 'P')!.parentElement).toHaveTextContent(
      formatMoney(1_000_000)
    )
    expect(screen.getByText('Chưa lập').parentElement).toHaveTextContent('1 phòng')
    // phones: one row of three, short money
    expect(owed.closest('.stats')).toHaveClass('grid-cols-3')
    expect(within(owed.parentElement!).getByText('500k')).toHaveClass('md:hidden')
  })
})

describe('lối vào ghi số và gửi', () => {
  const read = (newElectric: number | null, newWater: number | null) => ({
    newElectric,
    newWater,
    fees: [],
    version: 1
  })
  const noted = (roomId: number, roomName: string) => ({ ...pendingRoom, roomId, roomName, saved: read(110, 25) })
  const owing = (id: number, o: object = {}) => inv({ id, roomId: id, roomName: `P${id}`, ...o })
  const line = () => screen.queryByText(/(chưa ghi số|đã ghi số chờ lập|chưa gửi)/, { selector: 'p' })
  const fill = () => screen.queryByRole('link', { name: 'Ghi số và lập' })
  const send = () => screen.queryByRole('link', { name: /^Gửi lần lượt/ })

  it('counts rooms still to note, noted ones and unsent invoices, and links to both pages', async () => {
    pending = [pendingRoom, noted(2, 'P102'), noted(3, 'P103')]
    invoices = [
      owing(11),
      owing(12),
      owing(13),
      owing(14, { paid: 1000 }),
      owing(15, { sentAt: '2026-12-20T03:00:00Z' }),
      owing(16, { paidAt: '2026-12-18T03:00:00Z' })
    ]
    renderPage()
    await tile('P101')
    expect(line()).toHaveTextContent(/^1 phòng chưa ghi số, 2 phòng đã ghi số chờ lập, 4 hóa đơn chưa gửi\.$/)
    expect(fill()).toHaveAttribute('href', '/hoa-don/ghi-so')
    expect(send()).toHaveAccessibleName('Gửi lần lượt 4')
    expect(send()).toHaveAttribute('href', '/hoa-don/gui')
  })

  it('leaves out a part that is 0, and the send button when nothing is unsent', async () => {
    pending = [noted(2, 'P102')]
    invoices = [owing(11, { sentAt: '2026-12-20T03:00:00Z' })]
    renderPage()
    await tile('P102')
    expect(line()).toHaveTextContent(/^1 phòng đã ghi số chờ lập\.$/)
    expect(fill()).toBeInTheDocument()
    expect(send()).not.toBeInTheDocument()
  })

  it('hides the fill button when no room is pending', async () => {
    invoices = [owing(11)]
    renderPage()
    await tile('P11')
    expect(line()).toHaveTextContent(/^1 hóa đơn chưa gửi\.$/)
    expect(fill()).not.toBeInTheDocument()
    expect(send()).toBeInTheDocument()
  })

  it('hides the whole line when there is nothing left', async () => {
    invoices = [owing(11, { paidAt: '2026-12-18T03:00:00Z' })]
    renderPage()
    await tile('P11')
    expect(line()).not.toBeInTheDocument()
    expect(fill()).not.toBeInTheDocument()
    expect(send()).not.toBeInTheDocument()
  })

  it('a room with both readings saved says "Đã ghi số" with a green border, one reading is not enough', async () => {
    pending = [noted(1, 'P101'), { ...pendingRoom, roomId: 2, roomName: 'P102', saved: read(110, null) }]
    renderPage()
    const done = await tile('P101')
    expect(done).toHaveTextContent(/^P101Đã ghi số, An, đã ghi số$/)
    expect(done).toHaveClass('border-brand-700')
    expect(done.className).not.toMatch(/border-b-/)
    const half = await tile('P102')
    expect(half).toHaveTextContent(/^P102Nhập số, An, chưa nhập số$/)
    expect(half).not.toHaveClass('border-brand-700')
    const legend = within(screen.getByRole('list', { name: 'Chú thích màu' }))
      .getAllByRole('listitem')
      .map((li) => li.textContent)
    expect(legend).toEqual([`${STATUS_TEXT.todo}1`, 'Đã ghi số1', `${STATUS_TEXT.vacant}1`])
  })

  it('a noted room that still owes keeps the owe look', async () => {
    pending = [noted(1, 'P101')]
    invoices = [inv({ id: 6, closing: true, total: 467_000 })]
    renderPage()
    const owed = await tile('P101')
    expect(owed).toHaveAttribute('data-state', 'owe')
    expect(owed).toHaveTextContent(/^P101nợ 467k/)
    expect(owed).toHaveClass('border-b-owe')
  })

  it('shows fresh numbers on return after bills were made elsewhere', async () => {
    pending = [noted(2, 'P102')]
    renderPage({ staleTime: Infinity }) // only the invalidation may bring the new numbers
    await tile('P102')
    const user = userEvent.setup()
    await user.click(screen.getByRole('link', { name: 'Ghi số và lập' }))
    await screen.findByText('trang ghi số')
    pending = []
    invoices = [owing(2)]
    await act(() => client.invalidateQueries({ queryKey: invoicesKey(MONTH, 1) }))
    await act(() => router.navigate({ to: '/hoa-don' }))
    await waitFor(() => expect(line()).toHaveTextContent(/^1 hóa đơn chưa gửi\.$/))
    expect(fill()).not.toBeInTheDocument()
  })
})

describe('lập hóa đơn trong ngăn', () => {
  it('a pending tile opens the form: old readings, live total, Lập locked until both readings are typed', async () => {
    pending = [pendingRoom]
    renderPage()
    const user = userEvent.setup()
    await user.click(await tile('P101'))
    const side = await panel('P101')
    expect(within(side).getByText('Số cũ 100')).toBeInTheDocument()
    expect(within(side).getByText('Số cũ 20')).toBeInTheDocument()
    const lap = within(side).getByRole('button', { name: /^Lập hóa đơn/ })
    expect(lap).toBeDisabled()
    await user.type(within(side).getByLabelText('Số điện mới, phòng P101'), '110')
    expect(lap).toBeDisabled()
    await user.type(within(side).getByLabelText('Số nước mới, phòng P101'), '25')
    expect(lap).toBeEnabled()
    // 3.100.000 + 10 kWh x 3.500 + 5 m3 x 15.000 + Rác 20.000
    expect(side.querySelector('output.total')).toHaveTextContent(formatMoney(3_230_000))
    await user.clear(within(side).getByLabelText('Số điện mới, phòng P101'))
    await user.type(within(side).getByLabelText('Số điện mới, phòng P101'), '120')
    expect(side.querySelector('output.total')).toHaveTextContent(formatMoney(3_265_000))
  })

  it('the first field is focused when a room opens', async () => {
    pending = [pendingRoom]
    renderPage()
    await userEvent.click(await tile('P101'))
    await waitFor(() => expect(screen.getByLabelText('Số điện mới, phòng P101')).toHaveFocus())
  })

  it('posts readings, the monthly fees and the shortened days, then toasts and shows the new invoice', async () => {
    pending = [pendingRoom]
    renderPage()
    const user = userEvent.setup()
    await user.click(await tile('P101'))
    await fillReadings(user)
    const days = screen.getByLabelText(/Số ngày tính tiền phòng/)
    await user.clear(days)
    await user.type(days, '15')
    await user.click(screen.getByRole('button', { name: /^Lập hóa đơn/ }))
    await waitFor(() =>
      expect(mockApi).toHaveBeenCalledWith('POST', '/invoices', {
        readingVersion: 0,
        roomId: 1,
        month: MONTH,
        newElectric: 110,
        newWater: 25,
        monthlyFees: [{ name: 'Rác', amount: 20000 }],
        fees: [],
        days: 15
      })
    )
    expect(await screen.findByText(`Đã lập hóa đơn phòng P101: ${formatMoney(3_000_000)}.`)).toBeInTheDocument()
    const side = await panel('P101')
    expect(await within(side).findByRole('button', { name: /^Thu tiền/ })).toBeInTheDocument()
  })

  describe('dùng gấp nhiều lần tháng trước', () => {
    const previous = { electric: 95, water: 4, days: 30 }
    const line = 'Điện gấp 5 lần tháng trước (95 → 475 kWh)'
    const question = 'Điện gấp 5 lần tháng trước, vẫn lập?'
    const start = async (next = [] as typeof pending) => {
      pending = [{ ...pendingRoom, previous }, ...next]
      renderPage()
      const user = userEvent.setup()
      await user.click(await tile('P101'))
      return user
    }

    it('says so in one line and asks once before saving; "Xem lại số" goes back to the reading', async () => {
      const user = await start()
      await fillReadings(user, 'P101', '575')
      expect(screen.getByText(line)).toBeInTheDocument()
      expect(screen.queryByText(question)).not.toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: /^Lập hóa đơn/ }))
      expect(screen.getByText(question)).toBeInTheDocument()
      expect(calls()).not.toContain('POST /invoices')
      const back = screen.getByRole('button', { name: 'Xem lại số' })
      expect(back).toHaveFocus()
      await user.click(back)
      expect(screen.queryByText(question)).not.toBeInTheDocument()
      expect(screen.getByLabelText('Số điện mới, phòng P101')).toHaveFocus()
      await user.click(screen.getByRole('button', { name: /^Lập hóa đơn/ }))
      await user.click(screen.getByRole('button', { name: 'Vẫn lập' }))
      await waitFor(() => expect(calls().filter((c) => c === 'POST /invoices')).toHaveLength(1))
    })

    it('Enter asks too, and a second Enter does not save', async () => {
      const user = await start()
      await fillReadings(user, 'P101', '575', '25{Enter}{Enter}')
      expect(screen.queryByText(question)).not.toBeInTheDocument()
      expect(screen.getByLabelText('Số điện mới, phòng P101')).toHaveFocus()
      expect(calls()).not.toContain('POST /invoices')
    })

    it('"Lập & phòng kế" still opens the next room after the question', async () => {
      const user = await start([pendingTwo])
      await fillReadings(user, 'P101', '575')
      await user.click(screen.getByRole('button', { name: /^Lập & phòng kế/ }))
      await user.click(screen.getByRole('button', { name: 'Vẫn lập' }))
      expect(await screen.findByLabelText('Số điện mới, phòng P102')).toBeInTheDocument()
    })

    it('the second click of a double click does not answer the question', async () => {
      const user = await start()
      await fillReadings(user, 'P101', '575')
      await user.click(screen.getByRole('button', { name: /^Lập & phòng kế/ }))
      fireEvent.click(screen.getByRole('button', { name: 'Vẫn lập' }), { detail: 2 })
      expect(screen.getByText(question)).toBeInTheDocument()
      expect(calls()).not.toContain('POST /invoices')
    })

    it('the question goes away when the reading is changed', async () => {
      const user = await start()
      await fillReadings(user, 'P101', '575')
      await user.click(screen.getByRole('button', { name: /^Lập hóa đơn/ }))
      const e = screen.getByLabelText('Số điện mới, phòng P101')
      await user.clear(e)
      await user.type(e, '200')
      expect(screen.queryByText(/vẫn lập\?/)).not.toBeInTheDocument()
      await user.click(screen.getByRole('button', { name: /^Lập hóa đơn/ }))
      await waitFor(() => expect(calls()).toContain('POST /invoices'))
    })
  })

  it('the days stepper moves one day and stays within 1..days', async () => {
    pending = [{ ...pendingRoom, days: 10 }]
    renderPage()
    const user = userEvent.setup()
    await user.click(await tile('P101'))
    const days = screen.getByLabelText(/Số ngày tính tiền phòng/)
    await user.click(screen.getByRole('button', { name: 'Bớt một ngày' }))
    expect(days).toHaveValue(9)
    await user.click(screen.getByRole('button', { name: 'Thêm một ngày' }))
    await user.click(screen.getByRole('button', { name: 'Thêm một ngày' }))
    expect(days).toHaveValue(10)
  })

  it('leaves a fee that is switched off out of the monthly fees', async () => {
    pending = [pendingRoom]
    renderPage()
    const user = userEvent.setup()
    await user.click(await tile('P101'))
    await fillReadings(user)
    await user.click(screen.getByRole('switch', { name: /Rác/ }))
    await user.click(screen.getByRole('button', { name: /^Lập hóa đơn/ }))
    await waitFor(() => expect(calls()).toContain('POST /invoices'))
    expect(mockApi.mock.calls.find(([, p]) => p === '/invoices')![2]).toMatchObject({ monthlyFees: [] })
  })

  it('"Lập & phòng kế" posts the same body and opens the next pending room', async () => {
    pending = [pendingRoom, pendingTwo]
    renderPage()
    const user = userEvent.setup()
    await user.click(await tile('P101'))
    await fillReadings(user)
    await user.click(screen.getByRole('button', { name: /^Lập & phòng kế/ }))
    await waitFor(() =>
      expect(mockApi).toHaveBeenCalledWith('POST', '/invoices', {
        readingVersion: 0,
        roomId: 1,
        month: MONTH,
        newElectric: 110,
        newWater: 25,
        monthlyFees: [{ name: 'Rác', amount: 20000 }],
        fees: []
      })
    )
    const side = await panel('P102')
    expect(within(side).getByLabelText('Số điện mới, phòng P102')).toBeInTheDocument()
  })

  const entering = () => document.querySelector('[data-enter]')

  it('only "Lập & phòng kế" slides the next room in, and only once', async () => {
    pending = [pendingRoom, pendingTwo]
    renderPage()
    const user = userEvent.setup()
    await user.click(await tile('P101'))
    await screen.findByLabelText('Số điện mới, phòng P101')
    expect(entering()).toBeNull() // picked by hand
    await fillReadings(user)
    await user.click(screen.getByRole('button', { name: /^Lập & phòng kế/ }))
    const field = await screen.findByLabelText('Số điện mới, phòng P102')
    expect(field).toHaveFocus()
    expect(entering()).toContainElement(field)
    expect(entering()).toHaveClass('motion-safe:animate-in')
    await act(async () => {
      await client.refetchQueries()
    })
    expect(entering()).toContainElement(field) // the same element: nothing replays
    fireEvent(entering()!, new Event('webkitAnimationEnd', { bubbles: true })) // the name React listens for in jsdom
    expect(entering()).toBeNull()
  })

  it('a room picked by hand, or with N, does not slide in', async () => {
    pending = [pendingRoom, pendingTwo]
    renderPage()
    const user = userEvent.setup()
    await user.click(await tile('P101'))
    await fillReadings(user)
    await user.click(screen.getByRole('button', { name: /^Lập & phòng kế/ }))
    await screen.findByLabelText('Số điện mới, phòng P102')
    await user.click(await tile('P101'))
    await panel('P101')
    expect(entering()).toBeNull()
    await user.click(await tile('P102'))
    await panel('P102')
    expect(entering()).toBeNull()
  })

  it('"Lập & phòng kế" closes the panel when no room is left', async () => {
    pending = [pendingRoom]
    renderPage()
    const user = userEvent.setup()
    await user.click(await tile('P101'))
    await fillReadings(user)
    await user.click(screen.getByRole('button', { name: /^Lập & phòng kế/ }))
    await waitFor(() => expect(calls()).toContain('POST /invoices'))
    await waitFor(() => expect(screen.queryByRole('complementary')).not.toBeInTheDocument())
    await waitFor(async () => expect(await tile('P101')).toHaveFocus())
  })

  it('keeps what was typed when another room is picked and back', async () => {
    pending = [pendingRoom, pendingTwo]
    renderPage()
    const user = userEvent.setup()
    await user.click(await tile('P101'))
    await user.type(await screen.findByLabelText('Số điện mới, phòng P101'), '123')
    await user.click(await tile('P102'))
    expect(await screen.findByLabelText('Số điện mới, phòng P102')).toHaveValue('')
    await user.click(await tile('P101'))
    expect(await screen.findByLabelText('Số điện mới, phòng P101')).toHaveValue('123')
    expect(await tile('P101')).toHaveAttribute('data-draft', 'true')
  })

  it('Esc closes the panel and puts focus back on the tile', async () => {
    pending = [pendingRoom]
    renderPage()
    const user = userEvent.setup()
    await user.click(await tile('P101'))
    await screen.findByLabelText('Số điện mới, phòng P101')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('complementary')).not.toBeInTheDocument()
    await waitFor(async () => expect(await tile('P101')).toHaveFocus())
  })
})

describe('phòng trống, phòng đã có hóa đơn', () => {
  it('a vacant tile offers a tenant form for that room', async () => {
    pending = [pendingRoom]
    renderPage()
    const user = userEvent.setup()
    await user.click(await tile('P103'))
    await user.click(await screen.findByRole('button', { name: 'Thêm người thuê' }))
    const dlg = await screen.findByRole('dialog')
    expect(within(dlg).getByRole('heading', { name: 'Thêm người thuê' })).toBeInTheDocument()
    expect(within(dlg).getByLabelText('Phòng')).toHaveValue('3')
    expect(location.hash).not.toBe('#/nguoi-thue')
  })

  it('"Trả cả phòng" sits after the bills of a room with people and opens the form for that room', async () => {
    renderPage()
    const user = userEvent.setup()
    await user.click(await tile('P103'))
    expect(within(await panel('P103')).queryByRole('button', { name: /Trả cả phòng/ })).not.toBeInTheDocument()
    await user.click(await tile('P102'))
    const btn = within(await panel('P102')).getByRole('button', { name: /^Trả cả phòng/ })
    expect(btn).toHaveTextContent('Trả cả phòng')
    // not the first action: it comes after the bill blocks
    const form = within(await panel('P102')).getByText('Phòng này chưa có hóa đơn trong tháng này.')
    expect(form.compareDocumentPosition(btn) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await user.click(btn)
    const dlg = await screen.findByRole('dialog')
    expect(within(dlg).getByRole('heading', { name: 'Trả cả phòng P102?' })).toBeInTheDocument()
    expect(within(dlg).getByText('Bình Đặng')).toBeInTheDocument()
  })

  it('a room with an invoice shows its details and Thu tiền', async () => {
    invoices = [inv({ fees: [{ name: 'Rác', amount: 20000 }], total: 3_230_000 })]
    renderPage()
    await userEvent.click(await tile('P101'))
    const side = await panel('P101')
    const box = side.querySelector<HTMLElement>('.money-box')!
    expect(box).toHaveTextContent(`Còn nợ${formatMoney(3_230_000)}`)
    expect(within(side).getByRole('heading', { name: 'Chi tiết hóa đơn' })).toBeInTheDocument()
    expect(within(side).getAllByText(/An/, { selector: 'p, strong' })).toHaveLength(1) // the name is said once
    expect(within(side).getByText('Điện')).toBeInTheDocument()
    expect(within(side).getByText('Rác')).toBeInTheDocument()
    expect(within(side).getByRole('button', { name: /^Thu tiền\s*phòng P101$/ })).toBeInTheDocument()
    expect(within(side).getByRole('button', { name: /^In phiếu/ })).toBeInTheDocument()
  })

  it('a room with a closing invoice and a new tenant shows both invoices, each paid on its own', async () => {
    invoices = [
      inv({
        id: 5,
        closing: true,
        fromDate: '2026-12-01',
        toDate: '2026-12-15',
        days: 15,
        canDelete: false,
        isLatest: false,
        total: 1_000_000
      }),
      inv({ id: 6, tenantName: 'Chi', fromDate: '2026-12-16', toDate: '2026-12-31', days: 16, total: 2_000_000 })
    ]
    renderPage()
    const user = userEvent.setup()
    await user.click(await tile('P101'))
    const side = await panel('P101')
    const blocks = within(side).getAllByRole('region')
    expect(blocks).toHaveLength(2)
    expect(within(blocks[0]).getByText(/Trả phòng/)).toBeInTheDocument()
    expect(within(blocks[1]).queryByText(/Trả phòng/)).not.toBeInTheDocument()
    await user.click(within(blocks[1]).getByRole('button', { name: /^Thu tiền/ }))
    await user.click(await within(blocks[1]).findByRole('button', { name: /^Thu đủ/ }))
    await waitFor(() =>
      expect(mockApi).toHaveBeenCalledWith(
        'POST',
        '/rooms/1/payments',
        expect.objectContaining({ tenantName: 'Chi', amount: 2_000_000 })
      )
    )
  })

  it('prints the slip of the invoice in the panel', async () => {
    const slip = document.body.appendChild(document.createElement('div'))
    slip.id = 'slip'
    const print = vi.spyOn(window, 'print').mockImplementation(() => {})
    invoices = [inv({ closing: true, fromDate: '2026-12-01', toDate: '2026-12-15', days: 15, rent: 1_500_000 })]
    renderPage()
    const user = userEvent.setup()
    await user.click(await tile('P101'))
    await user.click(await screen.findByRole('button', { name: /^In phiếu/ }))
    expect(print).toHaveBeenCalled()
    expect(slip.textContent).toContain('Hóa đơn trả phòng 12/2026')
    expect(slip.textContent).toContain('Chưa thanh toán')
    act(() => window.dispatchEvent(new Event('afterprint')))
    expect(slip.innerHTML).toBe('')
    slip.remove()
  })

  // Rác 20.000 for 1 of 31 days is 645 đ: before the rounding line a share under 500 đ was dropped, now only one of 0 đ.
  it.each([
    ['an old invoice', null, 10_000, false],
    ['an old invoice', null, 20_000, true],
    ['a new invoice', 0, 10_000, true]
  ])('%s (rounding %s) with a fee of %i left out offers it: %s', async (_, rounding, amount, offered) => {
    const fees = rooms[0].fees
    rooms[0].fees = [{ feeId: 1, name: 'Rác', amount }]
    try {
      invoices = [inv({ closing: true, fromDate: '2026-12-01', toDate: '2026-12-01', days: 1, rounding })]
      renderPage()
      await userEvent.setup().click(await tile('P101'))
      await screen.findByText(offered ? 'Chưa tính: Rác' : /^Rác: làm tròn về 0/)
      expect(!!screen.queryByRole('button', { name: /^Cộng vào hóa đơn/ })).toBe(offered)
    } finally {
      rooms[0].fees = fees
    }
  })

  describe('mã QR chuyển khoản', () => {
    const open = async (...list: ReturnType<typeof inv>[]) => {
      invoices = list
      renderPage()
      const user = userEvent.setup()
      await user.click(await tile('P101'))
      return user
    }
    it('Hiện QR shows the amount, the note and the account of an unpaid invoice', async () => {
      bank = BANK
      const user = await open(inv({ total: 3_210_000 }))
      await user.click(await screen.findByRole('button', { name: /^Hiện QR/ }))
      expect(screen.getByText('Nội dung: P101 T12 2026')).toBeInTheDocument()
      expect(screen.getByText('Vietcombank · 0123456789 · NGUYEN VAN A')).toBeInTheDocument()
      const svg = screen.getByRole('img', { name: /Mã QR thu 3\.210\.000 đ/ })
      expect(svg.tagName.toLowerCase()).toBe('svg')
      expect(svg.querySelector('path')?.getAttribute('d')).toMatch(/^M/)
      await user.click(screen.getByRole('button', { name: /^Ẩn QR/ }))
      expect(screen.queryByRole('img', { name: /Mã QR thu/ })).toBeNull()
    })
    it('no QR button once paid, or while no account is set', async () => {
      bank = BANK
      await open(inv({ paidAt: '2026-12-18T03:00:00Z' }))
      await screen.findByRole('button', { name: /^Bỏ đánh dấu đã thu/ })
      expect(screen.queryByRole('button', { name: /QR/ })).toBeNull()
      cleanup()
      bank = { bankBin: null, accountNo: null, accountName: null }
      await open(inv({}))
      const user = await screen.findByRole('button', { name: /^Thu tiền/ }).then(() => userEvent.setup())
      expect(screen.queryByRole('button', { name: /QR/ })).toBeNull()
      const slip = document.body.appendChild(document.createElement('div'))
      slip.id = 'slip'
      vi.spyOn(window, 'print').mockImplementation(() => {})
      await user.click(screen.getByRole('button', { name: /^In phiếu/ }))
      expect(slip.querySelector('.slip')).not.toBeNull()
      expect(slip.querySelector('.slip-qr')).toBeNull()
      act(() => window.dispatchEvent(new Event('afterprint')))
      slip.remove()
    })
    it('the printed slip carries the QR for an unpaid invoice', async () => {
      const slip = document.body.appendChild(document.createElement('div'))
      slip.id = 'slip'
      vi.spyOn(window, 'print').mockImplementation(() => {})
      bank = BANK
      const user = await open(
        inv({ closing: true, fromDate: '2026-12-01', toDate: '2026-12-15', days: 15, total: 1_500_000 })
      )
      await screen.findByRole('button', { name: /^Hiện QR/ })
      await user.click(screen.getByRole('button', { name: /^In phiếu/ }))
      expect(slip.querySelectorAll('.slip-qr svg')).toHaveLength(1)
      expect(slip.textContent).toContain('Vietcombank · 0123456789 · NGUYEN VAN A')
      act(() => window.dispatchEvent(new Event('afterprint')))
      slip.remove()
    })
    it('print waits while the account loads, so a slip never silently loses its QR', async () => {
      let release!: () => void
      bankGate = new Promise((resolve) => (release = resolve))
      bank = BANK
      await open(inv({}))
      const btn = await screen.findByRole('button', { name: /^In phiếu/ })
      expect(btn).toBeDisabled()
      release()
      await waitFor(() => expect(btn).toBeEnabled())
    })
    it('a failed account load says so next to print instead of printing QR-less silently', async () => {
      bankFail = 'Mất mạng.'
      await open(inv({}))
      // Said next to both print spots: the map's "In cả …" and the panel's "In phiếu".
      expect(await screen.findAllByText('Không tải được tài khoản, phiếu sẽ không có QR.')).toHaveLength(2)
      expect(screen.getByRole('button', { name: /^In phiếu/ })).toBeEnabled()
    })
  })
})

describe('thu tiền', () => {
  const cash = (batchId: string, amount: number, paidOn = '2026-12-09'): Pay => ({
    batchId,
    amount,
    paidOn,
    method: 'cash'
  })
  const open = async (o: object = {}) => {
    invoices = [inv(o)]
    renderPage()
    const user = userEvent.setup()
    await user.click(await tile('P101'))
    return { user, side: await panel('P101') }
  }
  const confirm = () => document.querySelector<HTMLElement>('#confirm')!

  it('Thu tiền opens the form in the panel; Thu đủ collects and Hoàn tác removes that batch only', async () => {
    const { user, side } = await open({ paid: 1_000_000, payments: [cash('old', 1_000_000)] })
    await user.click(within(side).getByRole('button', { name: /^Thu tiền\s*phòng P101$/ }))
    await user.click(await within(side).findByRole('button', { name: /^Thu đủ/ }))
    await waitFor(async () => expect(await tile('P101')).toHaveAttribute('data-state', 'paid'))
    await user.click(await screen.findByRole('button', { name: 'Hoàn tác' }))
    await waitFor(async () => expect(await tile('P101')).toHaveAttribute('data-state', 'owe'))
    const sent = mockApi.mock.calls.find(([m]) => m === 'POST')![2] as { batchId: string; amount: number }
    expect(sent.amount).toBe(2_210_000)
    expect(calls()).toContain(`DELETE /payments/${sent.batchId}`)
    expect(calls()).not.toContain('POST /invoices/5/unpay')
    expect(invoices[0].paid).toBe(1_000_000) // the earlier collection stays
  })

  it('shows total, paid, owed, old debt and every collection of a partly paid bill', async () => {
    const { side } = await open({
      paid: 1_000_000,
      payments: [cash('old', 1_000_000)],
      oldDebt: [{ month: '2026-11', owed: 500_000 }]
    })
    const box = side.querySelector<HTMLElement>('.money-box')!
    expect(box).toHaveTextContent(`Còn nợ${formatMoney(2_210_000)}`)
    expect(box).toHaveTextContent(`Tháng này${formatMoney(3_210_000)}Đã trả${formatMoney(1_000_000)}`)
    expect(box).toHaveTextContent(`Nợ cũ tháng 11/2026${formatMoney(500_000)}`)
    expect(box).toHaveTextContent(`Phải thu cả nợ cũ${formatMoney(2_710_000)}`)
    const list = within(side).getByRole('list', { name: 'Các lần trả' })
    expect(list).toHaveTextContent(`09/12/2026 · Tiền mặt${formatMoney(1_000_000)}`)
    expect(await tile('P101')).toHaveAttribute('data-state', 'owe')
  })

  it('a paid bill is dated by the latest collection, not by paidAt', async () => {
    const { side } = await open({
      paidAt: '2026-12-18T03:00:00Z',
      payments: [cash('a', 1_000_000, '2026-12-02'), cash('b', 2_210_000, '2026-12-07')]
    })
    expect(within(side).getByText('Đã thu 07/12')).toBeInTheDocument()
  })

  it('deleting a collection warns that the whole of it goes, then deletes the batch', async () => {
    const { user, side } = await open({ paid: 1_000_000, payments: [cash('old', 1_000_000)] })
    await user.click(within(side).getByRole('button', { name: /^Xóa lần thu/ }))
    expect(
      within(confirm()).getByText(/Xóa là xóa cả lần thu, kể cả phần đã trừ vào các tháng khác/)
    ).toBeInTheDocument()
    await user.click(within(confirm()).getByRole('button', { name: 'Xóa lần thu' }))
    await waitFor(() => expect(calls()).toContain('DELETE /payments/old'))
  })

  it('money from the deposit cannot be deleted or unpaid here', async () => {
    const { side } = await open({
      paidAt: '2026-12-18T03:00:00Z',
      payments: [{ batchId: 'd', amount: 3_210_000, paidOn: '2026-12-09', method: 'deposit' }]
    })
    expect(within(side).getByText('Trừ từ tiền cọc nên không xóa riêng được.')).toBeInTheDocument()
    expect(within(side).queryByRole('button', { name: /^Xóa lần thu|^Bỏ đánh dấu/ })).toBeNull()
  })

  it('Bỏ đánh dấu đã thu asks first and names what is removed', async () => {
    const { user, side } = await open({ paidAt: '2026-12-18T03:00:00Z', payments: [cash('a', 3_210_000)] })
    await user.click(within(side).getByRole('button', { name: /^Bỏ đánh dấu đã thu\s*phòng P101$/ }))
    expect(within(confirm()).getByText(/3\.210\.000 đ \(tiền mặt, ngày 09\/12\/2026\)/)).toBeInTheDocument()
    expect(calls()).not.toContain('POST /invoices/5/unpay')
    await user.click(within(confirm()).getByRole('button', { name: 'Xóa tiền đã ghi' }))
    expect(await screen.findByText('Phòng P101 chuyển lại thành chưa thu.')).toBeInTheDocument()
    expect(calls()).toContain('POST /invoices/5/unpay')
  })
})

describe('sửa hóa đơn', () => {
  const open = async (o: object = {}) => {
    invoices = [inv({ fees: [{ name: 'Rác', amount: 20000 }], total: 3_230_000, ...o })]
    renderPage()
    const user = userEvent.setup()
    await user.click(await tile('P101'))
    const side = await panel('P101')
    await user.click(within(side).getByRole('button', { name: /^Sửa hóa đơn/ }))
    return { user, side }
  }

  it('shows old readings, rent, and the new total beside the struck old one', async () => {
    const { user, side } = await open()
    expect(within(side).getByText('Số cũ 100')).toBeInTheDocument()
    const e = within(side).getByLabelText('Số điện mới')
    await user.clear(e)
    await user.type(e, '120')
    expect(side.querySelector('output.total')).toHaveTextContent(formatMoney(3_265_000))
    expect(side.querySelector('s')).toHaveTextContent(formatMoney(3_230_000))
  })

  it('warns when the new reading is many times last month', async () => {
    const { user, side } = await open({ previous: { electric: 95, water: 4, days: 30 } })
    expect(within(side).queryByText(/tháng trước/)).not.toBeInTheDocument()
    const e = within(side).getByLabelText('Số điện mới')
    await user.clear(e)
    await user.type(e, '575')
    expect(within(side).getByText('Điện gấp 5 lần tháng trước (95 → 475 kWh)')).toBeInTheDocument()
  })

  it('saves with PUT, closes the editor and toasts', async () => {
    const { user, side } = await open()
    const e = within(side).getByLabelText('Số điện mới')
    await user.clear(e)
    await user.type(e, '120')
    await user.click(within(side).getByRole('button', { name: 'Lưu thay đổi' }))
    await waitFor(() =>
      expect(mockApi).toHaveBeenCalledWith('PUT', '/invoices/5', {
        newElectric: 120,
        newWater: 25,
        fees: [{ name: 'Rác', amount: 20000, incidentId: null }]
      })
    )
    expect(await screen.findByText(`Đã sửa hóa đơn phòng P101: ${formatMoney(3_300_000)}.`)).toBeInTheDocument()
    expect(within(side).queryByRole('button', { name: 'Lưu thay đổi' })).not.toBeInTheDocument()
  })

  // A repair line may carry the same name as a fee type: it stays a line with its repair, never a switch.
  const repaired = {
    fees: [
      { name: 'Rác', amount: 20000 },
      { name: 'Thay khóa', amount: 150000, incidentId: 7 }
    ],
    total: 3_380_000
  }
  const put = () => mockApi.mock.calls.find(([m]) => m === 'PUT')![2] as { fees: object[] }

  it('a repair line keeps its repair when it is renamed and repriced', async () => {
    const { user, side } = await open(repaired)
    const name = within(side).getByDisplayValue('Thay khóa')
    await user.clear(name)
    await user.type(name, 'Khóa mới')
    const amount = within(side).getByDisplayValue('150.000')
    await user.clear(amount)
    await user.type(amount, '100000')
    await user.click(within(side).getByRole('button', { name: 'Lưu thay đổi' }))
    await waitFor(() => expect(mockApi.mock.calls.some(([m]) => m === 'PUT')).toBe(true))
    expect(put().fees).toEqual([
      { name: 'Rác', amount: 20000, incidentId: null },
      { name: 'Khóa mới', amount: 100000, incidentId: 7 }
    ])
  })

  it('removing a repair line says it goes back to be billed next time', async () => {
    const { user, side } = await open(repaired)
    expect(within(side).queryByText(/sẽ được tính lại/)).toBeNull()
    await user.click(within(side).getByRole('button', { name: /^Bỏ khoản phí 1,/ }))
    expect(
      within(side).getByText('Đã bỏ dòng sửa chữa "Thay khóa": khoản này sẽ được tính lại vào hóa đơn sau.')
    ).toBeInTheDocument()
  })

  it('warns what was already paid before the bill is changed', async () => {
    const { side } = await open({ paidAt: '2026-12-18T03:00:00Z' })
    expect(within(side).getByText(/Khách đã trả 3\.230\.000 đ.*Tăng hóa đơn thì phần thêm còn nợ/)).toBeInTheDocument()
  })

  it.each([
    [false, /Hóa đơn bị xóa hẳn và không khôi phục được\./],
    [true, /Hóa đơn trả phòng bị xóa hẳn và không lập lại được\./]
  ])('delete asks first (closing=%s)', async (closing, text) => {
    const { user, side } = await open({
      closing,
      fromDate: closing ? '2026-12-01' : null,
      toDate: closing ? '2026-12-15' : null
    })
    await user.click(within(side).getByRole('button', { name: /^Xóa hóa đơn/ }))
    const dlg = document.querySelector<HTMLElement>('#confirm')!
    expect(within(dlg).getByRole('heading')).toHaveTextContent('Xóa hóa đơn phòng P101 tháng 12/2026?')
    expect(within(dlg).getByText(text)).toBeInTheDocument()
    await user.click(within(dlg).getByRole('button', { name: 'Giữ lại' }))
    expect(calls().some((c) => c.startsWith('DELETE'))).toBe(false)
    await user.click(within(side).getByRole('button', { name: /^Xóa hóa đơn/ }))
    await user.click(
      within(document.querySelector<HTMLElement>('#confirm')!).getByRole('button', { name: 'Xóa hóa đơn' })
    )
    await waitFor(() => expect(calls()).toContain('DELETE /invoices/5'))
  })
})

describe('bàn phím và chuyển từ trang khác', () => {
  it('/ on the map opens the list and focuses its search; it still works after focus moved away', async () => {
    pending = [pendingRoom]
    renderPage()
    const user = userEvent.setup()
    await tile('P101')
    await user.keyboard('/')
    const search = await screen.findByLabelText('Tìm phòng hoặc người thuê')
    await waitFor(() => expect(search).toHaveFocus())
    await user.click(screen.getByRole('button', { name: /^Phòng/ })) // a sort header: focus leaves the box
    expect(search).not.toHaveFocus()
    await user.keyboard('/')
    expect(search).toHaveFocus()
  })

  it('Esc is left to the browser (clears the search box) when no panel is open', async () => {
    pending = [pendingRoom]
    renderPage()
    await tile('P101')
    const ev = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    act(() => {
      document.body.dispatchEvent(ev)
    })
    expect(ev.defaultPrevented).toBe(false)
  })

  it('N opens the next room still to bill', async () => {
    pending = [pendingRoom, pendingTwo]
    renderPage()
    await tile('P101')
    await act(async () => fireEvent.keyDown(document.body, { key: 'n' }))
    expect(await panel('P101')).toBeInTheDocument()
  })

  it('N does nothing while typing in a reading field', async () => {
    pending = [pendingRoom, pendingTwo]
    renderPage()
    const user = userEvent.setup()
    await user.click(await tile('P101'))
    await user.type(await screen.findByLabelText('Số điện mới, phòng P101'), 'n')
    expect(await panel('P101')).toBeInTheDocument()
  })

  it('opens the room sent from the overview', async () => {
    pending = [pendingRoom]
    useMonth.setState({ room: 1 })
    renderPage()
    expect(await panel('P101')).toBeInTheDocument()
    expect(useMonth.getState().room).toBeNull()
  })
  it('opens a room picked (Ctrl K) while the page is already mounted, then clears it', async () => {
    pending = [pendingRoom]
    renderPage()
    await tile('P101')
    act(() => useMonth.setState({ room: 1 }))
    expect(await panel('P101')).toBeInTheDocument()
    await waitFor(() => expect(useMonth.getState().room).toBeNull())
  })
})

describe('Excel', () => {
  const button = (name: string) => screen.queryByRole('button', { name })

  it('the toolbar has an Excel menu and the print buttons on both tabs, and no "Thêm" menu', async () => {
    pending = [pendingRoom]
    invoices = [inv({ id: 8, roomId: 2, roomName: 'P102', tenantName: 'Bình Đặng' })]
    renderPage()
    const user = userEvent.setup()
    for (const tab of ['Sơ đồ', 'Danh sách']) {
      await user.click(await screen.findByRole('tab', { name: tab }))
      expect(screen.getAllByRole('button', { name: 'In cả 1 phiếu' })).toHaveLength(1)
      expect(button('Khổ giấy: A4')).toBeInTheDocument()
      expect(button('Thêm')).toBeNull()
      await user.click(screen.getByRole('button', { name: 'Excel' }))
      expect(screen.getByRole('menuitem', { name: /Tải file mẫu/ })).toBeInTheDocument()
      expect(screen.getByRole('menuitem', { name: 'Nhập từ Excel' })).toBeInTheDocument()
      expect(screen.queryAllByRole('menuitemradio')).toHaveLength(0)
      await user.keyboard('{Escape}')
    }
  })

  it('the paper button shows the size, changes it without printing, and both print buttons use it', async () => {
    const slip = document.body.appendChild(document.createElement('div'))
    slip.id = 'slip'
    const print = vi.spyOn(window, 'print').mockImplementation(() => {})
    print.mockClear() // the spy of an earlier test is reused
    invoices = [inv({ id: 8, roomId: 2, roomName: 'P102' }), inv({ id: 5, paidAt: '2026-12-05T03:00:00Z' })]
    renderPage()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Khổ giấy: A4' }))
    expect(screen.getAllByRole('menuitemradio').map((o) => o.textContent)).toEqual(['Giấy A4', 'Giấy A5'])
    await user.click(screen.getByRole('menuitemradio', { name: 'Giấy A5' }))
    expect(button('Khổ giấy: A5')).toHaveTextContent('A5')
    expect(localStorage.getItem('paper')).toBe('A5')
    expect(print).not.toHaveBeenCalled()
    for (const name of ['In cả 2 phiếu', 'In 1 phiếu chưa thu']) {
      await waitFor(() => expect(button(name)).toBeEnabled())
      await user.click(screen.getByRole('button', { name }))
      expect(slip.className).toBe('A5')
      act(() => window.dispatchEvent(new Event('afterprint')))
    }
    await user.click(screen.getByRole('button', { name: 'Khổ giấy: A5' }))
    expect(screen.getByRole('menuitemradio', { name: 'Giấy A5' })).toBeChecked()
    await user.click(screen.getByRole('menuitemradio', { name: 'Giấy A4' }))
    expect(button('Khổ giấy: A4')).toBeInTheDocument()
    slip.remove()
  })

  it('Excel shows only with rooms still to enter; printing only with invoices', async () => {
    invoices = [inv({})]
    renderPage()
    await screen.findByRole('button', { name: 'In cả 1 phiếu' })
    expect(button('Excel')).toBeNull()
    cleanup()
    invoices = []
    pending = [pendingRoom]
    renderPage()
    await screen.findByRole('button', { name: 'Excel' })
    expect(screen.queryByRole('button', { name: /^In cả|^Khổ giấy/ })).toBeNull()
  })

  it('previews a chosen file and imports it', async () => {
    pending = [pendingRoom]
    const row = {
      roomId: 1,
      roomName: 'P101',
      tenantName: 'An',
      status: 'ok',
      note: 'Số cũ đã đổi',
      error: null,
      rent: 3_100_000,
      monthlyFees: 20000,
      oldElectric: 100,
      newElectric: 110,
      oldWater: 20,
      newWater: 60,
      days: 31,
      previous: { electric: 12, water: 4, days: 30 },
      fees: [],
      incidents: [{ id: 7, title: 'Thay khóa', cost: 150_000, reportedOn: '2026-12-02' }],
      heldIncidents: [
        {
          id: 9,
          title: 'Sơn tường',
          cost: 900_000,
          reportedOn: '2026-12-01',
          reason: 'Ghi nhận đúng ngày đổi người thuê.'
        }
      ],
      rounding: -97,
      total: 3_210_000
    }
    const base = mockApi.getMockImplementation()!
    mockApi.mockImplementation((async (method: string, path: string, body?: unknown) => {
      if (path.startsWith('/invoices/import/preview')) return { rows: [row] }
      if (path === '/invoices/import?branchId=1') return { count: 1, total: 3_210_000 }
      return base(method, path, body)
    }) as typeof api)
    renderPage()
    const user = userEvent.setup()
    await screen.findByRole('button', { name: 'Excel' })
    const input = document.querySelector<HTMLInputElement>('input[type=file]')!
    fireEvent.change(input, { target: { files: [new File(['x'], 'so-dien.xlsx')] } })
    const heading = await screen.findByRole('heading', { level: 2, name: 'Nhập hóa đơn tháng 12/2026' })
    await waitFor(() => expect(heading).toHaveFocus())
    expect(screen.getAllByText(/Sửa chữa: Thay khóa/).length).toBeGreaterThan(0)
    expect(
      screen.getByText(/Chưa tính: Sơn tường 900\.000 đ\. Ghi nhận đúng ngày đổi người thuê\./)
    ).toBeInTheDocument()
    expect(screen.getByText('Nước gấp 10 lần tháng trước (4 → 40 m³)')).toBeInTheDocument()
    expect(screen.getByText('Làm tròn').parentElement).toHaveTextContent('-97 đ')
    await user.click(screen.getByRole('button', { name: 'Lập 1 hóa đơn' }))
    await waitFor(() => expect(calls()).toContain('POST /invoices/import?branchId=1'))
    expect(await screen.findByText(`Đã lập 1 hóa đơn, tổng ${formatMoney(3_210_000)}.`)).toBeInTheDocument()
  })
})

describe('dữ liệu phòng đổi khi ngăn đang mở', () => {
  it('after the closing invoice is deleted the new form is rebuilt: no stale days in the POST', async () => {
    invoices = [inv({ id: 5, closing: true, fromDate: '2026-12-01', toDate: '2026-12-15', days: 15, total: 1_000_000 })]
    pending = [{ ...pendingRoom, days: 16, fees: [] }]
    renderPage()
    const user = userEvent.setup()
    await user.click(await tile('P101'))
    const side = await panel('P101')
    await user.click(within(side).getByRole('button', { name: /^Sửa hóa đơn/ }))
    await user.click(within(side).getByRole('button', { name: /^Xóa hóa đơn/ }))
    // The server now bills the whole month again.
    mockApi.mockImplementation(
      ((impl) => async (method: string, path: string, body?: unknown) => {
        if (method === 'DELETE') pending = [{ ...pendingRoom, days: 31, fees: [] }]
        return impl(method, path, body)
      })(mockApi.getMockImplementation()! as (...a: unknown[]) => Promise<unknown>) as typeof api
    )
    await user.click(
      within(document.querySelector<HTMLElement>('#confirm')!).getByRole('button', { name: 'Xóa hóa đơn' })
    )
    await waitFor(() => expect(calls()).toContain('DELETE /invoices/5'))
    expect(await screen.findByLabelText(/tối đa 31\/31/)).toBeInTheDocument()
    await fillReadings(user)
    await user.click(await screen.findByRole('button', { name: /^Lập hóa đơn/ }))
    await waitFor(() => expect(calls()).toContain('POST /invoices'))
    const post = mockApi.mock.calls.find(([m, p]) => m === 'POST' && p === '/invoices')!
    expect(post[2]).not.toHaveProperty('days')
  })

  it('does not crash when the room fees shrink while the panel is open', async () => {
    pending = [pendingRoom]
    renderPage()
    const user = userEvent.setup()
    await user.click(await tile('P101'))
    const side = await panel('P101')
    expect(within(side).getByText('Rác')).toBeInTheDocument()
    pending = [{ ...pendingRoom, fees: [] }]
    await act(async () => fireEvent(window, new Event('focus')))
    await user.click(await tile('P101')) // reselect; nothing should throw
    await user.click(await tile('P101'))
    await user.click(await tile('P101'))
    expect(await panel('P101')).toBeInTheDocument()
  })
})

describe('tab, thứ tự phòng, trạng thái trống', () => {
  it('/ on the map opens the list and focuses the search; the list keeps its search across tabs', async () => {
    invoices = [inv({ id: 6, roomId: 2, roomName: 'P102', tenantName: 'Bình Đặng' })]
    pending = [pendingRoom]
    renderPage()
    const user = userEvent.setup()
    await tile('P101')
    await act(async () => fireEvent.keyDown(document.body, { key: '/' }))
    const box = await screen.findByRole('searchbox', { name: /Tìm/ })
    await waitFor(() => expect(box).toHaveFocus())
    await user.type(box, 'P102')
    await user.click(screen.getByRole('tab', { name: 'Sơ đồ' }))
    await user.click(screen.getByRole('tab', { name: 'Danh sách' }))
    expect(screen.getByRole('searchbox', { name: /Tìm/ })).toHaveValue('P102')
  })

  it('N and "Lập & phòng kế" go in the order of the map, not the order of the data', async () => {
    pending = [pendingTwo, pendingRoom] // data: P102 first; map: P101 first
    renderPage()
    const user = userEvent.setup()
    await tile('P101')
    await act(async () => fireEvent.keyDown(document.body, { key: 'n' }))
    expect(await panel('P101')).toBeInTheDocument()
    await fillReadings(user)
    await user.click(screen.getByRole('button', { name: /^Lập & phòng kế/ }))
    expect(await panel('P102')).toBeInTheDocument()
  })

  it('N does nothing while the Excel preview is on screen', async () => {
    pending = [pendingRoom]
    const row = {
      roomId: 1,
      roomName: 'P101',
      tenantName: 'An',
      status: 'ok',
      note: '',
      error: null,
      rent: 3_100_000,
      monthlyFees: 20000,
      oldElectric: 100,
      newElectric: 110,
      oldWater: 20,
      newWater: 25,
      fees: [],
      total: 3_210_000
    }
    const base = mockApi.getMockImplementation()!
    mockApi.mockImplementation((async (method: string, path: string, body?: unknown) => {
      if (path.startsWith('/invoices/import/preview')) return { rows: [row] }
      return base(method, path, body)
    }) as typeof api)
    renderPage()
    await screen.findByRole('button', { name: 'Excel' })
    fireEvent.change(document.querySelector<HTMLInputElement>('input[type=file]')!, {
      target: { files: [new File(['x'], 'so-dien.xlsx')] }
    })
    await screen.findByRole('heading', { level: 2, name: 'Nhập hóa đơn tháng 12/2026' })
    await act(async () => fireEvent.keyDown(document.body, { key: 'n' }))
    // Cancel: the page comes back with no room opened behind the preview.
    await userEvent.click(screen.getByRole('button', { name: /^Hủy/ }))
    await tile('P101')
    expect(screen.queryByRole('complementary', { name: /Phòng/ })).not.toBeInTheDocument()
  })

  it('says so when no room needs billing, and a room with a tenant but no bill is not drawn like a vacant one', async () => {
    renderPage()
    // P103 vacant counts as a room to fill: the map shows
    expect(await tile('P103')).toHaveAttribute('data-state', 'vacant')
    expect(screen.queryByText(/Không có phòng nào cần lập/)).not.toBeInTheDocument()
  })

  it('the empty message shows when there is no pending, no invoice and no vacant room', async () => {
    mockApi.mockImplementation(
      ((impl) => async (method: string, path: string, body?: unknown) => {
        if (path === '/rooms?branchId=1') return rooms.slice(0, 2) // both have tenants, nothing to bill
        return impl(method, path, body)
      })(mockApi.getMockImplementation()! as (...a: unknown[]) => Promise<unknown>) as typeof api
    )
    renderPage()
    expect(await screen.findByText(/Không có phòng nào cần lập hóa đơn tháng này/)).toBeInTheDocument()
  })

  it('a "none" tile looks different from a vacant one', async () => {
    mockApi.mockImplementation(
      ((impl) => async (method: string, path: string, body?: unknown) => {
        if (path === '/rooms?branchId=1') return rooms
        return impl(method, path, body)
      })(mockApi.getMockImplementation()! as (...a: unknown[]) => Promise<unknown>) as typeof api
    )
    renderPage()
    const none = await tile('P102')
    expect(none).toHaveAttribute('data-state', 'none')
    expect(none.className).not.toBe((await tile('P103')).className)
  })
})

describe('sau khi lập, lịch sử, lời nhắc xóa', () => {
  it('after plain "Lập hóa đơn" focus lands on the new invoice pay button', async () => {
    pending = [pendingRoom]
    renderPage()
    const user = userEvent.setup()
    await user.click(await tile('P101'))
    await fillReadings(user)
    await user.click(screen.getByRole('button', { name: /^Lập hóa đơn/ }))
    const pay = await screen.findByRole('button', { name: /^Thu tiền\s*phòng P101$/ })
    await waitFor(() => expect(pay).toHaveFocus())
  })

  it('the detail links to the room history', async () => {
    invoices = [inv({})]
    renderPage()
    await userEvent.click(await tile('P101'))
    const side = await panel('P101')
    expect(within(side).getByRole('link', { name: /Lịch sử/ })).toHaveAttribute('href', '#/phong/1')
  })

  it('editing an invoice that cannot be deleted says which one can', async () => {
    invoices = [inv({ canDelete: false })]
    renderPage()
    const user = userEvent.setup()
    await user.click(await tile('P101'))
    const side = await panel('P101')
    await user.click(within(side).getByRole('button', { name: /^Sửa hóa đơn/ }))
    expect(within(side).queryByRole('button', { name: /^Xóa hóa đơn/ })).not.toBeInTheDocument()
    expect(within(side).getByText('Chỉ xóa được hóa đơn mới nhất của phòng, khi chưa thu.')).toBeInTheDocument()
  })
})

describe('sửa chữa tính vào hóa đơn', () => {
  it('the preview counts the repairs the server will add, and sends which ones it showed', async () => {
    pending = [{ ...pendingRoom, incidents: [{ id: 7, title: 'Thay khóa', cost: 150_000, reportedOn: '2026-12-02' }] }]
    renderPage()
    const user = userEvent.setup()
    await user.click(await tile('P101'))
    const side = await panel('P101')
    await fillReadings(user)
    expect(within(side).getByText('Sửa chữa: Thay khóa').nextSibling).toHaveTextContent(formatMoney(150_000))
    // 3.100.000 + 35.000 + 75.000 + 20.000 + 150.000
    expect(side.querySelector('output.total')).toHaveTextContent(formatMoney(3_380_000))
    await user.click(within(side).getByRole('button', { name: /^Lập hóa đơn\s*phòng P101$/ }))
    await waitFor(() =>
      expect(mockApi).toHaveBeenCalledWith('POST', '/invoices', expect.objectContaining({ incidentIds: [7] }))
    )
  })

  it('a withheld repair is offered unticked with its reason; ticking it counts it and names every one wanted', async () => {
    pending = [
      {
        ...pendingRoom,
        incidents: [{ id: 7, title: 'Thay khóa', cost: 150_000, reportedOn: '2026-12-02' }],
        heldIncidents: [
          {
            id: 8,
            title: 'Sơn tường',
            cost: 900_000,
            reportedOn: '2026-12-01',
            reason: 'Ghi nhận đúng ngày đổi người thuê.'
          }
        ]
      }
    ]
    renderPage()
    const user = userEvent.setup()
    await user.click(await tile('P101'))
    const side = await panel('P101')
    await fillReadings(user)
    const held = within(side).getByRole('checkbox', { name: /Sơn tường.*900\.000 đ/ })
    expect(held).not.toBeChecked()
    expect(within(side).getByText('Ghi nhận đúng ngày đổi người thuê.')).toBeInTheDocument()
    expect(side.querySelector('output.total')).toHaveTextContent(formatMoney(3_380_000))
    await user.click(held)
    expect(side.querySelector('output.total')).toHaveTextContent(formatMoney(4_280_000))
    await user.click(within(side).getByRole('button', { name: /^Lập hóa đơn\s*phòng P101$/ }))
    await waitFor(() =>
      expect(mockApi).toHaveBeenCalledWith('POST', '/invoices', expect.objectContaining({ incidentIds: [7, 8] }))
    )
  })
})

describe('tháng chưa đến', () => {
  const why = 'Chưa đến tháng 01/2999 nên chưa ghi số hay lập hóa đơn được.'
  it('says why and keeps Excel shut; an invoice already there can still be paid', async () => {
    useMonth.setState({ month: '2999-01', room: null })
    pending = [pendingTwo]
    invoices = [inv({ month: '2999-01' })]
    const user = userEvent.setup()
    renderPage()
    expect(await screen.findByText(why)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Excel' })).toBeDisabled()
    expect(screen.queryByRole('link', { name: /Ghi số và lập/ })).not.toBeInTheDocument()
    await user.click(await tile('P101'))
    expect(within(await panel('P101')).getByRole('button', { name: /^Thu tiền/ })).toBeEnabled()
  })
})

describe('đối chiếu tiền điện', () => {
  it('follows the invoices of the month', async () => {
    invoices = [inv({})]
    const user = userEvent.setup()
    renderPage()
    const line = () => screen.getByText(/Điện đã tính cho phòng/)
    await waitFor(() => expect(line()).toHaveTextContent(formatMoney(35_000)))
    await user.click(await tile('P101'))
    const side = await panel('P101')
    await user.click(within(side).getByRole('button', { name: /^Sửa/ }))
    const electric = within(side).getByLabelText('Số điện mới')
    await user.clear(electric)
    await user.type(electric, '130')
    await user.click(within(side).getByRole('button', { name: 'Lưu thay đổi' }))
    await waitFor(() => expect(line()).toHaveTextContent(formatMoney(105_000)))
  })
})

describe('nước không theo đồng hồ', () => {
  const byPerson = { ...pendingRoom, waterMode: 'person' as const, waterPrice: 60_000, people: 2 }
  const openRoom = async (p: (typeof pending)[number]) => {
    pending = [p]
    renderPage()
    const user = userEvent.setup()
    await user.click(await tile('P101'))
    return { user, side: await panel('P101') }
  }
  const electric = (side: HTMLElement) => within(side).getByLabelText('Số điện mới, phòng P101')
  const total = (side: HTMLElement) => side.querySelector('output.total')

  it('per person: a stepper changes the total and is sent, with no water reading', async () => {
    const { user, side } = await openRoom(byPerson)
    expect(within(side).queryByLabelText(/Số nước mới/)).toBeNull()
    expect(within(side).getByLabelText('Nước, số người, phòng P101')).toHaveValue(2)
    expect(within(side).getByText('2 người × 60.000 đ')).toBeInTheDocument()
    expect(within(side).getByText('Nhập số điện để lập hóa đơn.')).toBeInTheDocument()
    await user.type(electric(side), '110')
    // 3.100.000 + 10 x 3.500 + 2 x 60.000 + Rác 20.000
    expect(total(side)).toHaveTextContent(formatMoney(3_275_000))
    await user.click(within(side).getByRole('button', { name: 'Thêm một người' }))
    expect(total(side)).toHaveTextContent(formatMoney(3_335_000))
    expect(within(side).getByText('Nước').nextElementSibling).toHaveTextContent(formatMoney(180_000))
    expect(within(side).getByText('Enter: lập hóa đơn. Esc: đóng.')).toBeInTheDocument()
    await user.type(electric(side), '{Enter}')
    await waitFor(() =>
      expect(mockApi).toHaveBeenCalledWith('POST', '/invoices', {
        readingVersion: 0,
        roomId: 1,
        month: MONTH,
        newElectric: 110,
        newWater: null,
        waterMode: 'person', // the way the page showed
        waterPeople: 3,
        monthlyFees: [{ name: 'Rác', amount: 20000 }],
        fees: []
      })
    )
  })

  it('per room: a line with the amount and no input', async () => {
    const { user, side } = await openRoom({ ...byPerson, waterMode: 'room', waterPrice: 100_000 })
    expect(within(side).queryByLabelText(/Số nước mới|số người/)).toBeNull()
    expect(within(side).getByText(`Cố định ${formatMoney(100_000)} mỗi tháng`)).toBeInTheDocument()
    await user.type(electric(side), '110')
    expect(total(side)).toHaveTextContent(formatMoney(3_255_000))
  })

  it('not billed: nothing about water, and no missing-price notice', async () => {
    const { user, side } = await openRoom({ ...byPerson, waterMode: 'none', waterPrice: 0, electricPrice: 0 })
    expect(within(side).queryByText(/[Nn]ước/)).toBeNull()
    expect(within(side).getByText(/chưa nhập giá điện, nên tiền điện sẽ bằng 0/)).toBeInTheDocument()
    await user.type(electric(side), '110')
    expect(total(side)).toHaveTextContent(formatMoney(3_120_000))
  })

  it('editing starts at the people of the invoice and sends them back', async () => {
    invoices = [
      inv({
        waterMode: 'person',
        waterPeople: 3,
        waterFixed: 180_000,
        waterPrice: 60_000,
        newWater: 20,
        rounding: 0,
        isLatest: false,
        total: 3_315_000
      })
    ]
    renderPage()
    const user = userEvent.setup()
    await user.click(await tile('P101'))
    const side = await panel('P101')
    await user.click(within(side).getByRole('button', { name: /^Sửa hóa đơn/ }))
    expect(within(side).queryByLabelText('Số nước mới')).toBeNull()
    expect(within(side).getByLabelText('Nước, số người')).toHaveValue(3)
    await user.click(within(side).getByRole('button', { name: 'Bớt một người' }))
    expect(total(side)).toHaveTextContent(formatMoney(3_255_000))
    await user.click(within(side).getByRole('button', { name: 'Lưu thay đổi' }))
    await waitFor(() =>
      expect(mockApi).toHaveBeenCalledWith('PUT', '/invoices/5', {
        newElectric: 110,
        newWater: null,
        waterPeople: 2,
        fees: []
      })
    )
  })
})
