import { render } from '@testing-library/react'
import { BillBlocks, BillList, type BillInvoice } from './Bill'

const inv = {
  rent: 1000,
  oldElectric: 1,
  newElectric: 2,
  electricPrice: 10,
  oldWater: 1,
  newWater: 2,
  waterPrice: 20,
  fees: [],
  total: 1030,
  days: 31,
  monthDays: 31
} satisfies BillInvoice

const secondBlock = (ui: React.ReactElement) => render(ui).container.querySelectorAll('.block')[1]

describe('the rounding line', () => {
  const rounded = { ...inv, total: 1000, rounding: -30 }
  it('is its own line, outside both sums', () => {
    const { container } = render(<BillBlocks inv={rounded} />)
    const [first, second] = container.querySelectorAll('.block')
    expect(first.querySelector('.block-head')!.textContent).toBe('Tiền phòng, điện, nước1.030 đ')
    expect(second.querySelector('.block-head')!.textContent).toBe('Các khoản phí thêm0 đ')
    expect(container.textContent).toContain('Làm tròn-30 đ')
  })
  it('is in the list bill before the total', () => {
    expect(render(<BillList inv={rounded} />).container.textContent).toContain('Làm tròn-30 đTổng1.000 đ')
  })
  it.each([0, null, undefined])('is not shown when %s', (rounding) => {
    const bill = { ...inv, rounding }
    const { container } = render(
      <>
        <BillBlocks inv={bill} />
        <BillList inv={bill} />
      </>
    )
    expect(container.textContent).not.toContain('Làm tròn')
  })
})

describe('BillBlocks', () => {
  it('shows no stray text without extras', () => {
    expect(secondBlock(<BillBlocks inv={inv} />).textContent).toBe('Các khoản phí thêm0 đKhông có.')
  })
  it('still shows the hint when the extras are false/null', () => {
    expect(secondBlock(<BillBlocks inv={inv}>{false}</BillBlocks>).textContent).toBe('Các khoản phí thêm0 đKhông có.')
  })
  it('shows the extra nodes', () => {
    expect(
      secondBlock(
        <BillBlocks inv={inv}>
          <p>Cộng vào hóa đơn</p>
        </BillBlocks>
      ).textContent
    ).toBe('Các khoản phí thêm0 đCộng vào hóa đơn')
  })
})

describe('the water line', () => {
  const still = { ...inv, newWater: 1, waterPrice: 60_000 }
  const text = (bill: BillInvoice) =>
    render(
      <>
        <BillList inv={bill} />
        <BillBlocks inv={bill} />
      </>
    ).container.textContent
  it.each([
    ['by the meter', { ...inv, waterPrice: 15_000 }, 'Nước1 - 21 m³15.000 đ'],
    [
      'per person',
      { ...still, waterMode: 'person', waterPeople: 2, waterFixed: 120_000 },
      'Nước2 người×60.000120.000 đ'
    ],
    ['per room', { ...still, waterMode: 'room', waterFixed: 100_000 }, 'Nước100.000 đ'],
    [
      'per room, part month',
      { ...still, waterMode: 'room', waterFixed: 50_000, days: 15, monthDays: 30 },
      'Nước(15/30 ngày)50.000 đ'
    ],
    [
      'per person, part month',
      { ...still, waterMode: 'person', waterPeople: 2, waterFixed: 60_000, days: 15, monthDays: 30 },
      'Nước2 người×60.000(15/30 ngày)60.000 đ'
    ]
  ] as const)('%s', (_, bill, line) => {
    expect(text(bill)!.split(line)).toHaveLength(3) // once in the list, once in the blocks
  })
  it('is left out when water is not billed', () => {
    expect(text({ ...still, waterMode: 'none', waterFixed: 0 })!.replace('điện, nước', '')).not.toMatch(/[Nn]ước/)
  })
})
