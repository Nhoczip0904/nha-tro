import { act, cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router'
import { closeOverlays, Dialogs } from '@/components/Dialogs'
import { api, ApiError } from '@/lib/api'
import { HistoryPage } from './HistoryPage'

vi.mock('@/lib/api', async (orig) => ({ ...(await orig<typeof import('@/lib/api')>()), api: vi.fn() }))
const mockApi = vi.mocked(api)
afterEach(() => {
  act(closeOverlays)
  vi.restoreAllMocks()
})
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    disconnect() {}
  }
)

const inv = (id: number, month: string, total: number, extra: object = {}) => ({
  id,
  month,
  tenantName: 'An',
  rent: 2_000_000,
  oldElectric: 100,
  newElectric: 150,
  electricPrice: 3500,
  oldWater: 10,
  newWater: 15,
  waterPrice: 15000,
  fees: [{ name: 'Rác', amount: 20000 }],
  total,
  paidAt: '2025-03-05T00:00:00',
  paid: total,
  closing: false,
  toDate: null,
  days: 31,
  monthDays: 31,
  ...extra
})
const history = (year: number, extra: object = {}) => ({
  roomId: 7,
  roomName: 'P101',
  year,
  firstYear: 2024,
  lastYear: 2025,
  invoices: [
    inv(1, `${year}-03`, 2_300_000),
    inv(2, `${year}-03`, 700_000, {
      tenantName: 'Bình',
      closing: true,
      toDate: `${year}-03-15`,
      oldElectric: 150,
      newElectric: 170,
      paidAt: null,
      paid: 0,
      fees: []
    })
  ],
  stays: [
    { id: 5, tenantName: 'An', movedIn: '2024-01-10', movedOut: null, isOpen: true },
    { id: 6, tenantName: 'Cường', movedIn: null, movedOut: '2023-12-31', isOpen: false }
  ],
  ...extra
})

const setup = async (get: (path: string) => unknown, phone = false) => {
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (q) => ({ matches: phone, media: q, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
  )
  mockApi.mockReset()
  mockApi.mockImplementation(async (method, path) => {
    const r = method === 'GET' ? get(path) : { id: 1 }
    if (r instanceof Error) throw r
    return r as never
  })
  const root = createRootRoute()
  const index = createRoute({ getParentRoute: () => root, path: '/', component: () => <HistoryPage roomId={7} /> })
  const router = createRouter({ routeTree: root.addChildren([index]), history: createMemoryHistory() })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
      <Dialogs />
    </QueryClientProvider>
  )
}

it('sums the year over both invoices of a month and lists each one', async () => {
  await setup(() => history(2025))
  const sum = await screen.findByRole('region', { name: 'Tổng cả năm' })
  expect(within(sum).getByText('70 kWh')).toBeInTheDocument() // 50 + 20 in one month
  expect(within(sum).getByText('TB 70/tháng')).toBeInTheDocument() // one month with invoices
  expect(within(sum).getByText('10 m³')).toBeInTheDocument()
  expect(within(sum).getByText('3.000.000 đ')).toBeInTheDocument()
  expect(within(sum).getByText('Còn nợ 700.000 đ')).toBeInTheDocument()
  expect(screen.getByText('2 hóa đơn')).toBeInTheDocument()
  const table = screen.getByRole('table', { name: 'Hóa đơn từng tháng' })
  expect(within(table).getAllByRole('row')).toHaveLength(1 + 2) // header + both invoices of the month
  expect(within(table).getAllByRole('button', { name: /^03\/2025/ })).toHaveLength(2)
  expect(screen.getByText('· Trả phòng 15/03')).toBeInTheDocument()
  expect(screen.getByText('Đã thu')).toBeInTheDocument()
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Lịch sử phòng P101')
  expect(screen.getByRole('link', { name: 'Phòng' })).toHaveAttribute('href', '#/phong')
  expect(screen.getByRole('heading', { level: 1 })).toHaveFocus()
  expect(document.title).toBe('Lịch sử phòng P101 · Nhà trọ')
})

it('a row opens its bill; on a phone the invoices are folds with a heading each', async () => {
  await setup(() => history(2025))
  const table = await screen.findByRole('table', { name: 'Hóa đơn từng tháng' })
  const btn = within(table).getAllByRole('button', { name: /^03\/2025/ })[1]
  expect(btn).toHaveAttribute('aria-expanded', 'false')
  await userEvent.click(btn)
  expect(btn).toHaveAttribute('aria-expanded', 'true')
  expect(within(document.getElementById(btn.getAttribute('aria-controls')!)!).getByText('Tiền phòng')).toBeVisible()
  cleanup()
  await setup(() => history(2025), true)
  expect(await screen.findAllByRole('heading', { level: 3 })).toHaveLength(2)
  expect(screen.queryByRole('table', { name: 'Hóa đơn từng tháng' })).toBeNull()
  expect(screen.getByText('· Trả phòng 15/03')).toBeInTheDocument()
})

