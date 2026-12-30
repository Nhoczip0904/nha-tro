import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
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
import { Dialogs } from '@/components/Dialogs'
import { api } from '@/lib/api'
import { useBranch } from '@/lib/branch-store'
import { Settings } from './Settings'

vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: vi.fn() }))

const one = [{ id: 1, name: 'Nhà chính', address: null, position: 0, rooms: 3 }]
const fees = [{ id: 7, name: 'Wifi', amount: 100_000, roomCount: 3 }]

function serve(prices = { electricPrice: 3500, waterPrice: 15000, waterMode: 'meter' }, list = fees) {
  vi.mocked(api).mockImplementation(async (m, path) => {
    if (m === 'GET' && path === '/branches') return one
    if (m === 'GET' && path === '/settings?branchId=1') return prices
    if (m === 'GET' && path === '/fees?branchId=1') return list
    return null
  })
}

async function renderPage(client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  const root = createRootRoute({
    component: () => (
      <>
        <Outlet />
        <Dialogs />
      </>
    )
  })
  const r = createRoute({ getParentRoute: () => root, path: '/', component: Settings })
  const router = createRouter({
    routeTree: root.addChildren([r]),
    history: createMemoryHistory({ initialEntries: ['/'] })
  })
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  await screen.findByRole('heading', { level: 1, name: 'Cài đặt' })
}

beforeEach(() => {
  vi.mocked(api).mockReset()
  localStorage.clear()
  useBranch.setState({ branchId: 1 })
})
afterEach(() => vi.unstubAllGlobals())

