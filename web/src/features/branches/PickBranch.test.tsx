import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { useBranch, type Branch } from '@/lib/branch-store'
import { confirmDialog, Dialogs } from '@/components/Dialogs'
import { PickBranch } from './PickBranch'

const map = vi.hoisted(() => ({
  props: null as null | {
    hotId: number | null
    onPick: (id: number) => void
    draft: null | { id: number | null; name: string }
  }
}))
vi.mock('./BranchMap', () => ({
  BranchMap: (p: NonNullable<typeof map.props>) => {
    map.props = p
    return <div data-testid='map'>{`hot:${p.hotId}`}</div>
  }
}))

vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: vi.fn() }))
const branch = (id: number, name: string, address: string | null = null): Branch => ({
  id,
  name,
  address,
  position: id,
  rooms: id + 3,
  latitude: null,
  longitude: null,
  color: 'cyan'
})
const draw = async (list: Branch[]) => {
  vi.mocked(api).mockResolvedValue(list as never)
  const root = createRootRoute()
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({ getParentRoute: () => root, path: '/', component: PickBranch }),
      createRoute({ getParentRoute: () => root, path: '/tong-quan', component: () => <h1>Tổng quan</h1> })
    ]),
    history: createMemoryHistory({ initialEntries: ['/'] })
  })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
      <Dialogs />
    </QueryClientProvider>
  )
  await screen.findByRole('heading', { name: 'Chọn chi nhánh' })
  await screen.findAllByRole('button')
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  useBranch.setState({ branchId: 0, last: 0, entered: false })
})

it('lists each branch with address (or a note) and room count, plus the all-branches card', async () => {
  await draw([branch(1, 'Nhà chính', '1 Lê Lợi'), branch(2, 'Cơ sở Hai')])
  expect(screen.getByText('Bấm vào một chi nhánh để mở.')).toBeInTheDocument()
  expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('2 chi nhánh')
  const first = screen.getByRole('button', { name: /^Nhà chính/ })
  expect(first).toHaveTextContent('1 Lê Lợi')
  expect(first).toHaveTextContent('4 phòng')
  expect(screen.getByRole('button', { name: /^Cơ sở Hai/ })).toHaveTextContent('Chưa có địa chỉ')
  expect(screen.getByRole('button', { name: 'Tổng hợp tất cả chi nhánh' })).toBeInTheDocument()
})

it('a click enters that branch and opens Tổng quan', async () => {
  await draw([branch(1, 'Nhà chính'), branch(2, 'Cơ sở Hai')])
  await userEvent.click(screen.getByRole('button', { name: /^Cơ sở Hai/ }))
  expect(await screen.findByRole('heading', { name: 'Tổng quan' })).toBeInTheDocument()
  expect(useBranch.getState()).toMatchObject({ branchId: 2, entered: true })
})

it('the all-branches card enters "Tất cả"', async () => {
  await draw([branch(1, 'Nhà chính'), branch(2, 'Cơ sở Hai')])
  await userEvent.click(screen.getByRole('button', { name: 'Tổng hợp tất cả chi nhánh' }))
  expect(await screen.findByRole('heading', { name: 'Tổng quan' })).toBeInTheDocument()
  expect(useBranch.getState()).toMatchObject({ branchId: null, entered: true })
})

it('with one branch there is no all-branches card', async () => {
  await draw([branch(1, 'Nhà chính')])
  expect(screen.queryByRole('button', { name: 'Tổng hợp tất cả chi nhánh' })).toBeNull()
})

it('search filters by name or address, as typed', async () => {
  await draw([branch(1, 'Nhà chính', '1 Lê Lợi'), branch(2, 'Cơ sở Hai', '2 Hai Bà Trưng')])
  const box = screen.getByRole('searchbox', { name: 'Tìm chi nhánh' })
  await userEvent.type(box, 'lê lợi')
  expect(screen.getByRole('button', { name: /^Nhà chính/ })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /^Cơ sở Hai/ })).toBeNull()
  await userEvent.clear(box)
  await userEvent.type(box, 'hai')
  expect(screen.queryByRole('button', { name: /^Nhà chính/ })).toBeNull()
  expect(screen.getByRole('button', { name: /^Cơ sở Hai/ })).toBeInTheDocument()
  await userEvent.clear(box)
  await userEvent.type(box, 'zzz')
  expect(screen.getByText('Không có chi nhánh nào khớp.')).toBeInTheDocument()
})

