import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { toast as sonner } from 'sonner'
import { api, ApiError } from '@/lib/api'
import { today } from '@/lib/calc'
import { Toast } from '@/components/Toast'
import { CollectForm, unanswered } from './CollectForm'
import type { Debt } from './types'

vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: vi.fn() }))
const mockApi = vi.mocked(api)

const debt: Debt = {
  roomId: 3,
  roomName: '203',
  branchId: 1,
  tenantName: 'Minh',
  phone: null,
  total: 4_840_000,
  months: [
    { invoiceId: 1, month: '2026-11', owed: 2_420_000 },
    { invoiceId: 2, month: '2026-12', owed: 2_420_000 }
  ]
}
const posts = () =>
  mockApi.mock.calls.filter(([m]) => m === 'POST').map((c) => c[2] as { batchId: string; amount: number })
let answers: (Error | null)[] // one per POST; null = accepted

beforeEach(() => {
  answers = []
  unanswered.clear()
  mockApi.mockReset()
  mockApi.mockImplementation((async (method: string) => {
    const e = method === 'POST' ? answers.shift() : null
    if (e) throw e
    return null
  }) as typeof api)
})
afterEach(() =>
  act(() => {
    sonner.dismiss()
  })
)

const setup = (d = debt) => {
  const onDone = vi.fn()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <CollectForm debt={d} onDone={onDone} onCancel={() => {}} />
      <Toast />
    </QueryClientProvider>
  )
  return { onDone, user: userEvent.setup(), amount: screen.getByLabelText('Khách đưa (đ)') }
}
const press = (user: ReturnType<typeof userEvent.setup>, name: string | RegExp) =>
  user.click(screen.getByRole('button', { name }))

