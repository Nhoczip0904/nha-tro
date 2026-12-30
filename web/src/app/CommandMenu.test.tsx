import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { useBranch, type Branch } from '@/lib/branch-store'
import { useMonth } from '@/lib/month-store'
import { closeOverlays, Dialogs, openPanel } from '@/components/Dialogs'
import { CommandMenu } from './CommandMenu'
import { useCommandMenu } from './command-store'

vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: vi.fn() }))

const one: Branch[] = [
  { id: 1, name: 'Nhà chính', address: null, position: 0, rooms: 3, latitude: null, longitude: null, color: 'cyan' }
]
const two: Branch[] = [
  ...one,
  {
    id: 2,
    name: 'Cơ sở Bình Thạnh',
    address: '12 Xô Viết',
    position: 1,
    rooms: 1,
    latitude: null,
    longitude: null,
    color: 'cyan'
  }
]
let branches = one
// every path answers by its own data: /branches is not a room list
const answer = async (_m: unknown, path: unknown) => {
  const p = String(path)
  if (p === '/branches') return branches
  if (p.startsWith('/rooms')) return rooms
  throw new Error(`unexpected ${p}`)
}

const rooms = [
  {
    id: 11,
    branchId: 1,
    name: '101',
    floor: 1,
    isActive: true,
    tenantName: 'Lê Văn An',
    tenants: [{ id: 1, name: 'Lê Văn An', phone: '0901', isMain: true }]
  },
  {
    id: 34,
    branchId: 1,
    name: '304',
    floor: 3,
    isActive: true,
    tenantName: 'Trần Thị Bình',
    tenants: [{ id: 2, name: 'Trần Thị Bình', phone: null, isMain: true }]
  },
  { id: 40, branchId: 1, name: '999', floor: 9, isActive: false, tenantName: null, tenants: [] },
  {
    id: 51,
    branchId: 2,
    name: '101',
    floor: 1,
    isActive: true,
    tenantName: 'Phạm Dũng',
    tenants: [{ id: 3, name: 'Phạm Dũng', phone: null, isMain: true }]
  }
]

async function setup() {
  const root = createRootRoute({
    component: () => (
      <>
        <CommandMenu />
        <Dialogs />
      </>
    )
  })
  const routes = ['tong-quan', 'hoa-don', 'phong', 'nguoi-thue', 'cai-dat'].map((p) =>
    createRoute({ getParentRoute: () => root, path: `/${p}`, component: () => null })
  )
  const router = createRouter({
    routeTree: root.addChildren(routes),
    history: createMemoryHistory({ initialEntries: ['/tong-quan'] })
  })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  await waitFor(() => expect(router.state.status).toBe('idle'))
  return router
}

afterEach(() => act(() => closeOverlays()))
beforeEach(() => {
  localStorage.clear()
  document.documentElement.classList.remove('dark')
  useCommandMenu.setState({ open: false })
  useMonth.setState({ room: null })
  branches = one
  useBranch.setState({ branchId: 1, entered: false })
  vi.mocked(api).mockReset()
  vi.mocked(api).mockImplementation(answer as never)
})

