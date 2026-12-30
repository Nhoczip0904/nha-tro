import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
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
import { useMonth } from '@/lib/month-store'
import { closeOverlays, Dialogs } from '@/components/Dialogs'
import { InvoicesPage } from './InvoicesPage'

vi.mock('@/lib/api', async (orig) => ({ ...(await orig<typeof import('@/lib/api')>()), api: vi.fn() }))
const mockApi = vi.mocked(api)

const MONTH = '2026-12'
const branches = [
  { id: 1, name: 'Nhà chính', address: '1 Lê Lợi', position: 0, rooms: 1 },
  { id: 2, name: 'Cơ sở Hai', address: '2 Hai Bà Trưng', position: 1, rooms: 1 }
]
const banks: Record<number, object> = {
  1: { bankBin: '970436', accountNo: '1111111111', accountName: 'CHU MOT' },
  2: { bankBin: '970436', accountNo: '2222222222', accountName: 'CHU HAI' }
}
const inv = (id: number, branchId: number) => ({
  id,
  branchId,
  roomId: id,
  roomName: 'P101', // the same room name in both branches
  month: MONTH,
  tenantName: `Khách ${branchId}`,
  phone: null,
  rent: 1_000_000,
  oldElectric: 0,
  newElectric: 10,
  electricPrice: 3500,
  oldWater: 0,
  newWater: 1,
  waterPrice: 15000,
  fees: [],
  total: 1_050_000,
  paidAt: null,
  paid: 0,
  payments: [],
  oldDebt: [],
  isLatest: true,
  canDelete: true,
  closing: false,
  fromDate: null,
  toDate: null,
  days: 31,
  monthDays: 31
})
const pendingOf = (roomId: number, branchId: number, prices = { electricPrice: 3500, waterPrice: 15000 }) => ({
  branchId,
  ...prices,
  roomId,
  roomName: branchId === 1 ? 'P102' : 'P201',
  tenantName: `Khách ${branchId}`,
  monthlyRent: 1_000_000,
  oldElectric: 0,
  oldWater: 0,
  fees: [],
  days: 31,
  monthDays: 31
})
const room = (id: number, branchId: number) => ({
  id,
  branchId,
  name: 'P101',
  floor: 1,
  isActive: true,
  tenantName: `Khách ${branchId}`,
  phone: null,
  tenants: [],
  fees: []
})
let prices: Record<number, { electricPrice: number; waterPrice: number }>
const idOf = (path: string) => Number(/branchId=(\d+)/.exec(path)?.[1])
const calls = () => mockApi.mock.calls.map(([m, p]) => `${m} ${p}`)

function renderPage() {
  const root = createRootRoute({
    component: () => (
      <>
        <Outlet />
        <Dialogs />
      </>
    )
  })
  const route = createRoute({ getParentRoute: () => root, path: '/hoa-don', component: InvoicesPage })
  const router = createRouter({
    routeTree: root.addChildren([route]),
    history: createMemoryHistory({ initialEntries: ['/hoa-don'] })
  })
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
}

beforeEach(() => {
  useMonth.setState({ month: MONTH, room: null })
  useBranch.setState({ branchId: null, last: 0 }) // "Tất cả" is only for Tổng quan
  prices = { 1: { electricPrice: 3500, waterPrice: 15000 }, 2: { electricPrice: 4000, waterPrice: 20000 } }
  mockApi.mockReset()
  mockApi.mockImplementation((async (_m: string, path: string) => {
    if (path === '/branches') return branches
    const bank = /^\/settings\/bank\?branchId=(\d+)$/.exec(path)
    if (bank) return banks[Number(bank[1])]
    const b = idOf(path)
    if (path.startsWith('/settings?')) return prices[b]
    if (path.startsWith('/fees?')) return [{ id: 1, name: 'Rác', amount: 20000, roomCount: 1 }]
    if (path.startsWith('/invoices?month=')) {
      return {
        invoices: [inv(1, 1), inv(2, 2)].filter((i) => i.branchId === b),
        pending: [pendingOf(3, 1), pendingOf(4, 2, prices[2])].filter((p) => p.branchId === b)
      }
    }
    if (path.startsWith('/rooms')) return [room(1, 1), room(2, 2)].filter((r) => r.branchId === b)
    return null
  }) as typeof api)
})
afterEach(() => {
  act(closeOverlays)
  cleanup()
})