describe('CollectForm', () => {
  it('says which month the money goes to, and sends it with the date, the way and a batch id', async () => {
    const { user, amount, onDone } = setup()
    await user.type(amount, '3000000')
    expect(screen.getByRole('status')).toHaveTextContent(
      'Trừ tháng 11: 2.420.000 đ (hết nợ). Trừ tháng 12: 580.000 đ, còn 1.840.000 đ.'
    )
    await user.click(screen.getByRole('radio', { name: 'Chuyển khoản' }))
    await press(user, 'Thu 3.000.000 đ')
    await waitFor(() => expect(onDone).toHaveBeenCalled())
    expect(mockApi).toHaveBeenCalledWith('POST', '/rooms/3/payments', {
      tenantName: 'Minh',
      amount: 3_000_000,
      paidOn: today(),
      method: 'bank',
      noPerson: true, // the debt records nobody
      batchId: expect.stringMatching(/^[0-9a-f-]{36}$/)
    })
  })

  it('shows the amount grouped while it is typed, so a missing zero is seen', async () => {
    const { user, amount } = setup()
    await user.type(amount, '3000000')
    expect(amount.closest('label')!.nextElementSibling).toHaveTextContent('3.000.000 đ')
  })

  it('sends the tenant id when the debt carries one', async () => {
    const { user, onDone } = setup({ ...debt, tenantId: 9 })
    await press(user, /^Thu đủ/)
    await waitFor(() => expect(onDone).toHaveBeenCalled())
    expect(posts()[0]).toMatchObject({ tenantId: 9, amount: 4_840_000 })
    expect(posts()[0]).not.toHaveProperty('noPerson')
  })

  it('more than the debt: says so and cannot be saved', async () => {
    const { user, amount } = setup()
    await user.type(amount, '5000000{Enter}')
    expect(screen.getByRole('status')).toHaveTextContent('Nhiều hơn số còn nợ (4.840.000 đ).')
    expect(screen.getByRole('button', { name: 'Thu' })).toBeDisabled()
    expect(posts()).toHaveLength(0)
  })

  it('Hoàn tác removes only the batch just made', async () => {
    const { user } = setup()
    await press(user, /^Thu đủ/)
    await user.click(await screen.findByRole('button', { name: 'Hoàn tác' }))
    await waitFor(() => expect(mockApi).toHaveBeenCalledWith('DELETE', `/payments/${posts()[0].batchId}`))
    expect(mockApi.mock.calls.some(([, p]) => p.includes('unpay'))).toBe(false)
  })

  it('a lost answer keeps the batch id, even after a change', async () => {
    answers = [new Error('Không kết nối được máy chủ.'), new Error('Không kết nối được máy chủ.')]
    const { user, amount } = setup()
    await user.type(amount, '1000000')
    await press(user, /^Thu 1/)
    expect(await screen.findByRole('alert')).toHaveTextContent('Không kết nối được máy chủ.')
    await press(user, /^Thu 1/)
    await user.clear(amount)
    await user.type(amount, '2000000')
    await press(user, /^Thu 2/)
    await waitFor(() => expect(posts()).toHaveLength(3))
    expect(new Set(posts().map((p) => p.batchId)).size).toBe(1)
  })

  it('a refusal shows the server text; a changed amount then gets a new batch id', async () => {
    const refused = new ApiError('Số tiền nhiều hơn số còn nợ (1.000 đ).', 400)
    answers = [refused, refused]
    const { user, amount } = setup()
    await user.type(amount, '1000000')
    await press(user, /^Thu 1/)
    expect(await screen.findByRole('alert')).toHaveTextContent(refused.message)
    await press(user, /^Thu 1/)
    await user.clear(amount)
    await user.type(amount, '2000000')
    await press(user, /^Thu 2/)
    await waitFor(() => expect(posts()).toHaveLength(3))
    const [a, b, c] = posts().map((p) => p.batchId)
    expect(b).toBe(a)
    expect(c).not.toBe(a)
  })

  it('the buttons are off while saving', async () => {
    mockApi.mockImplementation((() => new Promise(() => {})) as typeof api)
    const { user } = setup()
    await press(user, /^Thu đủ/)
    expect(screen.getByRole('button', { name: /^Thu đủ/ })).toBeDisabled()
    await press(user, /^Thu đủ/)
    expect(posts()).toHaveLength(1)
  })

  it('"Thu đủ" says how much and which months before it is pressed', () => {
    setup()
    expect(screen.getByRole('button', { name: 'Thu đủ 4.840.000 đ' })).toBeInTheDocument()
    expect(screen.getByText('Thu đủ gồm tháng 11: 2.420.000 đ, tháng 12: 2.420.000 đ.')).toBeInTheDocument()
  })

  it('closed after a lost answer: reopening reads the debt first and sends the same collection again', async () => {
    answers = [new Error('Không kết nối được máy chủ.')]
    const first = setup()
    await first.user.type(first.amount, '1000000')
    await first.user.click(screen.getByRole('radio', { name: 'Chuyển khoản' }))
    await press(first.user, /^Thu 1/)
    await screen.findByRole('alert')
    cleanup()
    mockApi.mockClear()
    const { user, amount } = setup()
    expect(screen.getByText(/Lần thu 1\.000\.000 đ .* chưa có trả lời, có thể đã được ghi/)).toBeInTheDocument()
    expect(amount).toHaveValue('1.000.000')
    expect(screen.getByRole('radio', { name: 'Chuyển khoản' })).toBeChecked()
    await waitFor(() => expect(screen.getByRole('button', { name: /^Thu 1/ })).toBeEnabled())
    expect(mockApi.mock.calls[0].slice(0, 2)).toEqual(['GET', '/debts'])
    await press(user, /^Thu 1/)
    await waitFor(() => expect(posts()).toHaveLength(1))
    const sent = posts()[0].batchId
    cleanup()
    setup()
    expect(screen.queryByText(/chưa có trả lời/)).toBeNull() // answered: nothing left over
    expect(sent).toMatch(/^[0-9a-f-]{36}$/)
  })

  it('a batch id already used locks the form, also after reopening, and offers a reload', async () => {
    const used = 'Mã lần thu này đã dùng cho một lần thu khác. Hãy tải lại trang.'
    answers = [new ApiError(used, 409)]
    const first = setup()
    await first.user.type(first.amount, '1000000')
    await press(first.user, /^Thu 1/)
    expect(await screen.findByRole('alert')).toHaveTextContent(used)
    const locked = () => {
      expect(screen.getByRole('button', { name: /^Thu 1/ })).toBeDisabled()
      expect(screen.getByRole('button', { name: /^Thu đủ/ })).toBeDisabled()
      expect(screen.getByLabelText('Khách đưa (đ)')).toBeDisabled()
      expect(screen.getByRole('button', { name: 'Tải lại trang' })).toBeEnabled()
      expect(screen.getByRole('button', { name: 'Hủy' })).toBeEnabled()
    }
    locked()
    cleanup()
    setup()
    locked()
    expect(screen.getByRole('alert')).toHaveTextContent(used)
    expect(posts()).toHaveLength(1)
  })
})
