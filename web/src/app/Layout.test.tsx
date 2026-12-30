import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryHistory, createRootRoute, createRoute, createRouter, RouterProvider } from '@tanstack/react-router'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { useBranch, type Branch } from '@/lib/branch-store'
import { Layout } from './Layout'
import { useCommandMenu } from './command-store'
import { useSession } from './session'
import { StatusBadge } from '@/components/StatusBadge'
import { Money } from '@/components/Money'

vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: vi.fn() }))
const branch = (id: number, name: string): Branch => ({
  id,
  name,
  address: null,
  position: id,
  rooms: 1,
  latitude: null,
  longitude: null,
  color: 'cyan'
})
const serve = (list: Branch[]) => vi.mocked(api).mockResolvedValue(list as never)

const signedIn = (isAdmin: boolean, pending = 0) =>
  useSession.setState({
    session: { kind: 'in', user: { id: 1, isAdmin, pending, email: null, canMail: true } },
    boot: async () => {} // signing out here would empty the branch store under a Layout that App would have removed
  })

const seen: (number | null)[] = [] // the branch in the store each time a page renders
const renderLayout = async (entry = '/hoa-don') => {
  const root = createRootRoute({ component: Layout })
  const routes = ['tong-quan', 'hoa-don', 'thu-chi', 'phong', 'nguoi-thue', 'cai-dat', 'tai-khoan', 'quan-tri'].map(
    (p) =>
      createRoute({
        getParentRoute: () => root,
        path: `/${p}`,
        component: () => {
          seen.push(useBranch.getState().branchId)
          return <h1>{p}</h1>
        }
      })
  )
  const picker = createRoute({ getParentRoute: () => root, path: '/', component: () => <h1>picker</h1> })
  const router = createRouter({
    routeTree: root.addChildren([picker, ...routes]),
    history: createMemoryHistory({ initialEntries: [entry] })
  })
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  await screen.findByRole('heading', { level: 1 })
}

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  seen.length = 0
  useBranch.setState({ branchId: 0, last: 0, entered: true, count: 0 })
  serve([branch(1, 'Nhà chính')])
  useCommandMenu.setState({ open: false }) // the store outlives a test
  signedIn(false)
})

