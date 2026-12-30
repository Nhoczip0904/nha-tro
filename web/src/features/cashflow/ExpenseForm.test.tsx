// The form that adds, changes and removes one expense typed in by hand.
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { closeOverlays, Dialogs } from '@/components/Dialogs'
import { toast } from '@/components/Toast'
import { api, ApiError } from '@/lib/api'
import type { Branch } from '@/lib/branch-store'
import { openExpenseForm, type ExpenseTarget } from './ExpenseForm'
import type { CashflowData, CashItem } from './types'

vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: vi.fn() }))
vi.mock('@/components/Toast', () => ({ toast: vi.fn() }))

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
const two = [branch(1, 'Lê Lợi'), branch(2, 'Gò Vấp')]
const rent = (over: Partial<CashItem> = {}): CashItem => ({
  source: 'expense',
  id: 7,
  roomId: null,
  branchId: 2,
  kind: 'rent',
  name: 'Thuê nhà',
  date: '2026-12-05',
  amount: 5_000_000,
  repeats: true,
  note: null,
  version: 3,
  ...over
})
const data = (items: CashItem[]) => ({ items }) as CashflowData

let sent: { method: string; path: string; body?: unknown }[]
let fail: Error | null
let refresh: ReturnType<typeof vi.fn<ExpenseTarget['refresh']>>
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(2026, 11, 26, 9))
  sent = []
  fail = null
  refresh = vi.fn<ExpenseTarget['refresh']>().mockResolvedValue(data([]))
  vi.mocked(toast).mockReset()
  vi.mocked(api).mockReset()
  vi.mocked(api).mockImplementation((async (method: string, path: string, body?: unknown) => {
    sent.push({ method, path, body })
    if (fail) throw fail
    return null
  }) as never)
})
afterEach(() => {
  act(closeOverlays)
  vi.useRealTimers()
})

const open = (over: Partial<ExpenseTarget> = {}) => {
  render(<Dialogs />)
  act(() => openExpenseForm({ month: '2026-12', branchId: 1, branches: two, refresh, ...over }))
}
const panel = () => within(document.querySelector<HTMLElement>('#modal')!)
const gone = () => waitFor(() => expect(document.querySelector('#modal')).toBeNull())
const click = (name: string | RegExp) => userEvent.click(panel().getByRole('button', { name }))
const type = (label: string, text: string) => userEvent.type(panel().getByLabelText(label), text)

it('adds an expense of the branch on screen, dated today', async () => {
  open()
  expect(panel().getByText('Thêm khoản chi', { selector: 'h2' })).toBeInTheDocument()
  expect(
    within(panel().getByRole('group', { name: 'Loại khoản chi' }))
      .getAllByRole('radio')
      .map((r) => r.closest('label')!.textContent)
  ).toEqual(['Thuê nhà', 'Tiền nước', 'Internet', 'Lương', 'Sửa chữa', 'Khác'])
  expect(panel().getByText('Tiền điện nhập ở Hóa đơn điện lực, trong trang Hóa đơn.')).toBeInTheDocument()
  expect(panel().getByLabelText('Chi nhánh')).toHaveValue('1')
  expect(panel().getByLabelText('Ngày chi')).toHaveValue('2026-12-26')
  expect(panel().getByLabelText('Ngày chi')).toHaveAttribute('max', '2026-12-26')
  expect(panel().getByLabelText('Ghi chú')).toHaveAttribute('maxlength', '100')
  expect(panel().queryByRole('button', { name: /^(Xóa|Bỏ)/ })).toBeNull()

  await userEvent.click(panel().getByRole('radio', { name: 'Internet' }))
  await type('Số tiền (đ)', '350000')
  await userEvent.click(panel().getByRole('checkbox', { name: 'Lặp hằng tháng' }))
  expect(panel().getByText('Các tháng sau tự có, sửa hoặc bỏ lúc nào cũng được.')).toBeInTheDocument()
  await click('Lưu khoản chi')

  expect(sent).toEqual([
    {
      method: 'POST',
      path: '/expenses',
      body: {
        branchId: 1,
        kind: 'internet',
        amount: 350_000,
        spentOn: '2026-12-26',
        repeats: true,
        note: null,
        batchId: expect.any(String)
      }
    }
  ])
  await gone()
  expect(refresh).toHaveBeenCalled()
  expect(toast).toHaveBeenCalledWith('Đã lưu khoản chi.')
})

it('an "other" expense needs a name', async () => {
  open()
  await userEvent.click(panel().getByRole('radio', { name: 'Khác' }))
  await type('Số tiền (đ)', '20000')
  expect(panel().getByLabelText('Tên khoản chi')).toBeRequired()
  await click('Lưu khoản chi')
  expect(sent).toEqual([])
  await type('Tên khoản chi', ' Mua khóa ')
  await click('Lưu khoản chi')
  expect(sent[0]!.body).toMatchObject({ kind: 'other', note: 'Mua khóa' })
})

