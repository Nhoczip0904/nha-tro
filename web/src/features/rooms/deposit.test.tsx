import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { toast as sonner } from 'sonner'
import { api, ApiError } from '@/lib/api'
import { Dialogs } from '@/components/Dialogs'
import { DepositSection } from './deposit'
import type { Deposit } from '@/features/invoices/types'

vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: vi.fn() }))
const mockApi = vi.mocked(api)

const open: Deposit = {
  id: 4,
  version: 1,
  tenantId: 7,
  tenantName: 'Minh',
  amount: 3_000_000,
  receivedOn: '2026-01-05',
  settledOn: null,
  debtPart: 0,
  damagePart: 0,
  damageNote: null,
  refunded: 0
}
const owing = (roomId: number, tenantId: number | null, tenantName: string, total: number) => ({
  roomId,
  tenantId,
  tenantName,
  total,
  months: []
})
let list: Deposit[]
const bill = (invoiceId: number, month: string, tenantName: string, owed: number, own: boolean) => ({
  invoiceId,
  month,
  tenantName,
  tenantId: null,
  owed,
  own
})
let unpaid: ReturnType<typeof bill>[]
let debts: ReturnType<typeof owing>[]

beforeEach(() => {
  list = [open]
  unpaid = [bill(11, '2026-10', 'Người cũ', 900_000, false), bill(12, '2026-11', 'Minh', 4_000_000, true)]
  debts = [
    owing(3, 7, 'Minh', 4_000_000),
    owing(3, 9, 'Minh', 900_000), // another person of the same name
    owing(8, 7, 'Minh', 700_000)
  ]
  mockApi.mockReset()
  mockApi.mockImplementation((async (method: string, path: string) => {
    if (method === 'GET' && path === '/rooms/3/deposits') return list
    if (method === 'GET' && path === '/rooms/3/deposit/debts') return unpaid
    if (method === 'GET' && path === '/debts') return debts
    return null
  }) as typeof api)
})
afterEach(() =>
  act(() => {
    sonner.dismiss()
  })
)

const setup = () => {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <DepositSection roomId={3} tenants={[{ name: 'Minh', isMain: true }]} />
      <Dialogs />
    </QueryClientProvider>
  )
  return userEvent.setup()
}

describe('DepositSection', () => {
  it('takes a deposit when none is held, telling the server it saw none', async () => {
    list = []
    const user = setup()
    await user.type(await screen.findByLabelText('Tiền cọc (đ)'), '2000000')
    await user.click(screen.getByRole('button', { name: 'Ghi nhận cọc' }))
    await waitFor(() =>
      expect(mockApi).toHaveBeenCalledWith('PUT', '/rooms/3/deposit', {
        amount: 2_000_000,
        receivedOn: expect.any(String),
        depositId: null
      })
    )
  })

  it('the deposit and the damage are shown grouped while typed', async () => {
    const user = setup()
    const amount = await screen.findByLabelText('Tiền cọc (đ)')
    await user.clear(amount)
    await user.type(amount, '2500000')
    expect(amount.closest('label')!.nextElementSibling).toHaveTextContent('2.500.000 đ')
    await user.click(screen.getByRole('button', { name: 'Tất toán cọc' }))
    const damage = await screen.findByLabelText('Trừ hư hỏng (đ)')
    await user.clear(damage)
    await user.type(damage, '150000')
    expect(damage.closest('label')!.nextElementSibling).toHaveTextContent('150.000 đ')
  })

  it('the owner ticks what the deposit pays: the holder’s bills ticked beforehand, others not', async () => {
    const user = setup()
    await user.click(await screen.findByRole('button', { name: 'Tất toán cọc' }))
    const form = screen.getByRole('form', { name: 'Tất toán cọc' })
    const mine = await within(form).findByRole('checkbox', { name: /11\/2026.*Minh.*4\.000\.000 đ/ })
    const other = within(form).getByRole('checkbox', { name: /10\/2026.*Người cũ.*900\.000 đ/ })
    expect(mine).toBeChecked()
    expect(other).not.toBeChecked()
    expect(within(form).getByText('Cọc không đủ, khách còn nợ 1.000.000 đ.')).toBeInTheDocument()
    await user.click(mine)
    await user.click(other)
    expect(within(form).getByText('Trừ nợ').nextSibling).toHaveTextContent('900.000 đ')
    expect(within(form).getByText('Trả lại khách').nextSibling).toHaveTextContent('2.100.000 đ')
    const damage = within(form).getByLabelText('Trừ hư hỏng (đ)')
    await user.clear(damage)
    await user.type(damage, '500000')
    await user.type(within(form).getByLabelText('Ghi chú hư hỏng'), 'Vỡ cửa')
    await user.click(within(form).getByRole('button', { name: 'Lưu tất toán' }))
    await waitFor(() =>
      expect(mockApi).toHaveBeenCalledWith('POST', '/rooms/3/deposit/settle', {
        damage: 500_000,
        damageNote: 'Vỡ cửa',
        invoiceIds: [11],
        refunded: 1_600_000,
        depositId: 4,
        amount: 3_000_000,
        settledOn: expect.any(String)
      })
    )
  })

  it('a refused settlement shows the text, reads the list again and keeps what was typed', async () => {
    const user = setup()
    await user.click(await screen.findByRole('button', { name: 'Tất toán cọc' }))
    const form = screen.getByRole('form', { name: 'Tất toán cọc' })
    await within(form).findByRole('checkbox', { name: /Minh/ })
    await user.type(within(form).getByLabelText('Ghi chú hư hỏng'), 'Vỡ cửa')
    const base = mockApi.getMockImplementation()!
    mockApi.mockImplementation((async (method: string, path: string, body?: unknown) => {
      if (method === 'POST') {
        unpaid = [bill(13, '2026-12', 'Minh', 200_000, true)]
        throw new ApiError('Danh sách nợ vừa thay đổi. Hãy xem lại.', 409)
      }
      return base(method, path, body)
    }) as typeof api)
    await user.click(within(form).getByRole('button', { name: 'Lưu tất toán' }))
    expect(await within(form).findByRole('checkbox', { name: /12\/2026/ })).toBeChecked()
    expect(within(form).getByRole('alert')).toHaveTextContent('Danh sách nợ vừa thay đổi. Hãy xem lại.')
    expect(within(form).getByLabelText('Ghi chú hư hỏng')).toHaveValue('Vỡ cửa')
  })

  it('says whose deposit is being corrected', async () => {
    setup()
    expect(await screen.findByText(/^Tiền cọc của Minh: đang giữ 3\.000\.000 đ, nhận ngày/)).toBeInTheDocument()
  })

  it('the damage typed is still in the box after the form is closed and opened again', async () => {
    const user = setup()
    await user.click(await screen.findByRole('button', { name: 'Tất toán cọc' }))
    const damage = await screen.findByLabelText('Trừ hư hỏng (đ)')
    await user.clear(damage)
    await user.type(damage, '500000')
    await user.click(screen.getByRole('button', { name: 'Hủy' }))
    await user.click(screen.getByRole('button', { name: 'Tất toán cọc' }))
    expect(screen.getByLabelText('Trừ hư hỏng (đ)')).toHaveValue('500.000')
    expect(screen.getByText('Trừ hư hỏng').nextSibling).toHaveTextContent('500.000 đ')
  })

  it('what is still owed after settling is the holder’s own, not a namesake’s; unreadable is said', async () => {
    list = [{ ...open, settledOn: '2026-12-01', debtPart: 3_000_000 }]
    setup()
    const result = await screen.findByRole('region', { name: 'Kết quả tất toán cọc' })
    expect((await within(result).findByText('Khách còn nợ')).nextSibling).toHaveTextContent('4.000.000 đ')
    cleanup()
    const base = mockApi.getMockImplementation()!
    mockApi.mockImplementation((async (method: string, path: string) => {
      if (path === '/debts') throw new ApiError('Lỗi máy chủ.', 500)
      return base(method, path)
    }) as typeof api)
    setup()
    expect(await screen.findByText(/Không tải được số còn nợ/)).toBeInTheDocument()
  })

  it('a settled deposit shows the server result and can be reopened after a confirm', async () => {
    debts = []
    list = [{ ...open, settledOn: '2026-12-01', debtPart: 1_000_000, damagePart: 0, refunded: 2_000_000 }]
    const user = setup()
    const result = await screen.findByRole('region', { name: 'Kết quả tất toán cọc' })
    expect(within(result).getByText('Trả lại khách').nextSibling).toHaveTextContent('2.000.000 đ')
    await user.click(screen.getByRole('button', { name: 'Mở lại (tất toán nhầm)' }))
    await user.click(screen.getByRole('button', { name: 'Mở lại' }))
    await waitFor(() => expect(mockApi).toHaveBeenCalledWith('POST', '/deposits/4/reopen'))
  })
})