it('Ctrl K, type a room number, Enter: opens the invoices page with that room', async () => {
  const router = await setup()
  await userEvent.keyboard('{Control>}k{/Control}')
  await userEvent.type(await screen.findByPlaceholderText(/Tìm phòng/), '304')
  expect(await screen.findByText('Phòng 304')).toBeInTheDocument()
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(router.state.location.pathname).toBe('/hoa-don'))
  expect(useMonth.getState().room).toBe(34)
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

it('finds a room by tenant name, never shows or searches a CCCD', async () => {
  const router = await setup()
  await userEvent.keyboard('{Control>}k{/Control}')
  await userEvent.type(await screen.findByPlaceholderText(/Tìm phòng/), 'bình')
  await userEvent.click(await screen.findByText('Phòng 304'))
  await waitFor(() => expect(router.state.location.pathname).toBe('/hoa-don'))
  expect(useMonth.getState().room).toBe(34)
  expect(JSON.stringify(vi.mocked(api).mock.calls)).not.toMatch(/cccd|idNumber/i)
})

it('going to another page closes a panel left open on the old one', async () => {
  await setup()
  const user = userEvent.setup()
  act(() => {
    openPanel('Mở dở', <p>nội dung</p>)
  })
  await user.keyboard('{Control>}k{/Control}')
  await user.type(await screen.findByPlaceholderText(/Tìm phòng/), 'Cài đặt')
  await user.keyboard('{Enter}')
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Mở dở' })).toBeNull())
})

it('a page name goes to that page', async () => {
  const router = await setup()
  await userEvent.keyboard('{Control>}k{/Control}')
  await userEvent.type(await screen.findByPlaceholderText(/Tìm phòng/), 'cài đặt')
  await userEvent.keyboard('{Enter}')
  await waitFor(() => expect(router.state.location.pathname).toBe('/cai-dat'))
})

it('"Đổi sáng/tối" flips the theme and closes', async () => {
  await setup()
  await userEvent.keyboard('{Control>}k{/Control}')
  await userEvent.type(await screen.findByPlaceholderText(/Tìm phòng/), 'sáng')
  await userEvent.keyboard('{Enter}')
  expect(document.documentElement).toHaveClass('dark')
  expect(localStorage.getItem('theme')).toBe('dark')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

it('Esc closes and gives focus back', async () => {
  await setup()
  const opener = document.body.appendChild(document.createElement('button'))
  opener.focus()
  await userEvent.keyboard('{Control>}k{/Control}')
  await screen.findByRole('dialog', { name: 'Bảng lệnh' })
  await userEvent.keyboard('{Escape}')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(opener).toHaveFocus()
  opener.remove()
})

it('still lists pages when rooms fail to load', async () => {
  vi.mocked(api).mockRejectedValue(new Error('x'))
  await setup()
  await userEvent.keyboard('{Control>}k{/Control}')
  expect(await screen.findByText('Cài đặt')).toBeInTheDocument()
})

it('with two branches "101" finds both rooms, each with its branch name', async () => {
  branches = two
  await setup()
  await userEvent.keyboard('{Control>}k{/Control}')
  await userEvent.type(await screen.findByPlaceholderText(/Tìm phòng/), '101')
  const hits = await screen.findAllByText(/Phòng 101/)
  expect(hits).toHaveLength(2)
  expect(screen.getByText(/Nhà chính · Lê Văn An/)).toBeInTheDocument()
  expect(screen.getByText(/Cơ sở Bình Thạnh · Phạm Dũng/)).toBeInTheDocument()
})

it('choosing a room of another branch switches the branch and opens that room', async () => {
  branches = two
  const router = await setup()
  await userEvent.keyboard('{Control>}k{/Control}')
  await userEvent.type(await screen.findByPlaceholderText(/Tìm phòng/), 'Dũng')
  await userEvent.click(await screen.findByText(/Phòng 101/))
  await waitFor(() => expect(router.state.location.pathname).toBe('/hoa-don'))
  expect(useBranch.getState()).toMatchObject({ branchId: 2, entered: true }) // inside the room's branch
  expect(useMonth.getState().room).toBe(51) // the branch switch did not wipe the room just chosen
})

it('"Chuyển chi nhánh: <tên>" switches the branch; none with one branch', async () => {
  branches = two
  await setup()
  await userEvent.keyboard('{Control>}k{/Control}')
  await userEvent.type(await screen.findByPlaceholderText(/Tìm phòng/), 'chuyển')
  await userEvent.click(await screen.findByText('Chuyển chi nhánh: Cơ sở Bình Thạnh'))
  expect(useBranch.getState()).toMatchObject({ branchId: 2, entered: true })
})

it('with one branch no branch command or branch name is shown', async () => {
  await setup()
  await userEvent.keyboard('{Control>}k{/Control}')
  await screen.findAllByText('Phòng 101')
  expect(screen.queryByText(/Chuyển chi nhánh/)).toBeNull()
  expect(screen.queryByText(/Nhà chính/)).toBeNull()
})
