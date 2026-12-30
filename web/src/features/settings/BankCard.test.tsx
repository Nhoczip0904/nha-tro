import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Dialogs } from '@/components/Dialogs'
import { api } from '@/lib/api'
import * as vietqr from '@/lib/vietqr'
import { BankCard } from './BankCard'

vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: vi.fn() }))
vi.mock('@/lib/vietqr', async (orig) => {
  const m = await orig<typeof import('@/lib/vietqr')>()
  return { ...m, vietqrPayload: vi.fn(m.vietqrPayload) }
})

const NONE = { bankBin: null, accountNo: null, accountName: null }
const SET = { bankBin: '970436', accountNo: '0123456789', accountName: 'NGUYEN VAN A' }

function renderCard(client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  render(
    <QueryClientProvider client={client}>
      <BankCard branchId={1} />
      <Dialogs />
    </QueryClientProvider>
  )
  return client
}

beforeEach(() => {
  vi.mocked(api).mockReset()
  vi.mocked(vietqr.vietqrPayload).mockClear()
})
afterEach(cleanup)

describe('BankCard', () => {
  it('nudges to add an account and shows no QR preview while empty', async () => {
    vi.mocked(api).mockResolvedValue(NONE)
    renderCard()
    expect(await screen.findByText('Thêm tài khoản để in mã QR.')).toBeInTheDocument()
    expect(screen.queryByRole('img', { name: /QR xem thử/ })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Xóa tài khoản' })).toBeNull()
  })

  it('saves bank, account and name, then shows the 1.000 đ preview', async () => {
    const user = userEvent.setup()
    vi.mocked(api).mockImplementation(async (m, _p, body) => (m === 'PUT' ? (body as typeof SET) : NONE))
    renderCard()
    await user.selectOptions(await screen.findByLabelText(/^Ngân hàng/), '970436')
    await user.type(screen.getByLabelText(/^Số tài khoản/), '0123456789')
    await user.type(screen.getByLabelText(/^Tên chủ tài khoản/), 'NGUYEN VAN A')
    await user.click(screen.getByRole('button', { name: 'Lưu tài khoản' }))
    expect(vi.mocked(api)).toHaveBeenCalledWith('PUT', '/settings/bank?branchId=1', SET)
    await screen.findByText(/Đã lưu\. Phiếu in/)
    await waitFor(() => expect(screen.getByRole('img', { name: /QR xem thử/ })).toBeInTheDocument())
    expect(screen.getByText(/Xem thử: 1\.000 đ/)).toBeInTheDocument()
  })

  it('the preview QR is built from the saved account and 1.000 đ', async () => {
    vi.mocked(api).mockResolvedValue(SET)
    renderCard()
    await screen.findByRole('img', { name: /QR xem thử/ })
    expect(vietqr.vietqrPayload).toHaveBeenCalledWith(
      expect.objectContaining({ bin: '970436', account: '0123456789', amount: 1000 })
    )
  })

  it('a failed load shows the error with a retry and no form to save over the account', async () => {
    const user = userEvent.setup()
    vi.mocked(api).mockRejectedValueOnce(new Error('Mất mạng.')).mockResolvedValue(SET)
    renderCard()
    expect(await screen.findByText(/Không tải được tài khoản nhận tiền\. Mất mạng\./)).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Lưu tài khoản' })).toBeNull()
    await user.click(screen.getByRole('button', { name: 'Thử lại' }))
    expect(await screen.findByRole('button', { name: 'Lưu tài khoản' })).toBeInTheDocument()
  })

  it('shows the server error and keeps what was typed', async () => {
    const user = userEvent.setup()
    vi.mocked(api).mockImplementation(async (m) => {
      if (m === 'PUT') throw new Error('Số tài khoản không hợp lệ.')
      return NONE
    })
    renderCard()
    await user.selectOptions(await screen.findByLabelText(/^Ngân hàng/), '970436')
    await user.type(screen.getByLabelText(/^Số tài khoản/), '123456')
    await user.click(screen.getByRole('button', { name: 'Lưu tài khoản' }))
    expect(await screen.findByText('Số tài khoản không hợp lệ.')).toBeInTheDocument()
    expect(screen.getByLabelText(/^Số tài khoản/)).toHaveValue('123456')
  })

  it('clears the account after confirming', async () => {
    const user = userEvent.setup()
    vi.mocked(api).mockImplementation(async (m) => (m === 'PUT' ? NONE : SET))
    renderCard()
    await user.click(await screen.findByRole('button', { name: 'Xóa tài khoản' }))
    await user.click(await screen.findByRole('button', { name: 'Xóa' }))
    expect(vi.mocked(api)).toHaveBeenCalledWith('PUT', '/settings/bank?branchId=1', NONE)
    expect(await screen.findByText('Thêm tài khoản để in mã QR.')).toBeInTheDocument()
  })
})
