import { createElement } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { formatMoney } from '@/lib/calc'
import { drafts } from './drafts'
import { PendingForm } from './PendingForm'
import { billOf, hasOwnForm, importRow, rowOf, sameAsSaved } from './readings'
import type { PendingBill } from './types'

const room: PendingBill = {
  branchId: 1,
  electricPrice: 3500,
  waterPrice: 15000,
  roomId: 1,
  roomName: '101',
  tenantName: 'An',
  tenantId: 7,
  monthlyRent: 3_100_000,
  oldElectric: 100,
  oldWater: 20,
  fees: [{ name: 'Rác', amount: 20000 }],
  days: 31,
  monthDays: 31
}
const saved = (o: object = {}) => ({ newElectric: 215, newWater: 25, fees: [], version: 9, ...o })
const repair = { id: 4, title: 'Vòi nước', cost: 150_000, reportedOn: '2026-12-01' }

beforeEach(() => drafts.clear())

test.each([
  ['a whole month', { saved: saved() }],
  ['11 of 31 days', { saved: saved(), days: 11 }],
  ['with a repair', { saved: saved(), incidents: [repair], heldIncidents: [{ ...repair, id: 5, reason: 'x' }] }],
  ['with a one-off fee', { saved: saved({ fees: [{ name: 'Gửi xe', amount: 100_000 }] }), days: 11 }]
])('billOf totals what PendingForm shows: %s', (_, patch) => {
  const p = { ...room, ...patch }
  const bill = billOf(p, rowOf(p))
  const { container } = render(createElement(PendingForm, { p, prices: p, month: '2026-12', onSaved: async () => {} }))
  expect(bill.total).not.toBeNull()
  expect(container.querySelector('.total')!.textContent).toBe(formatMoney(bill.total!))
})

test('one reading missing means no total; a lower one is named', () => {
  expect(billOf(room, rowOf({ ...room, saved: saved({ newWater: null }) })).total).toBeNull()
  const low = billOf(room, rowOf({ ...room, saved: saved({ newElectric: 99 }) }))
  expect(low.total).toBeNull()
  expect(low.problem).toMatch('nhỏ hơn số cũ')
})

test('importRow sends the one-off fees only, and a total with the billable repairs', () => {
  const p = {
    ...room,
    incidents: [repair],
    heldIncidents: [{ ...repair, id: 5, reason: 'x' }],
    saved: saved({ fees: [{ name: 'Gửi xe', amount: 100_000 }] })
  }
  expect(importRow(p, rowOf(p))).toEqual({
    roomId: 1,
    tenantId: 7,
    readingVersion: 9,
    oldElectric: 100,
    oldWater: 20,
    newElectric: 215,
    newWater: 25,
    fees: [{ name: 'Gửi xe', amount: 100_000 }],
    // rent 3.100.000 + rác 20.000 + 115 × 3.500 + 5 × 15.000 + gửi xe 100.000 + repair 150.000 = 3.847.500, rounded
    total: 3_848_000
  })
})

test('what is typed wins over what is saved', () => {
  const p = { ...room, saved: saved() }
  expect(rowOf(p)).toMatchObject({ e: '215', w: '25', base: 9 })
  expect(rowOf(p, { e: '300', w: '', fees: [], monthly: [], base: 3 })).toMatchObject({ e: '300', w: '', base: 3 })
})

describe('a room whose water has no meter', () => {
  const person: PendingBill = { ...room, waterMode: 'person', waterPrice: 60_000, people: 2 }
  const noted = { ...person, saved: saved({ newWater: null }) }

  it('totals with the fixed water over the billed days, then rounds once', () => {
    const part = { ...noted, days: 15, monthDays: 31 }
    const bill = billOf(part, rowOf(part))
    // rent 1.500.000, electric 115 × 3.500, water 120.000 × 15/31 = 58.065, Rác 9.677
    expect(bill.water).toBe(58_065)
    expect(bill.total).toBe(1_970_000)
    expect(bill.used.water).toBeNull()
  })

  it('never sends a water reading, also not one left over from the meter', () => {
    const p = { ...person, saved: saved({ newWater: 25 }) }
    const row = rowOf(p, { e: '215', w: '30', fees: [], monthly: [] })
    expect(row.w).toBe('')
    expect(importRow(p, row).newWater).toBeNull()
    expect(sameAsSaved(p, rowOf(p))).toBe(true)
  })

  it('takes a changed number of people, and refuses one outside 1 to 99', () => {
    const d = { e: '215', w: '', fees: [], monthly: [], people: '3' }
    expect(billOf(noted, rowOf(noted, d)).water).toBe(180_000)
    expect(hasOwnForm(noted, rowOf(noted, d))).toBe(true)
    const bad = billOf(noted, rowOf(noted, { ...d, people: '100' }))
    expect([bad.total, bad.problem]).toEqual([null, 'Số người từ 1 đến 99.'])
  })
})

test.each(['', '0', '100'])('the + button on a number of people of "%s" gives 1', (typed) => {
  const p: PendingBill = { ...room, waterMode: 'person', waterPrice: 60_000, people: 2 }
  render(createElement(PendingForm, { p, prices: p, month: '2026-12', onSaved: async () => {} }))
  const people = screen.getByRole('spinbutton', { name: /số người/ })
  fireEvent.change(people, { target: { value: typed } })
  fireEvent.click(screen.getByRole('button', { name: 'Thêm một người' }))
  expect(people).toHaveValue(1)
})