it('hovering a card highlights its pin; a pin click enters the branch', async () => {
  await draw([branch(1, 'Nhà chính'), branch(2, 'Cơ sở Hai')])
  expect(screen.getByTestId('map')).toHaveTextContent('hot:null')
  await userEvent.hover(screen.getByRole('button', { name: /^Cơ sở Hai/ }))
  expect(screen.getByTestId('map')).toHaveTextContent('hot:2')
  await userEvent.unhover(screen.getByRole('button', { name: /^Cơ sở Hai/ }))
  expect(screen.getByTestId('map')).toHaveTextContent('hot:null')
  act(() => map.props!.onPick(1))
  expect(await screen.findByRole('heading', { name: 'Tổng quan' })).toBeInTheDocument()
  expect(useBranch.getState()).toMatchObject({ branchId: 1, entered: true })
})

it('a branch without a position says so', async () => {
  await draw([{ ...branch(1, 'Nhà chính'), latitude: 10.8, longitude: 106.7 }, branch(2, 'Cơ sở Hai')])
  expect(screen.getByRole('button', { name: /^Nhà chính/ })).not.toHaveTextContent('Chưa đặt vị trí')
  expect(screen.getByRole('button', { name: /^Cơ sở Hai/ })).toHaveTextContent('Chưa đặt vị trí')
})

describe('managing branches here (not in Cài đặt)', () => {
  afterEach(async () => {
    const cancel = screen.queryByRole('button', { name: 'Hủy' })
    if (cancel) await userEvent.click(cancel)
  })

  it('adds a branch from the list header', async () => {
    const user = userEvent.setup()
    await draw([branch(1, 'Nhà chính')])
    vi.mocked(api).mockResolvedValue(null as never)
    await user.click(screen.getByRole('button', { name: 'Thêm chi nhánh' }))
    await user.type(await screen.findByLabelText('Tên chi nhánh'), 'Cơ sở 2')
    await user.click(screen.getByRole('button', { name: 'Lưu chi nhánh' }))
    expect(vi.mocked(api)).toHaveBeenCalledWith('POST', '/branches', {
      name: 'Cơ sở 2',
      address: null,
      latitude: null,
      longitude: null,
      color: 'mint'
    })
  })

  it('each card has a menu to edit, move and delete; a refused delete shows the server message', async () => {
    const user = userEvent.setup()
    await draw([branch(1, 'Nhà chính'), branch(2, 'Cơ sở Hai')])
    vi.mocked(api).mockImplementation(async (m) => {
      if (m === 'DELETE') throw new Error('Chi nhánh còn phòng, không xóa được.')
      return null as never
    })
    await user.click(screen.getByRole('button', { name: 'Thao tác chi nhánh Nhà chính' }))
    expect(await screen.findByRole('menuitem', { name: 'Sửa' })).toBeInTheDocument()
    expect(screen.getByRole('menuitem', { name: 'Lên' })).toHaveAttribute('data-disabled')
    expect(screen.getByRole('menuitem', { name: 'Xuống' })).not.toHaveAttribute('data-disabled')
    await user.click(screen.getByRole('menuitem', { name: 'Xóa' }))
    await user.click(await screen.findByRole('button', { name: 'Xóa chi nhánh' }))
    expect(await screen.findByText('Chi nhánh còn phòng, không xóa được.')).toBeInTheDocument()
    expect(vi.mocked(api)).toHaveBeenCalledWith('DELETE', '/branches/1')
  })

  it('moving a branch down sends the new order', async () => {
    const user = userEvent.setup()
    await draw([branch(1, 'Nhà chính'), branch(2, 'Cơ sở Hai')])
    vi.mocked(api).mockResolvedValue(null as never)
    await user.click(screen.getByRole('button', { name: 'Thao tác chi nhánh Nhà chính' }))
    await user.click(await screen.findByRole('menuitem', { name: 'Xuống' }))
    expect(vi.mocked(api)).toHaveBeenCalledWith('PUT', '/branches/order', [2, 1])
  })
})

