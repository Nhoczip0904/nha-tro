import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { api, ApiError } from '@/lib/api'
import { AuthScreen } from './AuthScreen'
import { ConfirmEmail } from './SignUp'
import { useSession } from './session'

vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: vi.fn() }))

const boot = vi.fn(async () => {})
beforeEach(() => {
  vi.mocked(api)
    .mockReset()
    .mockResolvedValue(null as never)
  boot.mockClear()
  useSession.setState({ boot })
  localStorage.clear()
  sessionStorage.clear()
  history.replaceState(null, '', '/')
})
afterEach(() => vi.useRealTimers())

const signIn = () => render(<AuthScreen mode='login' canMail />)
const button = (name: string) => screen.getByRole('button', { name })
const heading = () => screen.getByRole('heading', { level: 1 })
const field = (label: string) => screen.getByLabelText(label)
const type = (label: string, text: string) => userEvent.type(field(label), text)
const press = (name: string) => userEvent.click(button(name))
const refuse = (message: string, status = 400, code?: string) =>
  vi.mocked(api).mockRejectedValueOnce(Object.assign(new ApiError(message, status), { code }))

async function fillSignUp() {
  await press('Đăng ký')
  await type('Họ tên', 'Trần Thị Ví Dụ')
  await type('Email', 'vidu@example.com')
  await type('Số điện thoại', '0900 000 001')
  await type('Mật khẩu', 'mat-khau-dai-1')
}
async function toConfirm() {
  await fillSignUp()
  await press('Đăng ký')
  await screen.findByRole('heading', { level: 1, name: 'Xác nhận email' })
}
async function toNewPassword() {
  await press('Quên mật khẩu?')
  await type('Email', 'vidu@example.com')
  await press('Gửi mã')
  await screen.findByRole('heading', { level: 1, name: 'Đặt mật khẩu mới' })
}

it('the signed-out screens have the whole, un-faded picture, once', () => {
  signIn()
  const art = document.querySelectorAll('.scene')
  expect(art).toHaveLength(1)
  expect(art[0]).toHaveAttribute('aria-hidden', 'true')
  expect(art[0]).not.toHaveClass('scene-page')
  expect(art[0]!.className).not.toMatch(/opacity/)
})

it('sign-in: title, focus, password manager attributes, no Google', () => {
  signIn()
  expect(heading()).toHaveTextContent('Đăng nhập')
  expect(document.title).toBe('Đăng nhập · Nhà trọ')
  expect(field('Tên đăng nhập hoặc email')).toHaveFocus()
  expect(field('Tên đăng nhập hoặc email')).toHaveAttribute('autocomplete', 'username')
  expect(field('Mật khẩu')).toHaveAttribute('autocomplete', 'current-password')
  expect(screen.queryByText(/Google/)).toBeNull()
})