it('under every branch a new one starts as shared', async () => {
  open({ branchId: null })
  expect(panel().getByLabelText('Chi nhánh')).toHaveDisplayValue('Chi chung')
  await type('Số tiền (đ)', '6000000')
  await click('Lưu khoản chi')
  expect(sent[0]!.body).toMatchObject({ branchId: null })
})

it('with one branch asks for no branch and offers no shared one', async () => {
  open({ branches: [two[0]!] })
  expect(panel().queryByRole('combobox')).toBeNull()
  expect(panel().queryByText(/Chi chung/)).toBeNull()
  await type('Số tiền (đ)', '1000')
  await click('Lưu khoản chi')
  expect(sent[0]!.body).toMatchObject({ branchId: 1 })
})

it('in a past month starts on its last day and says where another date went', async () => {
  open({ month: '2026-11' })
  const date = panel().getByLabelText('Ngày chi')
  expect(date).toHaveValue('2026-11-30')
  await userEvent.clear(date)
  await userEvent.type(date, '2026-10-02')
  await type('Số tiền (đ)', '1000')
  await click('Lưu khoản chi')
  await gone()
  expect(toast).toHaveBeenCalledWith('Đã lưu vào tháng 10/2026.')
})

it('changes a repeating one from the month on screen on', async () => {
  open({ month: '2026-11', item: rent({ date: '2026-11-05' }) })
  expect(panel().getByText('Sửa khoản chi', { selector: 'h2' })).toBeInTheDocument()
  expect(
    panel().getByText('Đổi từ tháng 11/2026 trở đi, kể cả các tháng sau đã sửa riêng. Các tháng trước giữ nguyên.')
  ).toBeInTheDocument()
  const date = panel().getByLabelText('Ngày chi')
  expect(date).toHaveAttribute('min', '2026-11-01')
  expect(date).toHaveAttribute('max', '2026-11-30')
  expect(panel().getByRole('radio', { name: 'Thuê nhà' })).toBeChecked()
  expect(panel().getByLabelText('Số tiền (đ)')).toHaveValue('5.000.000')
  expect(panel().getByLabelText('Chi nhánh')).toHaveValue('2')
  expect(panel().getByRole('checkbox', { name: 'Lặp hằng tháng' })).toBeChecked()
  await click('Lưu khoản chi')
  expect(sent).toEqual([
    {
      method: 'PUT',
      path: '/expenses/7',
      body: {
        branchId: 2,
        kind: 'rent',
        amount: 5_000_000,
        spentOn: '2026-11-05',
        repeats: true,
        note: null,
        month: '2026-11',
        version: 3
      }
    }
  ])
})

it('lets a repeating day be any day of the month on screen, also after today', async () => {
  open({ item: rent({ date: '2026-12-28' }) })
  const date = panel().getByLabelText('Ngày chi')
  expect(date).toHaveAttribute('min', '2026-12-01')
  expect(date).toHaveAttribute('max', '2026-12-31')
  await click('Lưu khoản chi')
  expect(sent[0]!.body).toMatchObject({ spentOn: '2026-12-28' })
})

it.each([
  ['2026-11-03', '2026-12-26'],
  ['2026-12-28', '2026-12-28']
])('a one-off dated %s can go up to %s, with no month to stay in', (own, max) => {
  open({ month: own.slice(0, 7), item: rent({ repeats: false, date: own }) })
  const date = panel().getByLabelText('Ngày chi')
  expect(date).toHaveAttribute('max', max)
  expect(date).toHaveAttribute('min', '2000-01-01') // the app's floor for every date
})

it('shows what the server refused and takes no second press while saving', async () => {
  let answer!: (e: Error) => void
  vi.mocked(api).mockImplementation((() => new Promise((_resolve, reject) => (answer = reject))) as never)
  open()
  await type('Số tiền (đ)', '1000')
  await click('Lưu khoản chi')
  expect(panel().getByRole('button', { name: 'Lưu khoản chi' })).toBeDisabled()
  await userEvent.type(panel().getByLabelText('Số tiền (đ)'), '{Enter}')
  expect(api).toHaveBeenCalledTimes(1)
  await act(async () => answer(new ApiError('Số tiền phải lớn hơn 0.', 400)))
  expect(panel().getByRole('alert')).toHaveTextContent('Số tiền phải lớn hơn 0.')
  expect(panel().getByRole('button', { name: 'Lưu khoản chi' })).toBeEnabled()
  expect(panel().queryByRole('button', { name: 'Tải lại' })).toBeNull()
})

const confirm = () => within(screen.getByRole('alertdialog'))

