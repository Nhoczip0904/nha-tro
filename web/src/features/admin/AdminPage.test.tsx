import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router'
import { api, ApiError } from '@/lib/api'
import { useSession } from '@/app/session'
import { Dialogs } from '@/components/Dialogs'
import { AdminPage } from './AdminPage'

vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: vi.fn() }))

const person = (id: number, name: string, status: string, more: object = {}) => ({
  id,
  name,
  username: null,
  email: `u${id}@example.com`,
  phone: `090000000${id}`,
  status,
  isAdmin: false,
  createdAt: '2026-12-25T03:00:00Z',
  branches: 1,
  rooms: 8,
  ...more
})
let users = [
  person(1, 'Chủ Trọ', 'active', { isAdmin: true, branches: 4, rooms: 11, phone: null }),
  person(2, 'Trần Thị Ví Dụ', 'pending'),
  person(3, 'Nguyễn Văn Mẫu', 'active'),
  person(4, 'Phạm Thử Nghiệm', 'locked')
]
const all = users
let mailed = true

const admin = (isAdmin: boolean) =>
  useSession.setState({
    session: { kind: 'in', user: { id: 1, isAdmin, pending: 1, email: null, canMail: true } }
  })

beforeEach(() => {
  users = all
  mailed = true
  admin(true)
  vi.mocked(api)
    .mockReset()
    .mockImplementation(async (method, path) => {
      if (method === 'GET') return users as never
      const id = Number(/users\/(\d+)/.exec(path)![1])
      if (method === 'DELETE') users = users.filter((u) => u.id !== id)
      else {
        const status = path.endsWith('lock') && !path.endsWith('unlock') ? 'locked' : 'active'
        users = users.map((u) => (u.id === id ? { ...u, status } : u))
      }
      return (path.endsWith('approve') ? { mailed } : null) as never
    })
})

function show() {
  const root = createRootRoute()
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({ getParentRoute: () => root, path: '/quan-tri', component: AdminPage }),
      createRoute({
        getParentRoute: () => root,
        path: '/',
        component: () => (
          <>
            <h1 tabIndex={-1}>picker</h1>
            <button>other page</button>
          </>
        )
      })
    ]),
    history: createMemoryHistory({ initialEntries: ['/quan-tri'] })
  })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
      <Dialogs />
    </QueryClientProvider>
  )
  return router
}
const group = (name: RegExp) => screen.findByRole('region', { name })
const row = async (name: string) => (await screen.findByText(name)).closest('li')!
const calls = () => vi.mocked(api).mock.calls.filter(([m]) => m !== 'GET')

it('a non-admin is sent away and the list is not asked for', async () => {
  admin(false)
  show()
  expect(await screen.findByText('picker')).toBeInTheDocument()
  expect(api).not.toHaveBeenCalled()
})

it('three groups; your own row has no button; the waiting count is amber, not red', async () => {
  show()
  const waiting = await group(/Chờ duyệt/)
  expect(document.title).toBe('Quản trị · Nhà trọ')
  expect(within(waiting).getByText('Trần Thị Ví Dụ')).toBeInTheDocument()
  expect(within(waiting).getByText(/Đăng ký 25\/12\/2026/)).toBeInTheDocument()
  expect(within(waiting).getByText('1', { selector: '.count' })).toBeInTheDocument()
  expect(within(await group(/Đang dùng/)).getByText('Nguyễn Văn Mẫu')).toBeInTheDocument()
  expect(within(await group(/Đã khóa/)).getByText('Phạm Thử Nghiệm')).toBeInTheDocument()
  const own = await row('Chủ Trọ (bạn)')
  expect(within(own).queryByRole('button')).toBeNull()
  expect(own).toHaveTextContent('4 chi nhánh, 11 phòng')
  expect(own).toHaveTextContent('Quản trị viên')
})

it('approve: the person moves to "Đang dùng" and the waiting number drops', async () => {
  show()
  await userEvent.click(within(await row('Trần Thị Ví Dụ')).getByRole('button', { name: /^Duyệt/ }))
  await waitFor(async () => expect(within(await group(/Đang dùng/)).getByText('Trần Thị Ví Dụ')).toBeInTheDocument())
  expect(calls()).toEqual([['POST', '/admin/users/2/approve']])
  expect(useSession.getState().session).toMatchObject({ user: { pending: 0 } })
  expect(screen.queryByText(/không gửi được thư/)).toBeNull()
})

it('approve says when the mail could not be sent', async () => {
  mailed = false
  show()
  await userEvent.click(within(await row('Trần Thị Ví Dụ')).getByRole('button', { name: /^Duyệt/ }))
  expect(await screen.findByText(/không gửi được thư/)).toHaveTextContent('Trần Thị Ví Dụ')
})

it.each([
  ['Trần Thị Ví Dụ', /^Từ chối/, 'Từ chối', ['DELETE', '/admin/users/2']],
  ['Nguyễn Văn Mẫu', /^Khóa/, 'Khóa', ['POST', '/admin/users/3/lock']]
])('%s: asks first, and does nothing on "Giữ lại"', async (name, open, ok, call) => {
  show()
  await userEvent.click(within(await row(name)).getByRole('button', { name: open }))
  await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Giữ lại' }))
  expect(calls()).toEqual([])
  await userEvent.click(within(await row(name)).getByRole('button', { name: open }))
  await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: ok }))
  await waitFor(() => expect(calls()).toEqual([call]))
})

it('unlock is done at once', async () => {
  show()
  await userEvent.click(within(await row('Phạm Thử Nghiệm')).getByRole('button', { name: /^Mở khóa/ }))
  await waitFor(() => expect(calls()).toEqual([['POST', '/admin/users/4/unlock']]))
})

it('a refused action shows the message', async () => {
  show()
  const button = within(await row('Trần Thị Ví Dụ')).getByRole('button', { name: /^Duyệt/ })
  vi.mocked(api).mockRejectedValueOnce(new ApiError('Tài khoản này không còn chờ duyệt.', 409))
  await userEvent.click(button)
  expect(await screen.findByText('Tài khoản này không còn chờ duyệt.')).toBeInTheDocument()
})

it('an action that finishes after the page is left neither reloads the list nor takes the focus', async () => {
  const router = show()
  const button = within(await row('Trần Thị Ví Dụ')).getByRole('button', { name: /^Duyệt/ })
  let answer!: (v: unknown) => void
  vi.mocked(api).mockReturnValueOnce(new Promise((resolve) => (answer = resolve)) as never)
  await userEvent.click(button)
  await act(() => router.navigate({ to: '/' }))
  const other = await screen.findByRole('button', { name: 'other page' })
  other.focus()
  await act(async () => answer({ mailed: true }))
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(other).toHaveFocus()
  expect(vi.mocked(api).mock.calls.filter(([m]) => m === 'GET')).toHaveLength(1)
})
