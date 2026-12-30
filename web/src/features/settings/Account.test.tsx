import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from '@tanstack/react-router'
import { api, ApiError } from '@/lib/api'
import { useBranch } from '@/lib/branch-store'
import { useSession } from '@/app/session'
import { EmailCard, PasswordCard, PhoneCard } from './Account'
import { AccountPage } from './AccountPage'
import { Settings } from './Settings'

vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: vi.fn() }))

const show = (node: React.ReactNode) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      {node}
    </QueryClientProvider>
  )

async function fill(current: string, next: string, again: string) {
  const user = userEvent.setup()
  await user.type(screen.getByLabelText('Mật khẩu hiện tại'), current)
  await user.type(screen.getByLabelText(/^Mật khẩu mới/), next)
  await user.type(screen.getByLabelText('Nhập lại mật khẩu mới'), again)
  await user.click(screen.getByRole('button', { name: 'Đổi mật khẩu' }))
}

const signedIn = (more: object = {}) =>
  useSession.setState({
    session: { kind: 'in', user: { id: 1, isAdmin: true, pending: 0, email: null, canMail: true, ...more } }
  })

beforeEach(() => {
  vi.mocked(api).mockReset() // braces: a returned function would be run as a teardown
  signedIn()
})

describe('PasswordCard', () => {
  it('has the autocomplete attributes a password manager needs', () => {
    show(<PasswordCard />)
    const current = screen.getByLabelText('Mật khẩu hiện tại')
    expect(current).toHaveAttribute('type', 'password')
    expect(current).toHaveAttribute('autocomplete', 'current-password')
    for (const label of [/^Mật khẩu mới/, 'Nhập lại mật khẩu mới']) {
      expect(screen.getByLabelText(label)).toHaveAttribute('autocomplete', 'new-password')
      expect(screen.getByLabelText(label)).toHaveAttribute('minlength', '8')
    }
  })

  it('says to change it on the computer', () => {
    show(<PasswordCard />)
    expect(screen.getByText('Nên đổi mật khẩu ngay trên máy tính.')).toBeInTheDocument()
  })

  it('says which passwords are refused', () => {
    show(<PasswordCard />)
    expect(screen.getByText(/mật khẩu phổ biến.*tên đăng nhập/)).toBeInTheDocument()
  })

  it.each([
    ['Mật khẩu này quá dễ đoán.', /^Mật khẩu mới/],
    ['Mật khẩu hiện tại không đúng.', 'Mật khẩu hiện tại']
  ])('shows the refusal at its field: %s', async (message, label) => {
    vi.mocked(api).mockRejectedValue(new ApiError(message, 400))
    show(<PasswordCard />)
    await fill('matkhau-123', '12345678', '12345678')
    const field = screen.getByLabelText(label)
    await waitFor(() => expect(field).toHaveAccessibleDescription(message))
    expect(field).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getAllByText(message)).toHaveLength(1)
  })

  it('two different new passwords are not sent', async () => {
    show(<PasswordCard />)
    await fill('matkhau-123', 'matkhau-moi-1', 'matkhau-moi-2')
    expect(await screen.findByRole('alert')).toHaveTextContent('Hai lần nhập mật khẩu mới không giống nhau.')
    expect(api).not.toHaveBeenCalled()
  })

  it('sends the change, clears the form and says other devices are signed out', async () => {
    vi.mocked(api).mockResolvedValue(null)
    show(<PasswordCard />)
    await fill('matkhau-123', 'matkhau-moi-1', 'matkhau-moi-1')
    await waitFor(() =>
      expect(api).toHaveBeenCalledWith('POST', '/auth/password', { current: 'matkhau-123', next: 'matkhau-moi-1' })
    )
    expect(await screen.findByText(/Đã đổi mật khẩu/)).toHaveAttribute('role', 'status')
    expect(screen.getByLabelText('Mật khẩu hiện tại')).toHaveValue('')
  })

  it('a refusal is shown and the typed text stays', async () => {
    vi.mocked(api).mockRejectedValue(new Error('Mật khẩu hiện tại không đúng.'))
    show(<PasswordCard />)
    await fill('sai-mat-khau', 'matkhau-moi-1', 'matkhau-moi-1')
    expect(await screen.findByRole('alert')).toHaveTextContent('Mật khẩu hiện tại không đúng.')
    expect(screen.getByLabelText('Mật khẩu hiện tại')).toHaveValue('sai-mat-khau')
  })
})

describe('PhoneCard', () => {
  it('shows every address with its QR, and the warnings', async () => {
    vi.mocked(api).mockResolvedValue({ open: true, addresses: ['192.168.1.5', '10.0.0.7'] })
    show(<PhoneCard />)
    expect(await screen.findByText('http://192.168.1.5:5287')).toBeInTheDocument()
    expect(screen.getByText('http://10.0.0.7:5287')).toBeInTheDocument()
    expect(screen.getByRole('img', { name: 'QR mở http://192.168.1.5:5287' })).toBeInTheDocument()
    expect(screen.getByText(/Người khác trên cùng wifi có thể đọc được mật khẩu và CCCD/)).toBeInTheDocument()
    expect(api).toHaveBeenCalledWith('GET', '/settings/phone')
  })

  it('says how to turn it on, with no address, while the app listens only here', async () => {
    vi.mocked(api).mockResolvedValue({ open: false, addresses: ['192.168.1.5'] })
    show(<PhoneCard />)
    expect(await screen.findByText(/Chưa mở cho điện thoại/)).toHaveTextContent('mo-cho-dien-thoai.ps1')
    expect(screen.queryByRole('img')).toBeNull()
    expect(screen.queryByText('http://192.168.1.5:5287')).toBeNull()
  })

  it('says so when the computer is on no network', async () => {
    vi.mocked(api).mockResolvedValue({ open: true, addresses: [] })
    show(<PhoneCard />)
    expect(await screen.findByText(/Chưa thấy địa chỉ mạng/)).toBeInTheDocument()
    expect(screen.queryByRole('img')).toBeNull()
  })
})

