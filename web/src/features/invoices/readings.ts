import {
  byMeter,
  evaluate,
  MAX_MONEY,
  parseReading,
  parseWhole,
  prorate,
  readFees,
  readingTooLarge,
  roundTotal,
  scaleFees,
  usageWarning,
  waterFixed,
  type FeeRow
} from '@/lib/calc'
import { MAX_PEOPLE } from '@/lib/water'
import { feeText } from '@/components/FeeSwitches'
import { draftKey, drafts, type Draft } from './drafts'
import type { PendingBill, Prices, Repair } from './types'

// A room as the readings page and the room form hold it: what is typed, else what is saved.
export interface ReadingRowState {
  e: string
  w: string
  fees: FeeRow[]
  adding: { name: string; amount: string }
  monthly: Draft['monthly']
  days?: string
  people?: string
  base: number
}

const MIN_ONE_OFF = 1000 // same as the server, for saved and bulk-billed one-off fees
const MAX_ONE_OFFS = 20

export const versionOf = (p: PendingBill) => p.saved?.version ?? 0
// A water reading saved while the room had a meter says nothing now: the server ignores it too.
export const savedOf = (p: Pick<PendingBill, 'saved' | 'waterMode'>) =>
  p.saved && !byMeter(p.waterMode) ? { ...p.saved, newWater: null } : p.saved
export const headcount = (typed: string) => parseWhole(typed, MAX_PEOPLE) || null // 1 to 99
// No price at all entered yet. Where water is not billed only the electricity price is missing: `unpricedName` says so.
export const unpriced = (p: Prices) => p.electricPrice === 0 && p.waterPrice === 0
export const unpricedName = (p: Pick<Prices, 'waterMode'>) => (p.waterMode === 'none' ? 'điện' : 'điện nước')
const text = (n: number | null | undefined) => (n == null ? '' : String(n))
const savedFees = (p: PendingBill): FeeRow[] =>
  (p.saved?.fees ?? []).map((f) => ({ name: f.name, amount: String(f.amount) }))
export const filled = (f: FeeRow) => !!(f.name.trim() || f.amount.trim())
const extraOf = (row: ReadingRowState) => [...row.fees, row.adding].filter(filled)

export const roomOf = (p: PendingBill) => ({
  name: p.roomName,
  branchId: p.branchId,
  tenant: p.tenantName,
  tenantId: p.tenantId
})

// The only way to read a room's draft. One typed for a former tenant moves aside: it must never reach the new one's bill.
export function draftFor(month: string, p: PendingBill) {
  const key = draftKey(month, p.roomId)
  const d = drafts.get(key)
  if (!d?.room || d.room.tenantId === p.tenantId) return d
  drafts.delete(key)
  drafts.set(`${key}/${d.room.tenantId}`, d)
}

const half = (f: FeeRow) => filled(f) && !(f.name.trim() && f.amount.trim())

export function rowOf(p: PendingBill, d?: Draft): ReadingRowState {
  const row = {
    e: d?.e ?? text(p.saved?.newElectric),
    w: byMeter(p.waterMode) ? (d?.w ?? text(p.saved?.newWater)) : '',
    fees: d?.fees ?? savedFees(p),
    adding: d?.adding ?? { name: '', amount: '' },
    monthly: d?.monthly ?? [],
    days: d?.days,
    people: p.waterMode === 'person' ? d?.people : undefined,
    base: d?.base ?? versionOf(p)
  }
  // A half-filled fee left in the room form goes back into the boxes, where it can be finished.
  const i = row.fees.findIndex(half)
  if (i >= 0 && !filled(row.adding)) {
    row.adding = row.fees[i]
    row.fees = row.fees.filter((_, k) => k !== i)
  }
  // What matches the server needs no choosing, whatever version the typing started from.
  return sameAsSaved(p, row) ? { ...row, base: versionOf(p) } : row
}

export function sameAsSaved(p: PendingBill, row: ReadingRowState) {
  const fees = (list: FeeRow[]) => JSON.stringify(list.filter(filled).map((f) => [f.name, f.amount]))
  const saved = savedOf(p)
  return row.e === text(saved?.newElectric) && row.w === text(saved?.newWater) && fees(row.fees) === fees(savedFees(p))
}

// A draft is kept only while it says something the server does not know.
export function keepDraft(key: string, p: PendingBill, row: ReadingRowState) {
  const same = sameAsSaved(p, row)
  const adding = filled(row.adding) ? row.adding : undefined
  if (same && !adding && !row.monthly.length && row.days === undefined && row.people === undefined) {
    drafts.delete(key)
    return
  }
  drafts.set(key, { ...row, adding, room: roomOf(p), base: same ? versionOf(p) : row.base })
}

// Monthly fees, days or people changed in the room's own form: only that form can bill them.
export const hasOwnForm = (p: PendingBill, row: ReadingRowState) =>
  row.monthly.some((m) => p.fees.some((f) => f.name === m.name)) ||
  (row.days !== undefined && row.days !== String(p.days)) ||
  (row.people !== undefined && row.people !== String(p.people))