describe('InvoicesPage with several branches: always exactly one', () => {
  it('"Tất cả" in the store: the first branch is shown, nothing is asked without a branch', async () => {
    renderPage()
    await screen.findByRole('tab', { name: 'Danh sách' })
    await waitFor(() => expect(calls()).toContain('GET /settings/bank?branchId=1'))
    const gets = calls()
    expect(gets).toContain(`GET /invoices?month=${MONTH}&branchId=1`)
    expect(gets.filter((c) => c.includes('/invoices?month='))).toHaveLength(1)
    expect(gets.some((c) => c.includes('branchId=2'))).toBe(false)
    expect(gets).not.toContain('GET /rooms')
  })

  it('"Tất cả" in the store: the last branch chosen is shown', async () => {
    useBranch.setState({ branchId: null, last: 2 })
    renderPage()
    await screen.findByRole('tab', { name: 'Danh sách' })
    await waitFor(() => expect(calls()).toContain(`GET /invoices?month=${MONTH}&branchId=2`))
    expect(calls().some((c) => c.includes('branchId=1'))).toBe(false)
    expect(useBranch.getState().branchId).toBeNull() // looking at one branch does not change what Tổng quan keeps
  })

  it('has no branch switcher of its own: the header chip changes branch', async () => {
    useBranch.setState({ branchId: 1, last: 1 })
    renderPage()
    await screen.findByRole('button', { name: 'Tháng trước' })
    expect(screen.queryByRole('button', { name: /^Chi nhánh:/ })).toBeNull()
  })

  it('the Excel buttons work on the branch shown, the template named with the branch', async () => {
    useBranch.setState({ branchId: 2, last: 2 })
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: 'Excel' }))
    expect(screen.getByRole('menuitem', { name: 'Nhập từ Excel' })).not.toHaveAttribute('data-disabled')
    expect(screen.queryByText('Chọn chi nhánh để tải file mẫu và nhập từ Excel.')).toBeNull()
    const link = screen.getByRole('menuitem', { name: /Tải file mẫu/ })
    expect(link).toHaveAttribute('href', `/api/invoices/template?month=${MONTH}&branchId=2`)
    expect(link).toHaveAttribute('download', `hoa-don-${MONTH}-cn2.xlsx`)
  })

  it('the map tab has the print buttons too, no need to switch to Danh sách', async () => {
    useBranch.setState({ branchId: 2, last: 2 })
    renderPage()
    expect(await screen.findByRole('tab', { name: 'Sơ đồ', selected: true })).toBeInTheDocument()
    expect(await screen.findByRole('button', { name: 'In cả 1 phiếu' })).toBeInTheDocument()
  })

  it('printing all slips: the slips of the branch shown, with its own account', async () => {
    useBranch.setState({ branchId: 2, last: 2 })
    const slip = document.body.appendChild(document.createElement('div'))
    slip.id = 'slip'
    vi.spyOn(window, 'print').mockImplementation(() => {})
    renderPage()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('tab', { name: 'Danh sách' }))
    const btn = await screen.findByRole('button', { name: 'In cả 1 phiếu' })
    await waitFor(() => expect(btn).toBeEnabled())
    await user.click(btn)
    const slips = [...slip.querySelectorAll<HTMLElement>('.slip')]
    expect(slips).toHaveLength(1)
    expect(slips[0].textContent).toContain('Cơ sở Hai')
    expect(slips[0].textContent).toContain('2222222222')
    expect(slips[0].textContent).not.toContain('1111111111')
    act(() => window.dispatchEvent(new Event('afterprint')))
    slip.remove()
  })

  it('the room panel QR uses the account of the branch shown', async () => {
    useBranch.setState({ branchId: 2, last: 2 })
    renderPage()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /P101/ }))
    await user.click(await screen.findByRole('button', { name: /^Hiện QR/ }))
    expect(screen.getByRole('img', { name: /Mã QR thu/ })).toBeInTheDocument()
    expect(document.body.textContent).toContain('2222222222')
    expect(document.body.textContent).not.toContain('1111111111')
  })

  it('the bill form counts with the prices of the pending room (its branch), not a page-wide price', async () => {
    useBranch.setState({ branchId: 2, last: 2 })
    renderPage()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /P201/ }))
    await user.type(await screen.findByRole('textbox', { name: /Số điện mới/ }), '10')
    await user.type(screen.getByRole('textbox', { name: /Số nước mới/ }), '1')
    // 1.000.000 rent + 10 kWh x 4.000 + 1 m³ x 20.000
    expect(await screen.findByText('1.060.000 đ')).toBeInTheDocument()
  })

  it('prices still 0 in the pending room: the notice names the branch, above the form', async () => {
    useBranch.setState({ branchId: 2, last: 2 })
    prices[2] = { electricPrice: 0, waterPrice: 0 }
    renderPage()
    await userEvent.click(await screen.findByRole('button', { name: /P201/ }))
    const notice = await screen.findByText(/Cơ sở Hai chưa nhập giá điện nước/)
    const form = document.querySelector('form[data-room="4"]')!
    expect(notice.compareDocumentPosition(form) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('switching branch closes the open room panel and asks the other branch', async () => {
    useBranch.setState({ branchId: 1, last: 1 })
    renderPage()
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: /P101/ }))
    expect(await screen.findByRole('heading', { name: 'Phòng P101' })).toBeInTheDocument()
    act(() => useBranch.getState().setBranch(2))
    await waitFor(() => expect(calls()).toContain(`GET /invoices?month=${MONTH}&branchId=2`))
    expect(screen.queryByRole('heading', { name: 'Phòng P101' })).toBeNull()
    expect(screen.queryByRole('complementary')).toBeNull()
  })
})
