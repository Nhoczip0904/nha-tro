// The month's expenses: each "Sửa" opens the place the amount is kept in.
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { closeOverlays, Dialogs } from '@/components/Dialogs'
import { api, ApiError } from '@/lib/api'
import { useBranch } from '@/lib/branch-store'
import { useMonth } from '@/lib/month-store'
import { useCareTarget } from '@/features/care/target'
import { openExpenseForm } from './ExpenseForm'
import { ItemsTable } from './ItemsTable'
import type { CashItem } from './types'

vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: vi.fn() }))
vi.mock('./ExpenseForm', () => ({ openExpenseForm: vi.fn() }))

const item = (extra: Partial<CashItem>): CashItem => ({
  source: 'expense',
  id: 1,
  roomId: null,
  branchId: 1,
  kind: 'rent',
  name: 'Thuê nhà',
  date: '2026-12-01',
  amount: 12_000_000,
  repeats: true,
  note: null,
  version: 3,
  ...extra
})
const rent = item({})
const items = [
  rent,
  item({ source: 'power', id: null, kind: null, name: 'Tiền điện', date: null, amount: 3_900_000, repeats: false }),
  item({
    id: 2,
    kind: 'water',
    name: 'Tiền nước',
    date: '2026-12-10',
    repeats: false,
    note: 'Đợt 2',
    amount: 1_100_000
  }),
  item({ id: 3, kind: 'other', name: 'Rác', note: 'Rác', repeats: false, amount: 900_000 }),
  item({
    source: 'repair',
    id: 9,
    roomId: 4,
    kind: null,
    name: 'Sửa ống nước (P102)',
    date: '2026-12-14',
    repeats: false
  })
]
const branches = [{ id: 1, name: 'Nhà A' }] as never
const refresh = vi.fn(async () => undefined)

const show = (list = items) =>
  render(
    <>
      <ItemsTable items={list} month='2026-12' branches={branches} refresh={refresh} />
      <Dialogs />
    </>
  )
const phone = () =>
  vi
    .spyOn(window, 'matchMedia')
    .mockImplementation(
      (query) => ({ matches: true, media: query, addEventListener() {}, removeEventListener() {} }) as never
    )

beforeEach(() => {
  vi.mocked(api).mockReset()
  vi.mocked(openExpenseForm).mockReset()
  refresh.mockClear()
  useMonth.setState({ month: '2026-12' })
  useBranch.setState({ branchId: 1 })
})
afterEach(() => {
  act(closeOverlays)
  vi.restoreAllMocks()
})

it('lists each expense with its date, source, note and amount', () => {
  show()
  expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
    'Khoản chi',
    'Ngày',
    'Nguồn',
    'Số tiền',
    'Sửa'
  ])
  const rows = screen.getAllByRole('row').slice(1)
  const cells = rows.map((r) =>
    within(r)
      .getAllByRole('cell')
      .slice(0, 4)
      .map((c) => c.textContent)
  )
  expect(cells).toEqual([
    ['Thuê nhà', '01/12', 'Lặp hằng tháng', '12.000.000 đ'],
    ['Tiền điện', '', 'Từ hóa đơn điện lực', '3.900.000 đ'],
    ['Tiền nướcĐợt 2', '10/12', 'Nhập tay', '1.100.000 đ'],
    ['Rác', '01/12', 'Nhập tay', '900.000 đ'], // the note is the name: not twice
    ['Sửa ống nước (P102)', '14/12', 'Từ sự cố', '12.000.000 đ']
  ])
})

it('is a list on a phone, with Sửa still there', async () => {
  phone()
  show()
  expect(screen.queryByRole('table')).toBeNull()
  const rows = screen.getAllByRole('listitem')
  expect(rows).toHaveLength(5)
  expect(rows[2]).toHaveTextContent(/Tiền nước.*Đợt 2.*10\/12.*1\.100\.000 đ/) // a one-off shows its date
  expect(rows[2]).not.toHaveTextContent('Nhập tay')
  expect(rows[0]).toHaveTextContent('Lặp hằng tháng')
  await userEvent.click(within(rows[0]!).getByRole('button', { name: 'Sửa Thuê nhà' }))
  expect(openExpenseForm).toHaveBeenCalled()
})

it('opens the expense form for a typed expense', async () => {
  show()
  await userEvent.click(screen.getByRole('button', { name: 'Sửa Thuê nhà' }))
  expect(openExpenseForm).toHaveBeenCalledWith({ month: '2026-12', branchId: 1, branches, item: rent, refresh })
})

it('opens the power bill form for the electricity, and a save refreshes this page', async () => {
  vi.mocked(api).mockImplementation((async (method: string) =>
    method === 'GET'
      ? { kwh: 170, amount: 3_900_000, version: 2, billedKwh: 0, billedAmount: 0, over: null }
      : null) as never)
  show()
  await userEvent.click(screen.getByRole('button', { name: 'Sửa Tiền điện' }))
  expect(api).toHaveBeenCalledWith('GET', '/power-bill?branchId=1&month=2026-12')
  const panel = within(document.querySelector<HTMLElement>('#modal')!)
  expect(panel.getByLabelText('Số tiền (đ)')).toHaveValue('3.900.000')
  await userEvent.click(panel.getByRole('button', { name: 'Lưu' }))
  expect(refresh).toHaveBeenCalled()
})

it('says why the power bill could not be opened', async () => {
  vi.mocked(api).mockRejectedValue(new ApiError('Không kết nối được.', 0))
  show()
  await userEvent.click(screen.getByRole('button', { name: 'Sửa Tiền điện' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('Không kết nối được.')
  expect(document.querySelector('#modal')).toBeNull()
})

it.each([
  ['left the page', (unmount: () => void) => unmount()],
  ['switched month', () => useMonth.setState({ month: '2026-11' })],
  ['switched branch', () => useBranch.setState({ branchId: 2 })]
])('opens no power bill form once the user has %s', async (_what, leave) => {
  let answer!: (bill: object) => void
  vi.mocked(api).mockReturnValue(new Promise((resolve) => (answer = resolve)))
  const { unmount } = render(<ItemsTable items={items} month='2026-12' branches={branches} refresh={refresh} />)
  render(<Dialogs />)
  await userEvent.click(screen.getByRole('button', { name: 'Sửa Tiền điện' }))
  act(() => leave(unmount))
  await act(async () => answer({ kwh: 170, amount: 3_900_000, version: 2 }))
  await waitFor(() => expect(api).toHaveBeenCalled())
  expect(document.querySelector('#modal')).toBeNull()
})

it('sends a repair to the list of repairs of its room', async () => {
  show()
  const link = screen.getByRole('link', { name: 'Sửa Sửa ống nước (P102)' })
  expect(link).toHaveAttribute('href', '#/phong')
  await userEvent.click(link)
  expect(useCareTarget.getState().target).toEqual({ section: 'repairs', roomIds: [4] })
})

it('says so when nothing is written down', () => {
  show([])
  expect(screen.getByText('Chưa ghi khoản chi nào trong tháng này.')).toBeInTheDocument()
  expect(screen.queryByRole('table')).toBeNull()
})