it('removes a one-off after a confirm', async () => {
  open({ item: rent({ repeats: false }) })
  await click('Xóa')
  expect(confirm().getByText('Xóa khoản chi?')).toBeInTheDocument()
  await userEvent.click(confirm().getByRole('button', { name: 'Giữ lại' }))
  expect(sent).toEqual([])
  await click('Xóa')
  await userEvent.click(confirm().getByRole('button', { name: 'Xóa' }))
  await gone()
  expect(sent).toEqual([{ method: 'DELETE', path: '/expenses/7?month=2026-12&version=3', body: undefined }])
  expect(refresh).toHaveBeenCalled()
  expect(toast).toHaveBeenCalledWith('Đã xóa khoản chi.')
})

it('ends a repeating one from the month on screen', async () => {
  open({ item: rent() })
  await click('Bỏ khoản này')
  expect(confirm().getByText('Bỏ khoản này từ tháng 12/2026?')).toBeInTheDocument()
  expect(confirm().getByText('Các tháng trước giữ nguyên, mọi tháng sau đều bỏ.')).toBeInTheDocument()
  await userEvent.click(confirm().getByRole('button', { name: 'Bỏ' }))
  await gone()
  expect(sent[0]).toMatchObject({ method: 'DELETE', path: '/expenses/7?month=2026-12&version=3' })
  expect(toast).toHaveBeenCalledWith('Đã bỏ khoản chi từ tháng 12/2026.')
})

const stale = 'Dữ liệu đã được sửa ở nơi khác. Tải lại rồi sửa tiếp.'

it('reloads a changed expense and saves on the new version', async () => {
  refresh.mockResolvedValue(data([rent({ amount: 5_500_000, version: 4 })]))
  open({ item: rent() })
  fail = new ApiError(stale, 409, undefined, 'stale')
  await click('Lưu khoản chi')
  expect(panel().getByText(stale)).toBeInTheDocument()
  fail = null
  await click('Tải lại')
  await waitFor(() => expect(panel().getByLabelText('Số tiền (đ)')).toHaveValue('5.500.000'))
  await click('Lưu khoản chi')
  expect(sent[1]!.body).toMatchObject({ amount: 5_500_000, version: 4 })
})

it('closes and says so when the changed expense is gone', async () => {
  // a repair can carry the same number as the expense
  refresh.mockResolvedValue(data([rent({ source: 'repair', version: null })]))
  open({ item: rent() })
  fail = new ApiError(stale, 409, undefined, 'stale')
  await click('Lưu khoản chi')
  await click('Tải lại')
  await gone()
  expect(toast).toHaveBeenCalledWith('Khoản này đã được đổi hoặc bỏ ở nơi khác. Mở lại từ danh sách.')
})

it('sends the same id when a save without an answer is tried again', async () => {
  fail = new ApiError('Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.', 0)
  open()
  await type('Số tiền (đ)', '200000')
  await click('Lưu khoản chi')
  await waitFor(() => expect(sent).toHaveLength(1))
  fail = null
  await click('Lưu khoản chi')
  await gone()
  const ids = sent.map((s) => (s.body as { batchId: string }).batchId)
  expect(ids[0]).toMatch(/^[0-9a-f-]{36}$/)
  expect(ids[1]).toBe(ids[0])
})

it('keeps a shared expense shared when only one branch is left', async () => {
  open({ branches: two.slice(0, 1), item: rent({ branchId: null }) })
  await click('Lưu khoản chi')
  await gone()
  expect(sent[0]!.body).toMatchObject({ branchId: null })
})

it('says what happens to the later months', async () => {
  open({ item: rent() })
  expect(panel().getByText(/kể cả các tháng sau đã sửa riêng/)).toBeInTheDocument()
  expect(panel().getByText('Các tháng sau tự có, sửa hoặc bỏ lúc nào cũng được.')).toBeInTheDocument()
  await userEvent.click(panel().getByLabelText('Lặp hằng tháng'))
  expect(panel().getByText('Các tháng sau sẽ không còn khoản này.')).toBeInTheDocument()
  await click('Bỏ khoản này')
  expect(await screen.findByText('Các tháng trước giữ nguyên, mọi tháng sau đều bỏ.')).toBeInTheDocument()
})

it('closes when the expense was removed elsewhere, but shows another 404', async () => {
  fail = new ApiError('Không tìm thấy chi nhánh.', 404)
  refresh.mockResolvedValue(data([rent()]))
  open({ item: rent() })
  await click('Lưu khoản chi')
  expect(await panel().findByText('Không tìm thấy chi nhánh.')).toBeInTheDocument()
  fail = new ApiError('Không tìm thấy khoản chi này.', 404)
  refresh.mockResolvedValue(data([]))
  await click('Lưu khoản chi')
  await gone()
  expect(toast).toHaveBeenCalledWith('Khoản này đã được đổi hoặc bỏ ở nơi khác. Mở lại từ danh sách.')
})
