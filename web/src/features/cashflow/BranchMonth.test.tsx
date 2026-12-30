// One branch's month: the equation, the missing power bill, the expenses and twelve months.
import { act, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { closeOverlays, Dialogs } from '@/components/Dialogs'
import { api } from '@/lib/api'
import { useBranch } from '@/lib/branch-store'
import { addMonth } from '@/lib/calc'
import { useMonth } from '@/lib/month-store'
import { BranchMonth } from './BranchMonth'
import type { CashflowData } from './types'

vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: vi.fn() }))

const series = Array.from({ length: 12 }, (_, i) => ({
  month: addMonth('2026-01', i),
  collected: i === 6 ? 1_000_000 : 3_000_000,
  spent: i === 6 ? 2_050_000 : 1_000_000,
  profit: i === 6 ? -1_050_000 : 2_000_000
}))
const data = (extra: Partial<CashflowData> = {}): CashflowData => ({
  month: '2026-12',
  collected: 3_000_000,
  depositKept: 0,
  outstanding: 0,
  spent: 1_000_000,
  profit: 2_000_000,
  powerMissing: false,
  powerMissingBefore: false,
  items: [],
  series,
  branches: null,
  ...extra
})
const refresh = vi.fn(async () => undefined)
const show = (extra?: Partial<CashflowData>) =>
  render(
    <>
      <BranchMonth data={data(extra)} branchId={1} branches={[]} refresh={refresh} />
      <Dialogs />
    </>
  )

beforeEach(() => {
  useMonth.setState({ month: '2026-12' })
  useBranch.setState({ branchId: 1 })
  vi.mocked(api).mockReset()
  // give the chart a width, so its bars are drawn
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(cb: () => void) {
        cb()
      }
      observe() {}
      disconnect() {}
    }
  )
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(800)
})
afterEach(() => {
  act(closeOverlays)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('shows the equation, the expenses, the chart and each month profit in millions', () => {
  show()
  expect(screen.getByRole('region', { name: 'Thu, chi và lãi' })).toBeInTheDocument()
  expect(screen.getByRole('heading', { name: 'Các khoản đã chi' })).toBeInTheDocument()
  expect(screen.getByText('Chưa ghi khoản chi nào trong tháng này.')).toBeInTheDocument()
  expect(screen.queryByText(/Chưa có tiền điện/)).toBeNull()
  expect(screen.getByRole('table', { name: 'Thu chi 12 tháng' })).toBeInTheDocument()
  const profits = within(screen.getByRole('list', { name: 'Lãi từng tháng' })).getAllByRole('listitem')
  expect(profits).toHaveLength(12)
  expect(profits[0]).toHaveTextContent('01/20262 tr')
  expect(profits[6]).toHaveTextContent('07/2026-1,05 tr')
  expect(within(profits[6]!).getByText('-1,05 tr')).toHaveClass('text-owe-text')
})

it('draws money in and money out in their own colours', () => {
  show()
  expect(document.querySelector('rect[fill="var(--bar)"]')).not.toBeNull()
  expect(document.querySelector('rect[fill="var(--spent)"]')).not.toBeNull()
})

it('says the loss is really bigger when the power bill is missing', () => {
  show({ powerMissing: true, profit: -500_000 })
  expect(screen.getByRole('status')).toHaveTextContent('Chưa có tiền điện tháng này, nên lỗ đang thấp hơn thật.')
})

it('opens the month of the bar that is clicked', async () => {
  show()
  await userEvent.click(screen.getByRole('button', { name: /^03\/2026:/ }))
  expect(useMonth.getState().month).toBe('2026-03')
})

it('hides the chart while twelve months are empty', () => {
  show({ series: series.map((p) => ({ month: p.month, collected: 0, spent: 0, profit: 0 })) })
  expect(screen.queryByRole('table', { name: 'Thu chi 12 tháng' })).toBeNull()
  expect(screen.queryByRole('list', { name: 'Lãi từng tháng' })).toBeNull()
})

it('warns that the power bill is missing and opens its form', async () => {
  vi.mocked(api).mockResolvedValue({
    kwh: null,
    amount: null,
    version: null,
    billedKwh: 100,
    billedAmount: 300_000,
    over: null
  })
  show({ powerMissing: true })
  expect(screen.getByRole('status')).toHaveTextContent('Chưa có tiền điện tháng này, nên lãi đang cao hơn thật.')
  await userEvent.click(screen.getByRole('button', { name: 'Nhập hóa đơn điện' }))
  expect(api).toHaveBeenCalledWith('GET', '/power-bill?branchId=1&month=2026-12')
  expect(document.querySelector('#modal')).toHaveTextContent('Hóa đơn điện lực tháng 12/2026')
})
