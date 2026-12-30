// "Tất cả chi nhánh": one line per branch, then what they share.
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useBranch, type Branch } from '@/lib/branch-store'
import { AllBranches } from './AllBranches'
import type { CashBranch, CashflowData, CashItem } from './types'

vi.mock('./Figures', () => ({ Figures: ({ data }: { data: CashflowData }) => <p>figures {data.profit}</p> }))
vi.mock('./ItemsTable', () => ({
  ItemsTable: ({ items, month }: { items: CashItem[]; month: string }) => (
    <p>
      items of {month}: {items.map((i) => i.name).join()}
    </p>
  )
}))

const branches: Branch[] = [
  { id: 1, name: 'Lê Lợi', color: 'cyan' },
  { id: 2, name: 'Thủ Đức', color: 'pink' }
].map((b, position) => ({ ...b, address: null, position, rooms: 1, latitude: null, longitude: null }) as Branch)
const line = (id: number, name: string, collected: number, spent: number, powerMissing = false): CashBranch => ({
  id,
  name,
  collected,
  spent,
  profit: collected - spent,
  powerMissing
})
const data = (items: CashItem[] = []) =>
  ({
    month: '2026-12',
    profit: 5,
    items,
    branches: [line(1, 'Lê Lợi', 31_400_000, 18_150_000), line(2, 'Thủ Đức', 9_800_000, 10_650_000, true)]
  }) as CashflowData

const show = (d = data()) => render(<AllBranches data={d} branches={branches} refresh={async () => d} />)
const cells = (row: HTMLElement) =>
  within(row)
    .getAllByRole('cell')
    .map((c) => c.textContent)

beforeEach(() => useBranch.setState({ branchId: null, entered: true }))
afterEach(() => vi.restoreAllMocks())

it('compares the branches and sums them', () => {
  show()
  expect(screen.getByText('figures 5')).toBeInTheDocument()
  const table = within(screen.getByRole('table', { name: 'Lãi từng chi nhánh' }))
  const [head, first, second, total] = table.getAllByRole('row')
  expect(
    within(head!)
      .getAllByRole('columnheader')
      .map((h) => h.textContent)
  ).toEqual(['Chi nhánh', 'Đã thuĐã chi', 'Đã thu', 'Đã chi', 'Lãi'])
  expect(within(first!).getByRole('rowheader')).toHaveTextContent('Lê Lợi')
  expect(cells(first!).slice(1)).toEqual(['31.400.000 đ', '18.150.000 đ', '13.250.000 đ'])
  expect(first!.querySelector('.tone-cyan')).not.toBeNull()
  expect(within(first!).queryByText('Chưa có tiền điện tháng này')).toBeNull()
  expect(within(second!).getByText('Chưa có tiền điện tháng này')).toBeInTheDocument()
  expect(within(second!).getByText('-850.000 đ')).toHaveClass('text-owe-text')
  expect(within(total!).getByRole('rowheader')).toHaveTextContent('Cộng 2 chi nhánh')
  expect(cells(total!).slice(1)).toEqual(['41.200.000 đ', '28.800.000 đ', '12.400.000 đ'])
})

it('draws the bars against the largest number, as decoration', () => {
  show()
  const [, first, second] = screen.getAllByRole('row')
  const widths = (row: HTMLElement) =>
    [...row.querySelectorAll<HTMLElement>('[aria-hidden=true] [style*=width]')].map((b) => b.style.width)
  expect(widths(first!)[0]).toBe('100%')
  expect(parseFloat(widths(second!)[1]!)).toBeCloseTo((10_650_000 / 31_400_000) * 100)
})

it('colours money in and money out, the same in the legend', () => {
  show()
  const [head, first] = screen.getAllByRole('row')
  const colours = (row: HTMLElement) =>
    [...row.querySelectorAll<HTMLElement>('[style*=background]')].map((e) => e.style.background)
  expect(colours(head!)).toEqual(['var(--bar)', 'var(--spent)'])
  expect(colours(first!)).toEqual(['var(--bar)', 'var(--spent)'])
})

it('enters a branch from its name', async () => {
  show()
  await userEvent.click(screen.getByRole('button', { name: 'Thủ Đức' }))
  expect(useBranch.getState()).toMatchObject({ branchId: 2, entered: true })
})

it('stacks the branches on a phone, without a table', async () => {
  vi.spyOn(window, 'matchMedia').mockReturnValue({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {}
  } as unknown as MediaQueryList)
  show()
  expect(screen.queryByRole('table')).toBeNull()
  const list = within(screen.getByRole('list', { name: 'Lãi từng chi nhánh' }))
  const [first, second, total] = list.getAllByRole('listitem')
  expect(first).toHaveTextContent('Đã thu31.400.000 đ')
  expect(first).toHaveTextContent('Lãi13.250.000 đ')
  expect(second).toHaveTextContent('Chưa có tiền điện tháng này')
  expect(total).toHaveTextContent('Cộng 2 chi nhánh')
  expect(total).toHaveTextContent('Lãi12.400.000 đ')
  await userEvent.click(list.getByRole('button', { name: 'Lê Lợi' }))
  expect(useBranch.getState().branchId).toBe(1)
})

it('lists the shared expenses apart', () => {
  show(data([{ name: 'Lương quản lý' } as CashItem]))
  const shared = within(screen.getByRole('region', { name: 'Chi chung' }))
  expect(shared.getByText('Khoản dùng cho nhiều chi nhánh, chỉ trừ vào lãi tổng.')).toBeInTheDocument()
  expect(shared.getByText('items of 2026-12: Lương quản lý')).toBeInTheDocument()
  expect(shared.queryByText('Chưa có khoản chi chung nào.')).toBeNull()
})

it('says when nothing is shared', () => {
  show()
  expect(screen.getByText('Chưa có khoản chi chung nào.')).toBeInTheDocument()
  expect(screen.queryByText(/items of/)).toBeNull()
})