describe('the form takes the place of the list', () => {
  const two = () => [branch(1, 'Nhà chính'), branch(2, 'Cơ sở Hai')]
  const listGone = () => {
    expect(screen.queryByRole('searchbox', { name: 'Tìm chi nhánh' })).toBeNull()
    expect(screen.queryByRole('button', { name: /^Nhà chính/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Tổng hợp tất cả chi nhánh' })).toBeNull()
  }

  it('Thêm: same card and map, focus on the name; Hủy brings the list back and focuses Thêm', async () => {
    const user = userEvent.setup()
    await draw(two())
    const mapNode = screen.getByTestId('map')
    await user.click(screen.getByRole('button', { name: 'Thêm chi nhánh' }))
    listGone()
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByRole('heading', { level: 2, name: 'Thêm chi nhánh' })).toBeInTheDocument()
    expect(screen.getByText('Đặt tên và vị trí rồi lưu chi nhánh.')).toBeInTheDocument()
    expect(screen.getByLabelText('Tên chi nhánh')).toHaveFocus()
    expect(screen.getByTestId('map')).toBe(mapNode)
    await user.type(screen.getByLabelText('Tên chi nhánh'), 'Kho')
    expect(map.props!.draft).toMatchObject({ id: null, name: 'Kho' })
    await user.click(screen.getByRole('button', { name: 'Hủy' }))
    expect(screen.getByRole('button', { name: 'Thêm chi nhánh' })).toHaveFocus()
    expect(screen.getByText('Bấm vào một chi nhánh để mở.')).toBeInTheDocument()
    expect(map.props!.draft).toBeNull()
  })

  it('Sửa: focus on the name; Esc goes back to that branch menu button', async () => {
    const user = userEvent.setup()
    await draw(two())
    const menu = screen.getByRole('button', { name: 'Thao tác chi nhánh Cơ sở Hai' })
    await user.click(menu)
    await user.click(await screen.findByRole('menuitem', { name: 'Sửa' }))
    expect(await screen.findByRole('heading', { level: 2, name: 'Sửa chi nhánh Cơ sở Hai' })).toBeInTheDocument()
    await vi.waitFor(() => expect(screen.getByLabelText('Tên chi nhánh')).toHaveFocus())
    expect(map.props!.draft).toMatchObject({ id: 2 })
    await user.keyboard('{Escape}')
    expect(screen.queryByLabelText('Tên chi nhánh')).toBeNull()
    expect(menu).toHaveFocus()
  })

  it('Esc that closes a dialog leaves the form open', async () => {
    const user = userEvent.setup()
    await draw(two())
    await user.click(screen.getByRole('button', { name: 'Thêm chi nhánh' }))
    act(() => {
      confirmDialog({ title: 'Hỏi', body: 'x', okText: 'OK' })
    })
    await screen.findByRole('alertdialog')
    await user.keyboard('{Escape}')
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(screen.getByLabelText('Tên chi nhánh')).toBeInTheDocument()
    await user.keyboard('{Escape}')
    expect(screen.queryByLabelText('Tên chi nhánh')).toBeNull()
  })

  it('after a successful save the focus is back on the button that opened the form', async () => {
    const user = userEvent.setup()
    await draw(two())
    vi.mocked(api).mockImplementation(async (m) => (m === 'GET' ? two() : null) as never)
    await user.click(screen.getByRole('button', { name: 'Thêm chi nhánh' }))
    await user.type(screen.getByLabelText('Tên chi nhánh'), 'Kho')
    await user.click(screen.getByRole('button', { name: 'Lưu chi nhánh' }))
    await vi.waitFor(() => expect(screen.getByRole('button', { name: 'Thêm chi nhánh' })).toHaveFocus())
    const menu = screen.getByRole('button', { name: 'Thao tác chi nhánh Cơ sở Hai' })
    await user.click(menu)
    await user.click(await screen.findByRole('menuitem', { name: 'Sửa' }))
    await user.click(await screen.findByRole('button', { name: 'Lưu chi nhánh' }))
    await vi.waitFor(() => expect(menu).toHaveFocus())
  })

  it('after saving, the new branch is in the list even with a search typed before', async () => {
    const user = userEvent.setup()
    await draw(two())
    await user.type(screen.getByRole('searchbox'), 'nhà')
    await user.click(screen.getByRole('button', { name: 'Thêm chi nhánh' }))
    await user.type(screen.getByLabelText('Tên chi nhánh'), 'Kho')
    vi.mocked(api).mockImplementation(async (m) => (m === 'GET' ? [...two(), branch(3, 'Kho')] : null) as never)
    await user.click(screen.getByRole('button', { name: 'Lưu chi nhánh' }))
    expect(await screen.findByRole('button', { name: /^Kho/ })).toBeInTheDocument()
    expect(screen.getByRole('searchbox')).toHaveValue('')
  })
})

it('each row shows its branch colour', async () => {
  await draw([branch(1, 'Nhà chính'), { ...branch(2, 'Cơ sở Hai'), color: 'lavender' }])
  expect(screen.getByRole('button', { name: /^Cơ sở Hai/ }).querySelector('.tone-lavender')).not.toBeNull()
  expect(screen.getByRole('button', { name: /^Nhà chính/ }).querySelector('.tone-cyan')).not.toBeNull()
})