it('without mail there is no "Đăng ký" and no "Quên mật khẩu?"', () => {
  render(<AuthScreen mode='login' canMail={false} />)
  expect(screen.queryByRole('button', { name: 'Đăng ký' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Quên mật khẩu?' })).toBeNull()
  expect(button('Đăng nhập')).toBeInTheDocument()
})

it('the title goes back to the app name when the screen is left (BUG-07)', () => {
  const view = signIn()
  view.unmount()
  expect(document.title).toBe('Nhà trọ')
})

it.each([
  ['Mật khẩu không được giống tên đăng nhập.', 'Mật khẩu'],
  ['Tên đăng nhập phải từ 3 đến 50 ký tự.', 'Tên đăng nhập']
])('setup shows the refusal at its field: %s', async (message, label) => {
  refuse(message)
  render(<AuthScreen mode='setup' />)
  expect(screen.getByText(/mật khẩu phổ biến/)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Đăng ký' })).toBeNull()
  await type('Tên đăng nhập', 'chutro99')
  await type('Mật khẩu', 'chutro99')
  await press('Tạo tài khoản')
  await waitFor(() => expect(field(label)).toHaveAccessibleDescription(expect.stringContaining(message)))
  expect(field(label)).toHaveAttribute('aria-invalid', 'true')
})

it.each([
  ['Tên đăng nhập hoặc mật khẩu không đúng.', 401, undefined],
  ['Tài khoản đã bị khóa.', 403, 'locked']
])('sign-in shows "%s" and stays', async (message, status, code) => {
  refuse(message, status, code)
  signIn()
  await type('Tên đăng nhập hoặc email', 'chu')
  await type('Mật khẩu', 'sai-mat-khau')
  await press('Đăng nhập')
  expect(await screen.findByText(message)).toHaveAttribute('role', 'alert')
  expect(heading()).toHaveTextContent('Đăng nhập')
  expect(boot).not.toHaveBeenCalled()
})

const LINK = 'Vừa đăng ký mà chưa xác nhận email? Nhập mã'
async function failSignIn(user: string, password = 'mat-khau-dai-1') {
  refuse('Tên đăng nhập hoặc mật khẩu không đúng.', 401)
  await type('Tên đăng nhập hoặc email', user)
  await type('Mật khẩu', password)
  await press('Đăng nhập')
  await screen.findByText('Tên đăng nhập hoặc mật khẩu không đúng.')
}

it('after a failed sign-in, the way to the confirm screen: address and password carried over', async () => {
  signIn()
  expect(screen.queryByRole('button', { name: LINK })).toBeNull()
  await failSignIn('vidu@example.com', ' mat khau co cach ')
  await press(LINK)
  await screen.findByRole('heading', { level: 1, name: 'Xác nhận email' })
  expect(screen.queryByText('Tên đăng nhập hoặc mật khẩu không đúng.')).toBeNull()
  expect(screen.queryByLabelText('Email')).toBeNull()
  expect(screen.queryByLabelText('Mật khẩu')).toBeNull()
  expect(field('Mã 6 số')).toHaveFocus()
  await press('Gửi lại mã')
  expect(api).toHaveBeenLastCalledWith('POST', '/auth/resend', { email: 'vidu@example.com' }, { anonymous: true })
  expect(button('Gửi lại mã')).toBeDisabled()
  await type('Mã 6 số', '123456')
  await press('Xác nhận')
  expect(api).toHaveBeenLastCalledWith(
    'POST',
    '/auth/confirm',
    { email: 'vidu@example.com', code: '123456', password: ' mat khau co cach ' },
    { anonymous: true }
  )
  await screen.findByRole('heading', { level: 1, name: 'Đang chờ duyệt' })
})

it('what was typed is not an address: it can be corrected there', async () => {
  signIn()
  await failSignIn('vidu')
  await press(LINK)
  const email = field('Email')
  expect(email).toHaveValue('vidu')
  expect(email).toHaveFocus()
  expect(email).toHaveAttribute('autocomplete', 'username')
  expect(button('Gửi lại mã')).toBeDisabled() // nowhere to send it yet
  await userEvent.type(email, '@example.com')
  expect(button('Gửi lại mã')).toBeEnabled()
  await type('Mã 6 số', '123456')
  await press('Xác nhận')
  expect(api).toHaveBeenLastCalledWith(
    'POST',
    '/auth/confirm',
    { email: 'vidu@example.com', code: '123456', password: 'mat-khau-dai-1' },
    { anonymous: true }
  )
})

it('a refused confirm shows the password, which may be what was mistyped at sign-in', async () => {
  signIn()
  await failSignIn('vidu@example.com', 'go-nham-mat-khau')
  await press(LINK)
  refuse('Mã không đúng hoặc đã hết hạn.')
  await type('Mã 6 số', '123456')
  await press('Xác nhận')
  const password = await screen.findByLabelText('Mật khẩu')
  expect(password).toHaveAttribute('autocomplete', 'current-password')
  await userEvent.clear(password)
  await userEvent.type(password, 'mat-khau-dai-1')
  await press('Xác nhận')
  expect(api).toHaveBeenLastCalledWith(
    'POST',
    '/auth/confirm',
    { email: 'vidu@example.com', code: '123456', password: 'mat-khau-dai-1' },
    { anonymous: true }
  )
})

it('with no password in memory the confirm screen asks for it', () => {
  render(<ConfirmEmail email='' password='' sent={false} go={() => {}} />)
  expect(field('Email')).toHaveFocus()
  expect(field('Mật khẩu')).toHaveValue('')
  expect(button('Gửi lại mã')).toBeDisabled()
})

it.each([
  ['without mail', false, 401],
  ['for a locked account', true, 403]
])('no confirm link %s', async (_when, canMail, status) => {
  refuse('Không được.', status)
  render(<AuthScreen mode='login' canMail={canMail} />)
  await type('Tên đăng nhập hoặc email', 'vidu@example.com')
  await type('Mật khẩu', 'mat-khau-dai-1')
  await press('Đăng nhập')
  await screen.findByText('Không được.')
  expect(screen.queryByRole('button', { name: LINK })).toBeNull()
})

it('code "pending" opens the waiting screen, which leads back to sign-in', async () => {
  refuse('Tài khoản đang chờ duyệt.', 403, 'pending')
  signIn()
  await type('Tên đăng nhập hoặc email', 'vidu@example.com')
  await type('Mật khẩu', 'mat-khau-dai-1')
  await press('Đăng nhập')
  await screen.findByRole('heading', { level: 1, name: 'Đang chờ duyệt' })
  expect(heading()).toHaveFocus()
  expect(document.title).toBe('Đang chờ duyệt · Nhà trọ')
  await press('Về trang đăng nhập')
  await screen.findByRole('heading', { level: 1, name: 'Đăng nhập' })
})

it('sign-up: fields, autocomplete, sends what the contract says, then confirm and waiting', async () => {
  signIn()
  await press('Đăng ký')
  expect(document.title).toBe('Đăng ký · Nhà trọ')
  expect(field('Họ tên')).toHaveFocus()
  expect(field('Họ tên')).toHaveAttribute('autocomplete', 'name')
  expect(field('Email')).toHaveAttribute('autocomplete', 'username')
  expect(field('Số điện thoại')).toHaveAttribute('autocomplete', 'tel')
  expect(field('Mật khẩu')).toHaveAttribute('autocomplete', 'new-password')
  await type('Họ tên', 'Trần Thị Ví Dụ')
  await type('Email', 'vidu@example.com')
  await type('Số điện thoại', '0900 000 001')
  await type('Mật khẩu', 'mat-khau-dai-1')
  await press('Đăng ký')
  expect(api).toHaveBeenCalledWith(
    'POST',
    '/auth/register',
    { fullName: 'Trần Thị Ví Dụ', email: 'vidu@example.com', phone: '0900 000 001', password: 'mat-khau-dai-1' },
    { anonymous: true }
  )
  await screen.findByRole('heading', { level: 1, name: 'Xác nhận email' })
  expect(document.title).toBe('Xác nhận email · Nhà trọ')
  expect(field('Mã 6 số')).toHaveFocus()
  await type('Mã 6 số', '123456')
  await press('Xác nhận')
  expect(api).toHaveBeenLastCalledWith(
    'POST',
    '/auth/confirm',
    { email: 'vidu@example.com', code: '123456', password: 'mat-khau-dai-1' },
    { anonymous: true }
  )
  await screen.findByRole('heading', { level: 1, name: 'Đang chờ duyệt' })
  // nothing personal is left in the address or in storage
  expect(location.href).not.toMatch(/vidu|123456|mat-khau/)
  expect(JSON.stringify([{ ...localStorage }, { ...sessionStorage }, history.state])).not.toMatch(
    /vidu|123456|mat-khau/
  )
})

it.each([
  ['Họ tên không được để trống.', 'Họ tên'],
  ['Email không đúng.', 'Email'],
  ['Số điện thoại không đúng. Ví dụ: 0912345678.', 'Số điện thoại'],
  ['Mật khẩu này quá dễ đoán.', 'Mật khẩu']
])('sign-up shows the refusal at its field: %s', async (message, label) => {
  refuse(message)
  signIn()
  await fillSignUp()
  await press('Đăng ký')
  await waitFor(() => expect(field(label)).toHaveAccessibleDescription(expect.stringContaining(message)))
  expect(field(label)).toHaveAttribute('aria-invalid', 'true')
  expect(screen.getAllByText(message)).toHaveLength(1)
})

it('the code field: numeric, one-time-code, a paste with spaces works', async () => {
  signIn()
  await toConfirm()
  const code = field('Mã 6 số')
  expect(code).toHaveAttribute('inputmode', 'numeric')
  expect(code).toHaveAttribute('autocomplete', 'one-time-code')
  expect(code).not.toHaveAttribute('maxlength') // it would cut a pasted "123 456" short
  await userEvent.click(code)
  await userEvent.paste(' 123 456 ')
  expect(code).toHaveValue('123456')
})

it('a wrong code is shown at the code field', async () => {
  signIn()
  await toConfirm()
  refuse('Mã không đúng hoặc đã hết hạn.')
  await type('Mã 6 số', '000000')
  await press('Xác nhận')
  await waitFor(() => expect(field('Mã 6 số')).toHaveAccessibleDescription('Mã không đúng hoặc đã hết hạn.'))
})

it('resend waits 75 seconds (60 on the server and a slow mail) with a visible countdown that is not part of the button name', async () => {
  signIn()
  await fillSignUp()
  vi.useFakeTimers()
  await act(async () => {
    fireEvent.click(button('Đăng ký'))
  })
  const resend = button('Gửi lại mã')
  expect(resend).toBeDisabled()
  expect(resend).toHaveTextContent('75 giây')
  await act(() => vi.advanceTimersByTimeAsync(15_000))
  expect(resend).toHaveTextContent('60 giây')
  expect(screen.getByText(/60 giây/)).toHaveAttribute('aria-hidden', 'true')
  expect(screen.getByText(/60 giây/).closest('[aria-live],[role=status],[role=alert]')).toBeNull()
  await act(() => vi.advanceTimersByTimeAsync(60_000))
  expect(resend).toBeEnabled()
  expect(resend).not.toHaveTextContent('giây')
})

it('forgot and new password: sends the code, resets, returns to sign-in with a note', async () => {
  signIn()
  await toNewPassword()
  expect(api).toHaveBeenLastCalledWith('POST', '/auth/forgot', { email: 'vidu@example.com' }, { anonymous: true })
  expect(screen.getByText(/Nếu email này có tài khoản/)).toBeInTheDocument()
  expect(button('Gửi lại mã')).toBeDisabled()
  // one stable username field for the password manager
  const user = document.querySelectorAll('input[autocomplete=username]')
  expect(user).toHaveLength(1)
  expect(user[0]).toHaveValue('vidu@example.com')
  expect(field('Mật khẩu mới')).toHaveAttribute('autocomplete', 'new-password')
  refuse('Mật khẩu này quá dễ đoán.')
  await type('Mã 6 số', '123456')
  await type('Mật khẩu mới', '12345678')
  await press('Lưu mật khẩu mới')
  await waitFor(() =>
    expect(field('Mật khẩu mới')).toHaveAccessibleDescription('Mật khẩu này quá dễ đoán. Ít nhất 8 ký tự.')
  )
  await press('Lưu mật khẩu mới')
  expect(api).toHaveBeenLastCalledWith(
    'POST',
    '/auth/reset',
    { email: 'vidu@example.com', code: '123456', password: '12345678' },
    { anonymous: true }
  )
  await screen.findByRole('heading', { level: 1, name: 'Đăng nhập' })
  // read with the field that takes the focus: a status drawn already filled is often not announced
  expect(field('Tên đăng nhập hoặc email')).toHaveFocus()
  expect(field('Tên đăng nhập hoặc email')).toHaveAccessibleDescription(/Đã đổi mật khẩu/)
})

it.each([
  ['Đăng ký', 'Đăng ký'],
  ['Quên mật khẩu?', 'Quên mật khẩu']
])('browser Back goes from "%s" to sign-in, with no error carried over', async (open, title) => {
  refuse('Sai rồi.', 401)
  signIn()
  await type('Tên đăng nhập hoặc email', 'chu')
  await type('Mật khẩu', 'sai-mat-khau')
  await press('Đăng nhập')
  await screen.findByText('Sai rồi.')
  await press(open)
  expect(heading()).toHaveTextContent(title)
  expect(screen.queryByText('Sai rồi.')).toBeNull()
  act(() => history.back())
  await screen.findByRole('heading', { level: 1, name: 'Đăng nhập' })
  expect(screen.queryByText('Sai rồi.')).toBeNull()
})

it('after Back, Forward does not bring back the confirm screen and the password it held', async () => {
  signIn()
  await toConfirm()
  act(() => history.back())
  await screen.findByRole('heading', { level: 1, name: 'Đăng nhập' })
  const popped = new Promise((resolve) => window.addEventListener('popstate', resolve, { once: true }))
  await act(async () => {
    history.forward()
    await popped
  })
  expect(history.state).toMatchObject({ auth: 'mail' })
  expect(heading()).toHaveTextContent('Đăng nhập')
})

it('a restored "mail" entry without the password (reload) is the sign-in screen', () => {
  history.replaceState({ auth: 'mail' }, '')
  signIn()
  expect(heading()).toHaveTextContent('Đăng nhập')
})

it.each([
  ['Quá nhiều lần thử. Hãy đợi một lát.', 429],
  ['Email chưa được cài đặt trên máy chủ.', 503],
  ['Nội dung quá lớn.', 413]
])('"%s" is not about one field', async (message, status) => {
  refuse(message, status)
  signIn()
  await fillSignUp()
  await press('Đăng ký')
  expect(await screen.findByText(message)).toHaveAttribute('role', 'alert')
  expect(field('Email')).toHaveAttribute('aria-invalid', 'false')
})

it('a hint is read with its field', async () => {
  signIn()
  await press('Đăng ký')
  expect(field('Mật khẩu')).toHaveAccessibleDescription('Ít nhất 8 ký tự.')
})

const held = () => {
  let resolve!: (v?: unknown) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<unknown>((_resolve, _reject) => {
    resolve = _resolve
    reject = _reject
  })
  vi.mocked(api).mockReturnValueOnce(promise as never)
  return {
    answer: () => act(async () => resolve(null)),
    refuse: (e: unknown) => act(async () => reject(e))
  }
}
const goBack = async () => {
  act(() => history.back())
  await screen.findByRole('heading', { level: 1, name: 'Đăng nhập' })
}

const sendSignUp = async () => {
  await fillSignUp()
  await press('Đăng ký')
}
const sendForgot = async () => {
  await press('Quên mật khẩu?')
  await type('Email', 'vidu@example.com')
  await press('Gửi mã')
}
it.each([
  ['sign-up', sendSignUp],
  ['forgot', sendForgot]
])('a late reply of %s does not move who went back', async (_name, start) => {
  signIn()
  let reply!: ReturnType<typeof held>
  // the reply is held from the last press on
  vi.mocked(api).mockImplementationOnce(() => {
    reply = held()
    return api('POST', '/held') as never
  })
  await start()
  await goBack()
  await reply.answer()
  expect(heading()).toHaveTextContent('Đăng nhập')
})

it('a late reply of confirm does not move who went back', async () => {
  signIn()
  await toConfirm()
  const reply = held()
  await type('Mã 6 số', '123456')
  await press('Xác nhận')
  await goBack()
  await reply.answer()
  expect(heading()).toHaveTextContent('Đăng nhập')
})

it('a late "pending" does not take away the sign-up screen', async () => {
  signIn()
  const reply = held()
  await type('Tên đăng nhập hoặc email', 'vidu@example.com')
  await type('Mật khẩu', 'mat-khau-dai-1')
  await press('Đăng nhập')
  await press('Đăng ký')
  await reply.refuse(Object.assign(new ApiError('Tài khoản đang chờ duyệt.', 403), { code: 'pending' }))
  expect(heading()).toHaveTextContent('Đăng ký')
})

it('a sign-in that succeeds after the screen was left still signs in and tells the other tabs', async () => {
  signIn()
  const reply = held()
  await type('Tên đăng nhập hoặc email', 'chu')
  await type('Mật khẩu', 'mat-khau-dai-1')
  await press('Đăng nhập')
  await press('Đăng ký')
  expect(localStorage.getItem('session-changed')).toBeNull()
  await reply.answer()
  expect(boot).toHaveBeenCalled()
  expect(localStorage.getItem('session-changed')).toMatch(/^\d+$/) // a time, nothing about the account
})
