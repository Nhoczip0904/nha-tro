// The equation on top of Thu chi: Đã thu − Đã chi = Lãi thực.
import { render, screen, within } from '@testing-library/react'
import { Figures } from './Figures'
import type { CashflowData } from './types'

const data = (extra: Partial<CashflowData> = {}): CashflowData => ({
  month: '2026-12',
  collected: 31_400_000,
  depositKept: 0,
  outstanding: 0,
  spent: 18_150_000,
  profit: 13_250_000,
  powerMissing: false,
  powerMissingBefore: false,
  items: [],
  series: [
    { month: '2026-11', collected: 30_000_000, spent: 15_600_000, profit: 14_400_000 },
    { month: '2026-12', collected: 31_400_000, spent: 18_150_000, profit: 13_250_000 }
  ],
  branches: null,
  ...extra
})
const show = (extra?: Partial<CashflowData>) => {
  render(<Figures data={data(extra)} />)
  return screen.getByRole('region', { name: 'Thu, chi và lãi' })
}

it('shows what came in, what went out, what is left and the month before', () => {
  const box = show()
  expect(box).toHaveTextContent(/Đã thu31\.400\.000 đ.*Đã chi.*18\.150\.000 đ.*Lãi thực13\.250\.000 đ/)
  expect(within(box).getByText('Tháng 11/2026 lãi 14.400.000 đ')).toBeInTheDocument()
  expect(box).not.toHaveTextContent(/còn nợ|tiền cọc|Lỗ/)
  for (const sign of within(box).getAllByText(/^[−=]/)) expect(sign).toHaveAttribute('aria-hidden', 'true')
})

it('counts the expenses of one branch under Đã chi', () => {
  expect(show({ items: [{}, {}] as CashflowData['items'] })).toHaveTextContent('2 khoản')
})

it.each([
  ['there are none', { items: [] }],
  ['every branch is shown, where only the shared ones are listed', { items: [{}] as never, branches: [] }]
])('counts no expenses when %s', (_why, extra) => {
  expect(show(extra)).not.toHaveTextContent('khoản')
})

it('notes the debt that is not counted and the deposit money that is', () => {
  const box = show({ outstanding: 2_690_000, depositKept: 500_000 })
  expect(within(box).getByText('Khách còn nợ 2.690.000 đ, chưa tính')).toBeInTheDocument()
  expect(within(box).getByText('Có 500.000 đ giữ lại từ tiền cọc')).toBeInTheDocument()
})

it('calls a loss Lỗ, with a minus sign in the owe colour', () => {
  const box = show({
    profit: -1_200_000,
    series: [{ month: '2026-11', collected: 0, spent: 300_000, profit: -300_000 }]
  })
  expect(within(box).getByText('Lỗ')).toBeInTheDocument()
  expect(within(box).queryByText('Lãi thực')).toBeNull()
  expect(within(box).getByText('-1.200.000 đ')).toHaveClass('text-owe-text')
  expect(within(box).getByText('Tháng 11/2026 lỗ 300.000 đ')).toBeInTheDocument()
})

it('says nothing about a month before with no money at all', () => {
  const box = show({ series: [{ month: '2026-11', collected: 0, spent: 0, profit: 0 }] })
  expect(box).not.toHaveTextContent('Tháng 11/2026')
})
