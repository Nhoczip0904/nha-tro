// FEAT-01: the electricity charged to the rooms next to the power company's bill. It warns, it blocks nothing.
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { closeOverlays, Dialogs } from '@/components/Dialogs'
import { api, ApiError } from '@/lib/api'
import { PowerBill, type PowerBillData } from './PowerBill'

vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: vi.fn() }))

const MESSAGE = 'Dữ liệu đã được sửa ở nơi khác. Tải lại rồi sửa tiếp.'
const none: PowerBillData = {
  kwh: null,
  amount: null,
  version: null,
  billedKwh: 180,
  billedAmount: 540_000,
  over: null
}
const entered = (amount: number, over: number, version = 1): PowerBillData => ({
  ...none,
  kwh: 170,
  amount,
  version,
  over
})

let now: PowerBillData
let sent: { method: string; path: string; body?: unknown }[]
let refuse: boolean
let offline: boolean
beforeEach(() => {
  now = none
  sent = []
  refuse = false
  offline = false
  vi.mocked(api).mockReset()
  vi.mocked(api).mockImplementation((async (method: string, path: string, body?: unknown) => {
    if (offline) throw new ApiError('Không kết nối được.', 0)
    if (method === 'GET') return now
    sent.push({ method, path, body })
    if (refuse) {
      refuse = false
      now = entered(520_000, 20_000, 2)
      throw new ApiError(MESSAGE, 409, undefined, 'stale')
    }
    now = method === 'DELETE' ? none : entered(500_000, 40_000, 3)
    return method === 'DELETE' ? null : now
  }) as never)
})
afterEach(() => act(closeOverlays))

const show = (props: Partial<Parameters<typeof PowerBill>[0]> = {}) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <PowerBill month='2026-12' branchId={1} early={false} {...props} />
      <Dialogs />
    </QueryClientProvider>
  )
const card = async () => within(await screen.findByRole('region', { name: 'Đối chiếu tiền điện' }))
const panel = () => within(document.querySelector<HTMLElement>('#modal')!)

it('says it is not compared yet, then takes the power bill and shows the difference', async () => {
  show()
  const c = await card()
  expect(c.getByText(/Điện đã tính cho phòng/)).toHaveTextContent('Điện đã tính cho phòng: 540.000 đ (180 kWh)')
  expect(c.getByText(/Hóa đơn điện lực:/)).toHaveTextContent('Hóa đơn điện lực: chưa đối chiếu')
  expect(c.queryByText(/Chênh lệch/)).toBeNull()
  expect(api).toHaveBeenCalledWith('GET', '/power-bill?branchId=1&month=2026-12')

  await userEvent.click(c.getByRole('button', { name: /^Nhập/ }))
  await userEvent.type(panel().getByLabelText('Số điện (kWh)'), '170')
  await userEvent.type(panel().getByLabelText('Số tiền (đ)'), '500000')
  expect(panel().queryByRole('button', { name: 'Xóa' })).toBeNull()
  await userEvent.click(panel().getByRole('button', { name: 'Lưu' }))
  expect(sent[0]).toEqual({
    method: 'PUT',
    path: '/power-bill',
    body: { branchId: 1, month: '2026-12', kwh: 170, amount: 500_000, version: null }
  })
  expect(await c.findByText(/Chênh lệch/)).toHaveTextContent('Chênh lệch: +40.000 đ')
  expect(c.queryByRole('status')).toBeNull() // a plain line, not a warning
  expect(c.getByText(/Hóa đơn điện lực:/)).toHaveTextContent('Hóa đơn điện lực: 500.000 đ (170 kWh)')
  expect(c.getByRole('button', { name: /^Sửa/ })).toBeInTheDocument()
})

it.each([
  ['the same', 540_000, '0 đ'],
  ['less', 600_000, '-60.000 đ']
])('the rooms pay %s as the power bill', async (_case, amount, text) => {
  now = entered(amount, 0)
  show()
  const c = await card()
  expect(c.getByText(/Chênh lệch/)).toHaveTextContent(`Chênh lệch: ${text}`)
})

it('keeps the typed numbers when the bill was changed elsewhere and reloads on request', async () => {
  now = entered(500_000, 40_000)
  show()
  await userEvent.click((await card()).getByRole('button', { name: /^Sửa/ }))
  const amount = () => panel().getByLabelText('Số tiền (đ)')
  await userEvent.clear(amount())
  await userEvent.type(amount(), '510000')
  refuse = true
  await userEvent.click(panel().getByRole('button', { name: 'Lưu' }))
  expect(await panel().findByText(MESSAGE)).toBeInTheDocument()
  expect(amount()).toHaveValue('510.000') // dots on leaving the field, the typed number kept
  await userEvent.click(panel().getByRole('button', { name: 'Tải lại' }))
  await waitFor(() => expect(amount()).toHaveValue('520.000'))
  await userEvent.click(panel().getByRole('button', { name: 'Lưu' }))
  expect(sent[1]!.body).toMatchObject({ amount: 520_000, version: 2 })
})

it('a reload that fails keeps the typed numbers and says so', async () => {
  now = entered(500_000, 40_000)
  show()
  await userEvent.click((await card()).getByRole('button', { name: /^Sửa/ }))
  const amount = () => panel().getByLabelText('Số tiền (đ)')
  await userEvent.clear(amount())
  await userEvent.type(amount(), '510000')
  refuse = true
  await userEvent.click(panel().getByRole('button', { name: 'Lưu' }))
  await panel().findByText(MESSAGE)
  offline = true
  await userEvent.click(panel().getByRole('button', { name: 'Tải lại' }))
  expect(await panel().findByText('Không kết nối được.')).toBeInTheDocument()
  expect(amount()).toHaveValue('510.000')
  offline = false
  await userEvent.click(panel().getByRole('button', { name: 'Tải lại' }))
  await waitFor(() => expect(amount()).toHaveValue('520.000'))
})

it('deletes a wrong entry only after a confirm', async () => {
  now = entered(500_000, 40_000)
  show()
  await userEvent.click((await card()).getByRole('button', { name: /^Sửa/ }))
  await userEvent.click(panel().getByRole('button', { name: 'Xóa' }))
  const confirm = () => within(screen.getByRole('alertdialog'))
  await userEvent.click(confirm().getByRole('button', { name: 'Giữ lại' }))
  expect(sent).toEqual([])
  await userEvent.click(panel().getByRole('button', { name: 'Xóa' }))
  await userEvent.click(confirm().getByRole('button', { name: 'Xóa' }))
  await waitFor(() =>
    expect(sent[0]).toMatchObject({ method: 'DELETE', path: '/power-bill?branchId=1&month=2026-12&version=1' })
  )
  expect(await (await card()).findByText('chưa đối chiếu', { exact: false })).toBeInTheDocument()
})

it('takes no entry for a future month', async () => {
  show({ early: true })
  expect((await card()).getByRole('button', { name: /^Nhập/ })).toBeDisabled()
})

it('asks and shows nothing without a branch', () => {
  show({ branchId: 0 })
  expect(screen.queryByRole('region')).toBeNull()
  expect(api).not.toHaveBeenCalled()
})