// Both pages use Page, which reads the address from the router.
const showPage = (component: () => React.ReactNode) =>
  show(
    <RouterProvider
      router={createRouter({
        routeTree: createRootRoute({ component }),
        history: createMemoryHistory({ initialEntries: ['/'] })
      })}
    />
  )

describe('EmailCard', () => {
  it('going back to the address puts the focus in it', async () => {
    vi.mocked(api).mockResolvedValue(null)
    show(<EmailCard />)
    const user = userEvent.setup()
    await user.type(screen.getByLabelText('Email mới'), 'chu@example.com')
    await user.type(screen.getByLabelText('Mật khẩu đang dùng'), 'matkhau-123')
    await user.click(screen.getByRole('button', { name: 'Gửi mã' }))
    await user.click(await screen.findByRole('button', { name: 'Nhập lại địa chỉ' }))
    expect(screen.getByLabelText('Email mới')).toHaveFocus()
  })

  it('adds an address: password, then the code, then shows it', async () => {
    // the server may have saved another address than the one typed last (an earlier code)
    const status = { userId: 1, isAdmin: true, canMail: true, email: 'chu.nha@example.com' }
    vi.mocked(api).mockImplementation((async (_: string, path: string) =>
      path === '/auth/status' ? status : null) as never)
    show(<EmailCard />)
    const user = userEvent.setup()
    expect(screen.getByText('Chưa có email.')).toBeInTheDocument()
    await user.type(screen.getByLabelText('Email mới'), 'Chu@Example.com')
    await user.type(screen.getByLabelText('Mật khẩu đang dùng'), 'matkhau-123')
    expect(screen.getByLabelText('Mật khẩu đang dùng')).toHaveAttribute('autocomplete', 'current-password')
    await user.click(screen.getByRole('button', { name: 'Gửi mã' }))
    expect(api).toHaveBeenLastCalledWith('POST', '/auth/email', { email: 'Chu@Example.com', password: 'matkhau-123' })
    const code = await screen.findByLabelText('Mã 6 số')
    expect(code).toHaveFocus()
    await user.type(code, '123456')
    await user.click(screen.getByRole('button', { name: 'Xác nhận email' }))
    expect(api).toHaveBeenCalledWith('POST', '/auth/email/confirm', { code: '123456' })
    expect(await screen.findByText(/Đang dùng:/)).toHaveTextContent('chu.nha@example.com')
    expect(screen.getByRole('status')).toHaveTextContent('Đã lưu email.')
  })

  it.each([
    ['Mật khẩu không đúng.', 'Mật khẩu đang dùng'],
    ['Email không đúng.', 'Email mới']
  ])('shows the refusal at its field: %s', async (message, label) => {
    vi.mocked(api).mockRejectedValue(new ApiError(message, 400))
    show(<EmailCard />)
    const user = userEvent.setup()
    await user.type(screen.getByLabelText('Email mới'), 'chu@example.com')
    await user.type(screen.getByLabelText('Mật khẩu đang dùng'), 'matkhau-123')
    await user.click(screen.getByRole('button', { name: 'Gửi mã' }))
    await waitFor(() => expect(screen.getByLabelText(label)).toHaveAccessibleDescription(message))
  })
})

describe('AccountPage', () => {
  it('a non-admin gets no phone card and the server is not asked', async () => {
    signedIn({ isAdmin: false, email: 'vidu@example.com' })
    vi.mocked(api).mockResolvedValue(null)
    showPage(AccountPage)
    expect(await screen.findByText(/Đang dùng:/)).toHaveTextContent('vidu@example.com')
    expect(screen.queryByText('Mở trên điện thoại')).toBeNull()
    expect(api).not.toHaveBeenCalled()
  })

  it('without mail there is no email card', async () => {
    signedIn({ canMail: false })
    vi.mocked(api).mockResolvedValue({ open: true, addresses: [] })
    showPage(AccountPage)
    expect(await screen.findByText('Mở trên điện thoại')).toBeInTheDocument()
    expect(screen.queryByLabelText('Email mới')).toBeNull()
  })

  it('has the password and phone cards under the title "Tài khoản"', async () => {
    vi.mocked(api).mockResolvedValue({ open: true, addresses: [] })
    showPage(AccountPage)
    expect(await screen.findByRole('heading', { level: 1, name: 'Tài khoản' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Đổi mật khẩu' })).toBeInTheDocument()
    expect(screen.getByText('Mở trên điện thoại')).toBeInTheDocument()
  })

  it('Cài đặt no longer has them', async () => {
    useBranch.setState({ branchId: 1 })
    vi.mocked(api).mockImplementation(async (_m, path) =>
      path === '/branches'
        ? [{ id: 1, name: 'Nhà chính', address: null, position: 0, rooms: 1 }]
        : path.startsWith('/fees')
          ? []
          : { electricPrice: 1, waterPrice: 1 }
    )
    showPage(Settings)
    expect(await screen.findByText('Giá điện và nước')).toBeInTheDocument()
    expect(screen.queryByText('Đổi mật khẩu')).toBeNull()
    expect(screen.queryByText('Mở trên điện thoại')).toBeNull()
  })
})
