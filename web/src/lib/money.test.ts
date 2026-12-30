import { describe, expect, it, vi } from 'vitest'
import {
  allocate,
  amountDue,
  billSummary,
  lastPaidOn,
  monthsText,
  newBatchId,
  owedOf,
  roomStates,
  settleDeposit,
  yearSummary
} from './calc'

const months = [
  { month: '2026-11', owed: 2_420_000 },
  { month: '2026-12', owed: 2_420_000 }
]

describe('owed is total - paid everywhere', () => {
  const part = { total: 3_000_000, paid: 1_000_000, paidAt: null }
  it('a partly paid invoice owes the rest', () => {
    expect(owedOf(part)).toBe(2_000_000)
    expect(billSummary([part])).toEqual({ due: 3_000_000, collected: 1_000_000, owed: 2_000_000 })
    const inv = { ...part, month: '2026-12', oldElectric: 0, newElectric: 0, oldWater: 0, newWater: 0 }
    expect(yearSummary([inv]).owed).toBe(2_000_000)
  })
  it('the tile stays owing, with the remaining amount', () => {
    const [tile] = roomStates(
      [{ ...part, roomId: 1, roomName: 'P1', tenantName: 'A' }],
      [],
      [{ id: 1, name: 'P1', floor: 0, isActive: true }]
    )
    expect([tile.state, tile.amount]).toEqual(['owe', 2_000_000])
  })
  it('slip and QR amount adds the old debt', () => {
    expect(amountDue({ total: 3_000_000, paid: 1_000_000, oldDebt: [{ month: '2026-11', owed: 500_000 }] })).toBe(
      2_500_000
    )
    expect(amountDue({ total: 3_000_000, paid: 3_000_000, oldDebt: [] })).toBe(0)
  })
})

describe('allocate', () => {
  it('pays the oldest month first and says what stays', () => {
    expect(allocate(months, 3_000_000)).toEqual([
      { month: '2026-11', take: 2_420_000, left: 0 },
      { month: '2026-12', take: 580_000, left: 1_840_000 }
    ])
  })
  it('leaves out months the money does not reach', () => {
    expect(allocate(months, 1000)).toEqual([{ month: '2026-11', take: 1000, left: 2_419_000 }])
    expect(allocate(months, 0)).toEqual([])
  })
})

describe('settleDeposit', () => {
  it('damage first, then debt, the rest back', () => {
    expect(settleDeposit(3_000_000, 500_000, 1_000_000)).toEqual({ debtPart: 1_000_000, refunded: 1_500_000, short: 0 })
  })
  it('a deposit smaller than the debt refunds nothing and the rest stays owed', () => {
    expect(settleDeposit(3_000_000, 500_000, 4_000_000)).toEqual({ debtPart: 2_500_000, refunded: 0, short: 1_500_000 })
  })
  it('never goes negative when damage is above the deposit', () => {
    expect(settleDeposit(1000, 5000, 100)).toEqual({ debtPart: 0, refunded: 0, short: 100 })
  })
})

describe('words', () => {
  it('names the months, with the year only when it is not this one', () => {
    expect(monthsText(['2026-12'], '2026-12')).toBe('tháng 12')
    expect(monthsText(['2026-11', '2026-12'], '2026-12')).toBe('tháng 11 và tháng 12')
    expect(monthsText(['2025-12', '2026-01', '2026-01', '2026-02'], '2026-12')).toBe(
      'tháng 12/2025, tháng 1 và tháng 2'
    )
  })
  it('the latest day money came in', () => {
    expect(lastPaidOn([{ paidOn: '2026-12-09' }, { paidOn: '2026-12-02' }])).toBe('2026-12-09')
    expect(lastPaidOn([])).toBeNull()
  })
})

describe('newBatchId', () => {
  it('is a version 4 uuid without crypto.randomUUID (plain http pages lack it)', () => {
    const spy = vi.spyOn(crypto, 'randomUUID').mockImplementation(() => {
      throw new Error('not a secure context')
    })
    const a = newBatchId()
    expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    expect(newBatchId()).not.toBe(a)
    spy.mockRestore()
  })
})