it('shows the six menu links with the current one marked, plus the skip link', async () => {
  await renderLayout()
  const nav = screen.getByRole('navigation', { name: 'Chính' })
  const links = [...nav.querySelectorAll('a')]
  expect(links.map((a) => a.textContent)).toEqual(['Tổng quan', 'Hóa đơn', 'Thu chi', 'Phòng', 'Người thuê', 'Cài đặt'])
  expect(screen.getByRole('link', { name: 'Hóa đơn' })).toHaveAttribute('aria-current', 'page')
  expect(screen.getByRole('button', { name: 'Tới nội dung chính' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Tài khoản' })).toBeInTheDocument()
})

it('opens the command menu from the button and with Ctrl K, Esc closes it', async () => {
  await renderLayout()
  await userEvent.click(screen.getByRole('button', { name: /Tìm hoặc lệnh/ }))
  expect(await screen.findByRole('dialog', { name: 'Bảng lệnh' })).toBeInTheDocument()
  await userEvent.keyboard('{Escape}')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  await userEvent.keyboard('{Control>}k{/Control}')
  expect(await screen.findByRole('dialog', { name: 'Bảng lệnh' })).toBeInTheDocument()
})

it('switches the theme from the account menu', async () => {
  await renderLayout()
  await userEvent.click(screen.getByRole('button', { name: 'Tài khoản' }))
  await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Tối' }))
  expect(document.documentElement).toHaveClass('dark')
  expect(localStorage.getItem('theme')).toBe('dark')
  await userEvent.click(screen.getByRole('button', { name: 'Tài khoản' }))
  expect(await screen.findByRole('menuitemradio', { name: 'Tối' })).toBeChecked()
})

it('StatusBadge has a default text per kind and Money formats with the đ sign', () => {
  render(
    <>
      <StatusBadge kind='owe' />
      <StatusBadge kind='paid' text='Đã thu 12/05' />
      <Money value={1500000} />
    </>
  )
  expect(screen.getByText('Chưa thu')).toBeInTheDocument()
  expect(screen.getByText('Đã thu 12/05')).toBeInTheDocument()
  expect(screen.getByText('1.500.000 đ')).toHaveClass('tabular-nums')
})

const two = () => serve([branch(1, 'Nhà chính'), branch(2, 'Cơ sở Bình Thạnh')])
const navLinks = () =>
  [...screen.getByRole('navigation', { name: 'Chính' }).querySelectorAll('a')].map((a) => a.textContent)

it('not entered: #/hoa-don lands on the picker, with no nav and no chip', async () => {
  two()
  useBranch.setState({ branchId: 1, entered: false })
  await renderLayout('/hoa-don')
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('picker')
  expect(screen.queryByRole('navigation')).toBeNull()
  expect(screen.queryByRole('button', { name: /Đổi chi nhánh/ })).toBeNull()
  expect(seen).toEqual([])
})

it('entered: six links and the branch button first in the bar', async () => {
  two()
  useBranch.setState({ branchId: 2, entered: true })
  await renderLayout('/tong-quan')
  expect(navLinks()).toEqual(['Tổng quan', 'Hóa đơn', 'Thu chi', 'Phòng', 'Người thuê', 'Cài đặt'])
  const chip = screen.getByRole('button', { name: 'Đổi chi nhánh, đang ở Cơ sở Bình Thạnh' })
  expect(chip).toHaveTextContent('Cơ sở Bình Thạnh')
  expect(chip).not.toHaveTextContent('Nhà trọ')
})

it('"Tất cả" mode: only Tổng quan and Thu chi, chip says Tất cả chi nhánh', async () => {
  two()
  useBranch.setState({ branchId: null, entered: true })
  await renderLayout('/tong-quan')
  expect(navLinks()).toEqual(['Tổng quan', 'Thu chi'])
  expect(screen.getByRole('button', { name: 'Đổi chi nhánh, đang ở Tất cả chi nhánh' })).toHaveTextContent(
    'Tất cả chi nhánh'
  )
})

it('Đổi leaves the branch and goes back to the picker', async () => {
  two()
  useBranch.setState({ branchId: 1, entered: true })
  await renderLayout('/phong')
  await userEvent.click(screen.getByRole('button', { name: /Đổi chi nhánh/ }))
  expect(await screen.findByText('picker')).toBeInTheDocument()
  expect(useBranch.getState().entered).toBe(false)
  expect(screen.queryByRole('navigation')).toBeNull()
})

it('"Tất cả" mode: deep links to other pages go to Tổng quan', async () => {
  two()
  useBranch.setState({ branchId: null, entered: true })
  await renderLayout('/hoa-don')
  expect(await screen.findByText('tong-quan')).toBeInTheDocument()
})

it('"Tất cả" mode: Thu chi opens, it covers every branch', async () => {
  two()
  useBranch.setState({ branchId: null, entered: true })
  await renderLayout('/thu-chi')
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('thu-chi')
  expect(seen).toEqual([null])
})

it('a list that grows from one to several branches shows the picker, not the old auto-entry', async () => {
  useBranch.setState({ branchId: 0, entered: false })
  await renderLayout('/hoa-don')
  expect(useBranch.getState().entered).toBe(false)
})

it('the chip is at least 44px tall', async () => {
  two()
  await renderLayout('/tong-quan')
  expect(screen.getByRole('button', { name: /Đổi chi nhánh/ })).toHaveClass('h-11')
})

it('logging out leaves the branch, so the next login opens the picker', async () => {
  two()
  useBranch.setState({ branchId: 1, entered: true })
  await renderLayout('/tong-quan')
  await userEvent.click(screen.getByRole('button', { name: 'Tài khoản' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Đăng xuất mọi thiết bị' }))
  expect(useBranch.getState().entered).toBe(false)
  await waitFor(() => expect(localStorage.getItem('session-changed')).not.toBeNull()) // other tabs are told
})

it('logging out from the account page goes to the picker too', async () => {
  two()
  useBranch.setState({ branchId: 1, entered: true })
  await renderLayout('/tai-khoan')
  await userEvent.click(screen.getByRole('button', { name: 'Tài khoản' }))
  const item = await screen.findByRole('menuitem', { name: 'Đăng xuất mọi thiết bị' })
  expect(item).toHaveClass('min-h-11')
  await userEvent.click(item)
  expect(await screen.findByText('picker')).toBeInTheDocument()
})

it('one branch: no picker on the way in, straight to the page; the branch button is still there', async () => {
  useBranch.setState({ branchId: 0, entered: false })
  await renderLayout('/')
  expect(await screen.findByText('tong-quan')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Đổi chi nhánh, đang ở Nhà chính' })).toBeInTheDocument()
  expect(navLinks()).toHaveLength(6)
})

it('one branch: the branch button opens the picker and it stays (to add a branch there)', async () => {
  useBranch.setState({ branchId: 0, entered: false })
  await renderLayout('/tong-quan')
  await userEvent.click(await screen.findByRole('button', { name: /Đổi chi nhánh/ }))
  expect(await screen.findByText('picker')).toBeInTheDocument()
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('picker')
})

it('one branch with the page asked for: it opens without a trip through the picker', async () => {
  useBranch.setState({ branchId: 0, entered: false })
  await renderLayout('/hoa-don')
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('hoa-don')
})

it('the picker shows the logo (never wrapping); inside a branch the branch button takes its place', async () => {
  two()
  useBranch.setState({ branchId: 1, entered: false })
  await renderLayout('/')
  expect(screen.getByText('Nhà trọ').closest('span')).toHaveClass('whitespace-nowrap', 'shrink-0')
})

it('a stored branch that no longer exists is replaced before any page renders', async () => {
  localStorage.setItem('branch', '9')
  useBranch.setState({ branchId: 9 })
  serve([branch(1, 'Nhà chính'), branch(2, 'Cơ sở Bình Thạnh')])
  await renderLayout()
  expect(seen).not.toContain(9)
  expect(seen).not.toContain(0)
  expect(useBranch.getState().branchId).toBe(1)
})

const backdrop = () => document.querySelector('.scene')

it('a working page has one quiet backdrop: behind, hidden from screen readers and clicks, not printed', async () => {
  await renderLayout()
  expect(document.querySelectorAll('.scene')).toHaveLength(1)
  expect(backdrop()).toHaveAttribute('aria-hidden', 'true')
  expect(backdrop()).toHaveClass('scene-page', 'pointer-events-none', 'fixed', '-z-10', 'print:hidden')
})

it('the picker shows the whole picture, painted in the same frame as the page', async () => {
  two()
  useBranch.setState({ branchId: 1, entered: false })
  await renderLayout('/')
  expect(document.querySelectorAll('.scene')).toHaveLength(1)
  expect(backdrop()).toHaveAttribute('aria-hidden', 'true')
  expect(backdrop()).toHaveClass('pointer-events-none', 'fixed', 'h-full', '-z-10')
  expect(backdrop()).not.toHaveClass('scene-page')
  expect(backdrop()).toHaveAttribute('decoding', 'sync')
})

it('the account menu opens the account page', async () => {
  await renderLayout()
  await userEvent.click(screen.getByRole('button', { name: 'Tài khoản' }))
  const items = await screen.findAllByRole('menuitem')
  expect(items[0]).toHaveTextContent('Tài khoản, mật khẩu')
  expect(items[0]).toHaveClass('min-h-11')
  await userEvent.click(items[0]!)
  expect(await screen.findByRole('heading', { level: 1, name: 'tai-khoan' })).toBeInTheDocument()
})

it('Ctrl+click on it stays here, so the focus returns to the avatar', async () => {
  await renderLayout()
  const avatar = screen.getByRole('button', { name: 'Tài khoản' })
  await userEvent.click(avatar)
  fireEvent.click((await screen.findAllByRole('menuitem'))[0]!, { ctrlKey: true })
  await waitFor(() => expect(avatar).toHaveFocus())
})

it('account page before a branch is entered: it opens, with "Chọn chi nhánh" and no menu', async () => {
  two()
  useBranch.setState({ branchId: 1, entered: false })
  await renderLayout('/tai-khoan')
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('tai-khoan')
  expect(screen.queryByRole('navigation')).toBeNull()
  const chip = screen.getByRole('button', { name: 'Chọn chi nhánh' })
  expect(chip).toHaveTextContent('Chọn chi nhánh')
  expect(chip).toHaveClass('h-11')
  await userEvent.click(chip)
  expect(await screen.findByText('picker')).toBeInTheDocument()
})

it('account page inside a branch: the usual bar', async () => {
  two()
  useBranch.setState({ branchId: 2, entered: true })
  await renderLayout('/tai-khoan')
  expect(screen.getByRole('button', { name: 'Đổi chi nhánh, đang ở Cơ sở Bình Thạnh' })).toBeInTheDocument()
  expect(navLinks()).toHaveLength(6)
})

it('account page with one branch and nothing entered: the usual bar', async () => {
  useBranch.setState({ branchId: 0, entered: false })
  await renderLayout('/tai-khoan')
  expect(await screen.findByRole('button', { name: 'Đổi chi nhánh, đang ở Nhà chính' })).toBeInTheDocument()
  expect(navLinks()).toHaveLength(6)
})

it('"Tất cả" mode: the account page is not sent to Tổng quan', async () => {
  two()
  useBranch.setState({ branchId: null, entered: true })
  await renderLayout('/tai-khoan')
  await new Promise((resolve) => setTimeout(resolve, 50))
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('tai-khoan')
})

const tone = () => [...document.querySelector('header')!.classList].filter((c) => c.startsWith('tone-'))
const pink = () => serve([branch(1, 'Nhà chính'), { ...branch(2, 'Cơ sở Hai'), color: 'pink' }])

it('the bar takes the colour of the entered branch', async () => {
  pink()
  useBranch.setState({ branchId: 2, entered: true })
  await renderLayout('/hoa-don')
  expect(tone()).toEqual(['tone-pink'])
})

it.each([
  ['the picker', '/', 2, false],
  ['"Tất cả chi nhánh"', '/tong-quan', null, true],
  ['the account page with no branch entered', '/tai-khoan', 2, false]
])('%s keeps the plain bar', async (_what, path, branchId, entered) => {
  pink()
  useBranch.setState({ branchId, entered })
  await renderLayout(path)
  expect(tone()).toEqual([])
})

it('"Quản trị" with the number waiting is in the avatar menu of an admin only', async () => {
  await renderLayout()
  await userEvent.click(screen.getByRole('button', { name: 'Tài khoản' }))
  expect(await screen.findByRole('menuitem', { name: 'Tài khoản, mật khẩu' })).toBeInTheDocument()
  expect(screen.queryByRole('menuitem', { name: /Quản trị/ })).toBeNull()
  await userEvent.keyboard('{Escape}')
  signedIn(true, 2)
  await userEvent.click(screen.getByRole('button', { name: 'Tài khoản' }))
  const item = await screen.findByRole('menuitem', { name: /Quản trị/ })
  expect(item).toHaveTextContent('2')
  expect(item).toHaveAccessibleName('Quản trị 2 chờ duyệt')
  await userEvent.click(item)
  expect(await screen.findByRole('heading', { level: 1, name: 'quan-tri' })).toBeInTheDocument()
})

it('the admin page belongs to no branch: it opens with none entered', async () => {
  signedIn(true)
  two()
  useBranch.setState({ branchId: 1, entered: false })
  await renderLayout('/quan-tri')
  expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('quan-tri')
  expect(screen.getByRole('button', { name: 'Chọn chi nhánh' })).toBeInTheDocument()
})