describe('Settings', () => {
  it('after saving prices, coming back shows them even while the refetch is pending', async () => {
    const user = userEvent.setup()
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    serve()
    await renderPage(client)
    const electric = await screen.findByLabelText('Giá điện (đ mỗi kWh)')
    await user.clear(electric)
    await user.type(electric, '4.000')
    await user.click(screen.getByRole('button', { name: 'Lưu giá' }))
    await screen.findByText(/^Đã lưu\./)
    cleanup()
    let release!: () => void
    const held = new Promise((resolve) => (release = () => resolve(null)))
    vi.mocked(api).mockImplementation(() => held)
    await renderPage(client)
    expect(await screen.findByLabelText('Giá điện (đ mỗi kWh)')).toHaveValue('4.000')
    release()
  })

  it('a failed delete shows its error, a later successful add clears it', async () => {
    const user = userEvent.setup()
    let failDelete = true
    vi.mocked(api).mockImplementation(async (m, path) => {
      if (m === 'DELETE' && failDelete) throw new Error('Không xóa được.')
      return path === '/branches'
        ? one
        : path === '/fees?branchId=1'
          ? fees
          : { electricPrice: 1, waterPrice: 1, waterMode: 'meter' }
    })
    await renderPage()
    await user.click(await screen.findByRole('button', { name: /^Xóa\s*phí Wifi$/ }))
    await user.click(await screen.findByRole('button', { name: 'Xóa phí' }))
    expect(await screen.findByText('Không xóa được.')).toBeInTheDocument()
    failDelete = false
    await user.click(screen.getByRole('button', { name: 'Thêm phí' }))
    const dlg = document.querySelector('#modal') as HTMLElement
    await user.type(within(dlg).getByLabelText('Tên phí'), 'Rác')
    await user.type(within(dlg).getByLabelText(/Mức mặc định/), '1000')
    await user.click(within(dlg).getByRole('button', { name: 'Lưu phí' }))
    await waitFor(() => expect(screen.queryByText('Không xóa được.')).toBeNull())
  })

  it('shows prices with dots, fees with their room count, and no notice when prices are set', async () => {
    serve()
    await renderPage()
    expect(await screen.findByLabelText('Giá điện (đ mỗi kWh)')).toHaveValue('3.500')
    expect(screen.getByLabelText('Giá nước (đ mỗi m³)')).toHaveValue('15.000')
    expect(screen.getByText('3 phòng đang bật')).toBeInTheDocument()
    expect(screen.getByText('100.000 đ')).toBeInTheDocument()
    expect(document.querySelector('.notice')).toBeNull()
    expect(document.querySelector('.page-head')).toHaveClass('band-end')
  })

  it('shows the notice while both prices are 0', async () => {
    serve({ electricPrice: 0, waterPrice: 0, waterMode: 'meter' }, [])
    await renderPage()
    expect(await screen.findByText(/Bạn chưa nhập giá điện và giá nước/)).toBeInTheDocument()
    expect(screen.getByText(/Chưa có phí nào/)).toBeInTheDocument()
  })

  it('saves the prices, announces it, and clears the message on the next edit', async () => {
    const user = userEvent.setup()
    serve()
    await renderPage()
    const electric = await screen.findByLabelText('Giá điện (đ mỗi kWh)')
    await user.clear(electric)
    await user.type(electric, '4.000')
    await user.click(screen.getByRole('button', { name: 'Lưu giá' }))
    expect(vi.mocked(api)).toHaveBeenCalledWith('PUT', '/settings?branchId=1', {
      electricPrice: 4000,
      waterPrice: 15000,
      waterMode: 'meter'
    })
    const ok = await screen.findByText(/Đã lưu\. .*hóa đơn lập từ bây giờ; hóa đơn cũ giữ nguyên/)
    expect(ok).toHaveAttribute('role', 'status')
    await user.type(electric, '1')
    expect(ok).toBeEmptyDOMElement()
  })

  it('shows the server error when saving fails', async () => {
    const user = userEvent.setup()
    serve()
    vi.mocked(api).mockImplementation(async (m, path) => {
      if (m === 'PUT') throw new Error('Giá không hợp lệ.')
      return path === '/branches'
        ? one
        : path === '/fees?branchId=1'
          ? fees
          : { electricPrice: 3500, waterPrice: 15000, waterMode: 'meter' }
    })
    await renderPage()
    await user.click(await screen.findByRole('button', { name: 'Lưu giá' }))
    expect(await screen.findByText('Giá không hợp lệ.')).toHaveAttribute('role', 'alert')
  })

  it('adds a fee through the modal and reloads the list', async () => {
    const user = userEvent.setup()
    serve()
    await renderPage()
    await user.click(await screen.findByRole('button', { name: 'Thêm phí' }))
    const dlg = document.querySelector('#modal') as HTMLElement
    expect(within(dlg).getByRole('heading', { name: 'Thêm phí hằng tháng' })).toBeInTheDocument()
    await user.type(within(dlg).getByLabelText('Tên phí'), ' Rác ')
    await user.type(within(dlg).getByLabelText(/Mức mặc định/), '20000')
    await user.click(within(dlg).getByRole('button', { name: 'Lưu phí' }))
    await waitFor(() =>
      expect(vi.mocked(api)).toHaveBeenCalledWith('POST', '/fees?branchId=1', { name: 'Rác', amount: 20000 })
    )
    await waitFor(() => expect(dlg).not.toBeInTheDocument())
    expect(screen.getByRole('button', { name: 'Thêm phí' })).toHaveFocus()
  })

  it('asks before deleting a fee, then deletes it', async () => {
    const user = userEvent.setup()
    serve()
    await renderPage()
    await user.click(await screen.findByRole('button', { name: /^Xóa\s*phí Wifi$/ }))
    expect(await screen.findByRole('heading', { name: 'Xóa phí Wifi?' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Xóa phí' }))
    await waitFor(() => expect(vi.mocked(api)).toHaveBeenCalledWith('DELETE', '/fees/7'))
  })

  it('reports a failed delete next to the list', async () => {
    const user = userEvent.setup()
    vi.mocked(api).mockImplementation(async (m, path) => {
      if (m === 'DELETE') throw new Error('Không xóa được.')
      return path === '/branches'
        ? one
        : path === '/fees?branchId=1'
          ? fees
          : { electricPrice: 1, waterPrice: 1, waterMode: 'meter' }
    })
    await renderPage()
    await user.click(await screen.findByRole('button', { name: /^Xóa\s*phí Wifi$/ }))
    await user.click(await screen.findByRole('button', { name: 'Xóa phí' }))
    expect(await screen.findByText('Không xóa được.')).toBeInTheDocument()
  })

  it('disables Thêm phí at 20 fees', async () => {
    serve(
      undefined,
      Array.from({ length: 20 }, (_, i) => ({ id: i, name: `P${i}`, amount: 1, roomCount: 0 }))
    )
    await renderPage()
    expect(await screen.findByRole('button', { name: 'Thêm phí' })).toBeDisabled()
  })

  const two = [...one, { id: 2, name: 'Cơ sở 2', address: '12 Xô Viết', position: 1, rooms: 0 }]
  const serveTwo = () =>
    vi.mocked(api).mockImplementation(async (m, path) => {
      if (m === 'GET' && path === '/branches') return two
      if (m === 'GET' && path.startsWith('/settings?')) {
        return { electricPrice: path.endsWith('=2') ? 4000 : 3500, waterPrice: 15000, waterMode: 'meter' }
      }
      if (m === 'GET' && path.startsWith('/fees?')) return path.endsWith('=2') ? [] : fees
      return null
    })

  it('with one branch there is no branch heading, and no branch list: branches are managed on the picker', async () => {
    serve()
    await renderPage()
    await screen.findByLabelText('Giá điện (đ mỗi kWh)')
    expect(screen.queryByRole('heading', { name: /^Chi nhánh Nhà chính/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Thêm chi nhánh' })).toBeNull()
  })

  it('each branch has its own prices: another branch is asked with its own id', async () => {
    serveTwo()
    useBranch.setState({ branchId: 2 })
    await renderPage()
    expect(await screen.findByLabelText('Giá điện (đ mỗi kWh)')).toHaveValue('4.000')
    expect(await screen.findByRole('heading', { name: 'Chi nhánh Cơ sở 2' })).toBeInTheDocument()
    expect(vi.mocked(api)).not.toHaveBeenCalledWith('GET', '/settings?branchId=1')
  })

  it('"Tất cả" in the store: the last chosen branch is shown, never a hint, nothing unfiltered', async () => {
    serveTwo()
    useBranch.setState({ branchId: null, last: 2 })
    await renderPage()
    expect(await screen.findByLabelText('Giá điện (đ mỗi kWh)')).toHaveValue('4.000')
    expect(screen.queryByText(/Chọn chi nhánh để chỉnh giá/)).toBeNull()
    expect(vi.mocked(api)).not.toHaveBeenCalledWith('GET', '/settings')
    expect(useBranch.getState().branchId).toBeNull()
  })

  it('switching branch resets the forms: a price typed but not saved never lands on the other branch', async () => {
    const user = userEvent.setup()
    serveTwo()
    await renderPage()
    const electric = await screen.findByLabelText('Giá điện (đ mỗi kWh)')
    await user.clear(electric)
    await user.type(electric, '9.999')
    act(() => useBranch.setState({ branchId: 2, last: 2 }))
    await waitFor(() => expect(screen.getByLabelText('Giá điện (đ mỗi kWh)')).toHaveValue('4.000'))
  })

  it('has no branch switcher of its own: the header chip changes branch', async () => {
    serveTwo()
    await renderPage()
    await screen.findByLabelText('Giá điện (đ mỗi kWh)')
    expect(screen.queryByRole('button', { name: /^Chi nhánh: / })).toBeNull()
  })

  const way = (name: string) => screen.getByRole('radio', { name: new RegExp(`^${name}`) })
  const save = () => screen.getByRole('button', { name: 'Lưu giá' })
  const puts = () => vi.mocked(api).mock.calls.filter((c) => c[0] === 'PUT')

  it('offers the four ways, the price label follows the chosen one, "Không thu riêng" has no price', async () => {
    const user = userEvent.setup()
    serve()
    await renderPage()
    const group = await screen.findByRole('group', { name: 'Tính tiền nước' })
    expect(within(group).getAllByRole('radio')).toHaveLength(4)
    expect(way('Theo đồng hồ')).toBeChecked()
    expect(within(group).getByText('Số người trong phòng × giá')).toBeInTheDocument()
    await user.click(way('Theo đầu người'))
    expect(screen.getByLabelText('Giá nước (đ mỗi người, mỗi tháng)')).toBeRequired()
    await user.click(within(group).getByText('Một số tiền như nhau mỗi tháng')) // the whole row chooses
    expect(screen.getByLabelText('Tiền nước mỗi tháng (đ)')).toHaveValue('')
    await user.click(way('Không thu riêng'))
    expect(screen.queryByLabelText(/Giá nước|Tiền nước/)).toBeNull()
  })

  it('another way starts with an empty price; going back brings the saved one back', async () => {
    const user = userEvent.setup()
    serve()
    await renderPage()
    await user.click(await screen.findByRole('radio', { name: /^Theo đầu người/ }))
    expect(screen.getByLabelText('Giá nước (đ mỗi người, mỗi tháng)')).toHaveValue('')
    await user.click(save())
    expect(puts()).toHaveLength(0) // required
    await user.click(way('Theo đồng hồ'))
    expect(screen.getByLabelText('Giá nước (đ mỗi m³)')).toHaveValue('15.000')
  })

  it('saves the chosen way with its price, and keeps showing it', async () => {
    const user = userEvent.setup()
    serve()
    await renderPage()
    await user.click(await screen.findByRole('radio', { name: /^Theo đầu người/ }))
    await user.type(screen.getByLabelText('Giá nước (đ mỗi người, mỗi tháng)'), '60000')
    await user.click(save())
    await screen.findByText(/^Đã lưu\./)
    expect(puts()).toEqual([
      ['PUT', '/settings?branchId=1', { electricPrice: 3500, waterPrice: 60000, waterMode: 'person' }]
    ])
    await user.click(way('Theo đồng hồ'))
    await user.click(way('Theo đầu người'))
    expect(screen.getByLabelText('Giá nước (đ mỗi người, mỗi tháng)')).toHaveValue('60.000')
  })

  it('"Không thu riêng" is sent with price 0', async () => {
    const user = userEvent.setup()
    serve()
    await renderPage()
    await user.click(await screen.findByRole('radio', { name: /^Không thu riêng/ }))
    await user.click(save())
    expect(puts()).toEqual([['PUT', '/settings?branchId=1', { electricPrice: 3500, waterPrice: 0, waterMode: 'none' }]])
  })

  it('an unchanged save sends the same way and price back', async () => {
    const user = userEvent.setup()
    serve({ electricPrice: 3500, waterPrice: 100_000, waterMode: 'room' })
    await renderPage()
    expect(await screen.findByLabelText('Tiền nước mỗi tháng (đ)')).toHaveValue('100.000')
    await user.click(save())
    expect(puts()).toEqual([
      ['PUT', '/settings?branchId=1', { electricPrice: 3500, waterPrice: 100000, waterMode: 'room' }]
    ])
  })

  it('no "chưa nhập giá" notice only because water is not charged', async () => {
    serve({ electricPrice: 3500, waterPrice: 0, waterMode: 'none' })
    await renderPage()
    await screen.findByRole('radio', { name: /^Không thu riêng/ })
    expect(document.querySelector('.notice')).toBeNull()
  })

  it('without a water charge a missing electricity price is still told', async () => {
    serve({ electricPrice: 0, waterPrice: 0, waterMode: 'none' })
    await renderPage()
    expect(await screen.findByText(/^Bạn chưa nhập giá điện\. /)).toHaveClass('notice')
  })

  // the first PUT goes through the real api() to a stubbed fetch, so the server's body is what the page reads
  async function refuseWithoutReadings(needStart: object[]) {
    const real = await vi.importActual<typeof import('@/lib/api')>('@/lib/api')
    vi.stubGlobal('fetch', async () =>
      Response.json({ error: 'Còn phòng chưa có số nước.', needStart }, { status: 409 })
    )
    const base = vi.mocked(api).getMockImplementation()!
    vi.mocked(api).mockImplementation(async (m, path, body) =>
      m === 'PUT' && !(body as { waterStarts?: unknown }).waterStarts ? real.api(m, path, body) : base(m, path, body)
    )
  }

  it('readings typed stay through another way and back, and focus is not pulled from the choice', async () => {
    const user = userEvent.setup()
    serve({ electricPrice: 3500, waterPrice: 60000, waterMode: 'person' })
    await refuseWithoutReadings([{ roomId: 4, roomName: 'P101' }])
    await renderPage()
    await user.click(await screen.findByRole('radio', { name: /^Theo đồng hồ/ }))
    await user.type(screen.getByLabelText('Giá nước (đ mỗi m³)'), '15000')
    await user.click(save())
    const field = await screen.findByLabelText('Số nước trên đồng hồ, P101')
    await waitFor(() => expect(field).toHaveFocus())
    await user.type(field, '120')
    await user.click(way('Theo đầu người'))
    await user.click(way('Theo đồng hồ'))
    expect(screen.getByLabelText('Số nước trên đồng hồ, P101')).toHaveValue('120')
    expect(way('Theo đồng hồ')).toHaveFocus()
  })

  it('going back to the meter asks the readings the server names, then sends them', async () => {
    const user = userEvent.setup()
    serve({ electricPrice: 3500, waterPrice: 60000, waterMode: 'person' })
    const needStart = [
      { roomId: 4, roomName: 'P101' },
      { roomId: 9, roomName: 'P102' }
    ]
    await refuseWithoutReadings(needStart)
    await renderPage()
    await user.click(await screen.findByRole('radio', { name: /^Theo đồng hồ/ }))
    await user.type(screen.getByLabelText('Giá nước (đ mỗi m³)'), '15000')
    expect(screen.queryByLabelText(/Số nước trên đồng hồ/)).toBeNull()
    await user.click(save())
    expect(await screen.findByText('Còn phòng chưa có số nước.')).toHaveAttribute('role', 'alert')
    expect(screen.getByText(/để không tính nhầm/)).toBeInTheDocument()
    const first = screen.getByLabelText('Số nước trên đồng hồ, P101')
    const second = screen.getByLabelText('Số nước trên đồng hồ, P102')
    expect(first).toBeRequired()
    await waitFor(() => expect(first).toHaveFocus())
    await user.type(first, '120')
    await user.click(save())
    expect(puts()).toHaveLength(1) // the second room is still empty
    await user.type(second, '1.305')
    await user.click(save())
    await screen.findByText(/^Đã lưu\./)
    expect(puts()[1][2]).toEqual({
      electricPrice: 3500,
      waterPrice: 15000,
      waterMode: 'meter',
      waterStarts: [
        { roomId: 4, reading: 120 },
        { roomId: 9, reading: 1305 }
      ]
    })
    expect(screen.queryByLabelText(/Số nước trên đồng hồ/)).toBeNull()
  })
})
