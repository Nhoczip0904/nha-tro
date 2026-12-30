import { changePct, collectedPct } from './report'
import { formatShortMoney } from '@/lib/calc'

describe('report math', () => {
  it('collectedPct: never shows 100 while money is still owed', () => {
    expect(collectedPct(996, 4)).toBe(99)
    expect(collectedPct(1000, 0)).toBe(100)
  })

  it('collectedPct: rounded share of what is due, 0 when nothing is due', () => {
    expect(collectedPct(475_600_000, 754_400_000)).toBe(39)
    expect(collectedPct(1, 1)).toBe(50)
    expect(collectedPct(0, 0)).toBe(0)
  })
  it('changePct: null when the month before is 0', () => {
    expect(changePct(4_500_000, 2_000_000)).toBe(125)
    expect(changePct(1_000_000, 2_000_000)).toBe(-50)
    expect(changePct(1_000_000, 0)).toBeNull()
  })
})

describe('formatShortMoney', () => {
  it('uses k, tr and tỷ with a decimal comma', () => {
    expect(formatShortMoney(0)).toBe('0')
    expect(formatShortMoney(950)).toBe('950')
    expect(formatShortMoney(400_000)).toBe('400k')
    expect(formatShortMoney(475_600_000)).toBe('475,6tr')
    expect(formatShortMoney(1_230_000_000)).toBe('1,23 tỷ')
  })
})