const usedOf = (typed: string, old: number) => {
  const v = parseReading(typed)
  return v == null ? null : Math.max(0, v - old)
}

// What a new invoice for the room comes to: the one formula, for the room form and the readings page.
// Days are counted back from the month end; rent and monthly fees are full-month amounts the server shares by days.
export function billFor(
  p: PendingBill,
  prices: Prices,
  x: {
    e: string
    w: string
    days: string
    people?: string // left out: who lives there now
    monthly: { name: string; amount: string }[]
    extra: FeeRow[]
    repairs: Repair[]
  }
) {
  const d = /^\d+$/.test(x.days.trim()) && Number(x.days) >= 1 && Number(x.days) <= p.days ? Number(x.days) : null
  const scaled = d == null ? [] : scaleFees(x.monthly, d, p.monthDays) // a line that rounds to 0 is dropped
  const rent = d == null ? 0 : prorate(p.monthlyRent, d, p.monthDays)
  const mode = prices.waterMode
  const metered = byMeter(mode)
  const people = mode === 'person' ? headcount(x.people ?? String(p.people)) : null
  const water = d == null ? 0 : waterFixed(mode ?? 'meter', prices.waterPrice, people, d, p.monthDays)
  const r =
    d == null
      ? { total: null, problem: `Số ngày từ 1 đến ${p.days}.` }
      : mode === 'person' && people == null
        ? { total: null, problem: `Số người từ 1 đến ${MAX_PEOPLE}.` }
        : evaluate(
            {
              oldElectric: p.oldElectric,
              oldWater: p.oldWater,
              electricPrice: prices.electricPrice,
              waterPrice: prices.waterPrice,
              waterMode: mode,
              waterFixed: water,
              rent
            },
            x.e,
            x.w,
            [...scaled, ...x.extra]
          )
  const sum = r.total == null ? null : r.total + x.repairs.reduce((a, y) => a + y.cost, 0)
  const total = sum == null ? null : roundTotal(sum)
  return {
    d,
    scaled,
    rent,
    water,
    people,
    total,
    rounding: sum == null ? 0 : total! - sum,
    problem: r.problem,
    used: { electric: usedOf(x.e, p.oldElectric), water: metered ? usedOf(x.w, p.oldWater) : null },
    warning: usageWarning(p.previous, usedOf(x.e, p.oldElectric), metered ? usedOf(x.w, p.oldWater) : null, d ?? p.days)
  }
}

export function feeProblem(rows: FeeRow[]) {
  if (rows.some((f) => !f.name.trim() || !f.amount.trim())) return 'Khoản phí cần đủ tên và số tiền.'
  if (rows.some((f) => (parseWhole(f.amount, MAX_MONEY) ?? 0) < MIN_ONE_OFF)) {
    return 'Mỗi khoản phí phụ từ 1.000 đ đến 1.000.000.000 đ.'
  }
  return rows.length > MAX_ONE_OFFS ? `Tối đa ${MAX_ONE_OFFS} khoản phí phụ.` : ''
}

// Why the row cannot be sent at all, '' when it can.
export function unsendable(row: ReadingRowState) {
  for (const t of [row.e, row.w]) {
    if (t.trim() && parseReading(t) == null) {
      return readingTooLarge(t) ? 'Số quá lớn: tối đa 99.999.999.' : 'Nhập số nguyên, không âm.'
    }
  }
  return feeProblem(extraOf(row))
}

export function billOf(p: PendingBill, row: ReadingRowState) {
  const monthly = p.fees.flatMap((f) => {
    const x = row.monthly.find((m) => m.name === f.name)
    return (x?.on ?? true) ? [{ name: f.name, amount: feeText({ ...f, on: true, text: x?.text ?? undefined }) }] : []
  })
  // A fee still being typed counts once it is whole.
  const adding = filled(row.adding) && !feeProblem([row.adding]) ? [row.adding] : []
  return billFor(p, p, {
    e: row.e,
    w: row.w,
    days: row.days ?? String(p.days),
    people: row.people,
    monthly,
    extra: [...row.fees.filter(filled), ...adding],
    repairs: p.incidents ?? [] // the server adds these by itself; the held ones it does not
  })
}

// What PUT /readings takes for the room. Only for a row with nothing unsendable.
export const payload = (row: ReadingRowState) => ({
  newElectric: parseReading(row.e),
  newWater: parseReading(row.w),
  fees: (readFees(extraOf(row)).fees ?? []).map(({ name, amount }) => ({ name, amount }))
})

// One row of POST /invoices/import. The server refuses it when the tenant or the saved reading is no longer this one.
export const importRow = (p: PendingBill, row: ReadingRowState) => ({
  roomId: p.roomId,
  tenantId: p.tenantId,
  readingVersion: row.base,
  oldElectric: p.oldElectric,
  oldWater: p.oldWater,
  ...payload(row),
  total: billOf(p, row).total
})