it('lists the stays with their dates', async () => {
  await setup(() => history(2025))
  await screen.findByText('Nhận và trả phòng')
  expect(screen.getByText('Nhận: 10/01/2024')).toBeInTheDocument()
  expect(screen.getByText('Đang ở')).toBeInTheDocument()
  expect(screen.getByText('Nhận: chưa rõ')).toBeInTheDocument()
  expect(screen.getByText('Trả: 31/12/2023')).toBeInTheDocument()
})

it('steps to the previous year and keeps focus on the same button', async () => {
  await setup((path) => history(path.includes('year=2024') ? 2024 : 2025))
  const prev = await screen.findByRole('button', { name: 'Năm trước' })
  await userEvent.click(prev)
  expect(await screen.findByText('2024', { selector: 'output' })).toBeInTheDocument()
  expect(mockApi).toHaveBeenCalledWith('GET', '/rooms/7/history?year=2024')
  expect(screen.getByRole('button', { name: 'Năm trước' })).toBeDisabled() // firstYear
  expect(document.querySelector('.month-label')).toHaveFocus() // no enabled prev button left: the label takes it
})

it('a room without invoices shows the hint and no year bar', async () => {
  await setup(() => history(2025, { firstYear: null, lastYear: null, invoices: [] }))
  await screen.findByText(/Phòng chưa có hóa đơn nào/)
  expect(screen.getByRole('heading', { level: 1 })).toHaveFocus()
  expect(await screen.findByText(/Phòng chưa có hóa đơn nào/)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Năm trước' })).toBeNull()
})

it('an unknown room (404) shows the heading, the message and the way back', async () => {
  await setup(() => new ApiError('Không tìm thấy phòng.', 404))
  expect(await screen.findByRole('alert')).toHaveTextContent('Không tìm thấy phòng.')
  expect(document.title).toBe('Lịch sử phòng · Nhà trọ')
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Lịch sử phòng')
  expect(screen.getByRole('link', { name: 'Phòng' })).toHaveAttribute('href', '#/phong')
})

it('another failure offers Thử lại', async () => {
  await setup(() => new Error('Không kết nối được máy chủ.'))
  expect(await screen.findByRole('alert')).toHaveTextContent('Không kết nối được máy chủ.')
  expect(screen.getByRole('button', { name: 'Thử lại' })).toBeInTheDocument()
})

it('editing a stay saves the dates and reads the page again', async () => {
  await setup(() => history(2025))
  await userEvent.click(await screen.findByRole('button', { name: /^Sửa ngày\s*Cường$/ }))
  const dlg = await screen.findByRole('dialog')
  expect(within(dlg).getByRole('heading', { name: 'Sửa ngày ở của Cường' })).toBeInTheDocument()
  expect(within(dlg).getByLabelText(/^Ngày trả phòng/)).toHaveValue('2023-12-31')
  await userEvent.click(within(dlg).getByRole('button', { name: 'Lưu ngày' }))
  expect(mockApi).toHaveBeenCalledWith('PUT', '/stays/6', { movedIn: null, movedOut: '2023-12-31', isOpen: false })
  await vi.waitFor(() => expect(mockApi.mock.calls.filter((c) => c[0] === 'GET')).toHaveLength(2))
})

it('a double click on the year button sends one request', async () => {
  let release!: () => void
  const held = new Promise<void>((resolve) => (release = resolve))
  await setup((path) => history(path.includes('year=2024') ? 2024 : 2025))
  const prev = await screen.findByRole('button', { name: 'Năm trước' })
  const base = mockApi.getMockImplementation()!
  mockApi.mockImplementation(async (...a) => {
    await held
    return base(...a)
  })
  await userEvent.dblClick(prev)
  expect(mockApi.mock.calls.filter((c) => c[1] === '/rooms/7/history?year=2024')).toHaveLength(1)
  release()
  await screen.findByText('2024', { selector: 'output' })
})

it('shows words where the m³ stood, and averages m³ over the months by the meter', async () => {
  const still = { newWater: 10, waterPrice: 60_000 }
  await setup(() =>
    history(2025, {
      invoices: [
        inv(1, '2025-01', 2_000_000),
        inv(2, '2025-02', 2_000_000, { ...still, waterMode: 'person', waterPeople: 2, waterFixed: 120_000 }),
        inv(3, '2025-03', 2_000_000, { ...still, waterMode: 'room', waterFixed: 100_000 }),
        inv(4, '2025-04', 2_000_000, { ...still, waterMode: 'none', waterFixed: 0 })
      ]
    })
  )
  const sum = await screen.findByRole('region', { name: 'Tổng cả năm' })
  expect(within(sum).getByText('5 m³')).toBeInTheDocument()
  expect(within(sum).getByText('TB 5/tháng')).toBeInTheDocument()
  const table = screen.getByRole('table', { name: 'Hóa đơn từng tháng' })
  for (const words of ['5 m³', '2 người', 'Cố định', 'Không thu riêng']) {
    expect(within(table).getByRole('cell', { name: words })).toBeInTheDocument()
  }
})