describe('DepositSection, a deposit changed elsewhere', () => {
  it('keeps the server refusal on screen after the data is read again', async () => {
    const user = setup()
    const field = await screen.findByLabelText('Tiền cọc (đ)')
    mockApi.mockImplementation((async (method: string, path: string) => {
      if (method === 'PUT') throw new ApiError('Tiền cọc vừa được thay đổi. Hãy tải lại trang.', 409)
      if (path === '/rooms/3/deposits') return [{ ...open, amount: 5_000_000 }]
      return []
    }) as typeof api)
    await user.click(screen.getByRole('button', { name: 'Lưu thay đổi cọc' }))
    await waitFor(() => expect(field).not.toBeInTheDocument()) // the form now shows the new amount
    expect(screen.getByRole('alert')).toHaveTextContent('Tiền cọc vừa được thay đổi. Hãy tải lại trang.')
  })
})

test('an outdated deposit form keeps the typed amount until Tải lại, then saves on the new version', async () => {
  const sent: { version?: number; depositId: number }[] = []
  const base = mockApi.getMockImplementation()!
  mockApi.mockImplementation((async (method: string, path: string, body?: unknown) => {
    if (method !== 'PUT') return base(method, path)
    sent.push(body as (typeof sent)[number])
    if (sent.length > 1) return open
    list = [{ ...open, version: 2, amount: 3_500_000 }] // saved elsewhere; a refusal refetches
    throw new ApiError('Dữ liệu đã được sửa ở nơi khác. Tải lại rồi sửa tiếp.', 409, undefined, 'stale')
  }) as typeof api)
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <DepositSection roomId={3} tenants={[{ name: 'Minh', isMain: true }]} />
    </QueryClientProvider>
  )
  const amount = await screen.findByLabelText('Tiền cọc (đ)')
  await userEvent.clear(amount)
  await userEvent.type(amount, '2000000')
  await userEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi cọc' }))
  expect(await screen.findByText(/đang giữ 3\.500\.000/)).toBeInTheDocument()
  expect(screen.getByLabelText('Tiền cọc (đ)')).toHaveValue('2.000.000')
  expect(sent[0]).toMatchObject({ depositId: 4, version: 1 })

  await userEvent.click(screen.getByRole('button', { name: 'Tải lại' }))
  await waitFor(() => expect(screen.getByLabelText('Tiền cọc (đ)')).toHaveValue('3.500.000'))
  expect(screen.queryByRole('button', { name: 'Tải lại' })).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi cọc' }))
  await waitFor(() => expect(sent[1]?.version).toBe(2))
})
