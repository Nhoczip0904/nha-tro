// Pure functions, no DOM: shared by the screens and by the tests.
const pad = (n: number) => String(n).padStart(2, '0')

export interface Fee {
  name: string
  amount: number
  incidentId?: number | null // the repair this line charges; the server sends null when there is none
}
export interface FeeRow {
  name: string
  amount: string
  incidentId?: number | null
}
// How water is billed: by the meter, per person, a fixed sum per room, or not at all (part of the rent).
export type WaterMode = 'meter' | 'person' | 'room' | 'none'
export const byMeter = (mode: WaterMode | undefined) => !mode || mode === 'meter' // left out: by the meter
// What a bill is computed from; the server's invoice and the room's current numbers both fit.
export interface Charges {
  rent: number
  oldElectric: number
  newElectric: number
  electricPrice: number
  oldWater: number
  newWater: number
  waterPrice: number
  waterMode?: WaterMode // left out: by the meter
  waterFixed?: number // the water line when no meter counts it
  fees?: { name?: string; amount: number }[]
}
export interface PaidInvoice {
  total: number
  paid: number
}
export interface UsageInvoice extends PaidInvoice {
  month: string
  oldElectric: number
  newElectric: number
  oldWater: number
  newWater: number
  waterMode?: WaterMode
}
export interface PreviewRow {
  roomId: number
  status: string
  total: number | null
  oldElectric: number
  oldWater: number
  newElectric: number
  newWater: number | null // null: no meter counts this room's water
  waterMode?: WaterMode
  waterPeople?: number | null
  fees: Fee[]
}
export interface StateInvoice {
  id?: number
  roomId: number
  roomName: string
  tenantName: string | null
  phone?: string | null
  total: number
  paid: number
  paidAt?: string | null // the state only; what is owed is always total - paid
}
export interface PendingRoom {
  roomId: number
  roomName: string
  tenantName: string
  waterMode?: WaterMode
  saved?: { newElectric: number | null; newWater: number | null } | null // readings noted down, not billed
}
export interface RoomInfo {
  id: number
  branchId?: number
  name: string
  floor: number
  isActive: boolean
  tenantName?: string | null
  phone?: string | null
}

export function formatMoney(n: number) {
  const s = Math.abs(Math.trunc(n))
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.')
  return `${n < 0 ? '-' : ''}${s} đ`
}
export function formatMonth(m: string) {
  const [y, mo] = m.split('-')
  return `${mo}/${y}`
}
export function addMonth(m: string, delta: number) {
  const [y, mo] = m.split('-').map(Number)
  const i = y * 12 + (mo - 1) + delta
  return `${Math.floor(i / 12)}-${pad((i % 12) + 1)}`
}
export function currentMonth(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`
}
// Only the months up to this one can be read or billed; the server goes by its own clock and decides.
export const isFutureMonth = (m: string) => m > currentMonth()
export const futureText = (m: string) => `Chưa đến tháng ${formatMonth(m)} nên chưa ghi số hay lập hóa đơn được.`
// Same as Billing.RoundTotal: the one rounding of a new invoice, half up to 1,000 đ.
export const roundTotal = (sum: number) => Math.floor((sum + 500) / 1000) * 1000
// The sum of the lines, not rounded.
export function computeTotal(i: Charges) {
  return (
    i.rent +
    (i.newElectric - i.oldElectric) * i.electricPrice +
    (i.newWater - i.oldWater) * i.waterPrice +
    (i.waterFixed ?? 0) +
    (i.fees || []).reduce((a, f) => a + f.amount, 0)
  )
}
// Plain digits or correct thousands groups ("15.000"), else null. Anything else is refused, never guessed.
const wholeNumber = (text: string) => {
  const t = String(text).trim()
  return /^(\d+|[1-9]\d{0,2}(\.\d{3})+)$/.test(t) ? Number(t.replaceAll('.', '')) : null
}
export function parseWhole(text: string, max: number) {
  const n = wholeNumber(text)
  return n != null && n <= max ? n : null
}
export const MAX_MONEY = 1_000_000_000
export const MAX_READING = 99_999_999 // same caps as the server
export const parseReading = (text: string) => parseWhole(text, MAX_READING)
// Round axis: step is 1, 2 or 5 times a power of ten.
export function niceScale(max: number) {
  if (!(max > 0)) return { max: 1, ticks: [0, 1] }
  const raw = max / 4
  const mag = 10 ** Math.floor(Math.log10(raw))
  // Data are whole numbers, so a step below 1 would repeat ticks.
  const step = Math.max(1, [1, 2, 5, 10].map((k) => k * mag).find((s) => s >= raw) as number)
  const top = Math.ceil(max / step) * step
  const ticks: number[] = []
  for (let v = 0; v <= top + step / 2; v += step) ticks.push(Math.round(v))
  return { max: top, ticks }
}
// Rows as typed [{ name, amount }] -> fees for the server. Fully blank rows are ignored; a half-filled one is a problem.
export function readFees(rows: FeeRow[]): { fees: Fee[]; problem: null } | { fees: null; problem: string } {
  const used = rows.filter((r) => r.name.trim() || r.amount.trim())
  const fees = used.map((r) => ({
    name: r.name.trim(),
    amount: parseWhole(r.amount, MAX_MONEY),
    ...(r.incidentId != null && { incidentId: r.incidentId })
  }))
  return fees.every((f): f is typeof f & { amount: number } => !!f.name && f.amount != null && f.amount > 0)
    ? { fees, problem: null }
    : {
        fees: null,
        problem: 'Mỗi khoản phí cần có tên và số tiền là số nguyên từ 1, ví dụ 50000 hoặc 50.000.'
      }
}
export const readingTooLarge = (text: string) => (wholeNumber(text) ?? 0) > MAX_READING
// Money for a room tile: "467k", "3,5 tr", "3 tr".
export function formatTileMoney(v: number) {
  if (Math.round(v / 1000) < 1000) return `${Math.round(v / 1000)}k`
  return `${Number((v / 1e6).toFixed(1))
    .toString()
    .replace('.', ',')} tr`
}
// Axis label: "400 k" under a million, else millions with up to 2 decimals ("1,5 tr").
export function formatCompactMoney(v: number) {
  if (v === 0) return '0'
  if (v < 1000) return String(v)
  if (v < 1e6) {
    return `${Number((v / 1000).toFixed(1))
      .toString()
      .replace('.', ',')} k`
  }
  return `${Number((v / 1e6).toFixed(2))
    .toString()
    .replace('.', ',')} tr`
}
// Money in a few characters for a KPI sub-line: "400k", "475,6tr", "1,23 tỷ".
export function formatShortMoney(v: number) {
  const n = (x: number, d: number) => Number(x.toFixed(d)).toString().replace('.', ',')
  if (v >= 1e9) return `${n(v / 1e9, 2)} tỷ`
  if (v >= 1e6) return `${n(v / 1e6, 1)}tr`
  if (v >= 1e3) return `${n(v / 1e3, 0)}k`
  return String(v)
}
export const formatInt = (n: number) =>
  Math.round(n)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.')
export const MAX_FLOOR = 20 // same cap as the server
export const floorName = (n: number) => (n === 0 ? 'Trệt' : `Tầng ${n}`)
// A guess for new rooms only, the owner can change it: "P203" is floor 2, "P1203" floor 12, anything else the ground floor.
export function floorFromName(name: string) {
  const n = Number(name.trim().match(/(?:^|\D)(\d{1,2})\d{2}$/)?.[1] ?? 0)
  return n <= MAX_FLOOR ? n : 0
}
export function groupFloors<T extends { name: string; floor: number }>(rooms: T[]) {
  const floors = new Map<number, T[]>()
  for (const r of [...rooms].sort((a, b) => a.name.localeCompare(b.name, 'vi', { numeric: true }))) {
    const list = floors.get(r.floor) ?? []
    list.push(r)
    floors.set(r.floor, list)
  }
  return [...floors].sort(([a], [b]) => b - a).map(([floor, list]) => ({ floor, rooms: list }))
}
// The order the owner walks the house: lowest floor first, then by room name.
export const walkOrder = <T extends { name: string; floor: number }>(rooms: T[]): T[] =>
  groupFloors(rooms)
    .reverse()
    .flatMap((g) => g.rooms)
// Fees switched on for the room that this invoice does not charge (matched by name, like the fee switches).
export const missingFees = <C extends { name: string }, T extends { name: string }>(charged: C[], roomFees: T[]) =>
  roomFees.filter((f) => !charged.some((c) => c.name === f.name))
// Search as people type it: no accents, any letter case, every word somewhere in the texts.
const plain = (t: string) =>
  t
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replaceAll('đ', 'd')
export const matchesSearch = (query: string, ...texts: string[]) =>
  plain(query)
    .split(/\s+/)
    .every((w) => plain(texts.join(' ')).includes(w))
// Phone and ID numbers are typed with or without spaces and dots.
const bare = (t: string | null | undefined) => String(t ?? '').replace(/[ .]/g, '')
export const matchesNumber = (query: string, ...numbers: (string | null | undefined)[]) =>
  /^\d+$/.test(bare(query)) && numbers.some((n) => bare(n).includes(bare(query)))
// ID card number as the server reads it: spaces and dots dropped; '' -> null, 9 or 12 ASCII digits -> the digits, else undefined.
export function parseIdNumber(text: string) {
  const t = bare(text)
  if (t === '') return null
  return /^(\d{9}|\d{12})$/.test(t) ? t : undefined
}
// Local date as YYYY-MM-DD. toISOString() is UTC: before 7:00 in Vietnam it would give yesterday.
export const today = (d = new Date()) => `${currentMonth(d)}-${pad(d.getDate())}`
export const spellDate = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  return d ? `${d} tháng ${m} năm ${y}` : ''
}
export const formatDate = (iso: string | null | undefined) => (iso ? iso.split('-').reverse().join('/') : 'chưa rõ')
// One year of a room's invoices: usage, money, and what is still unpaid. Averages count only months with an invoice.
export function yearSummary(invoices: UsageInvoice[]) {
  const sum = (f: (i: UsageInvoice) => number) => invoices.reduce((a, i) => a + f(i), 0)
  const electric = sum((i) => i.newElectric - i.oldElectric)
  const water = sum((i) => i.newWater - i.oldWater)
  const months = new Set(invoices.map((i) => i.month)).size
  const metered = new Set(invoices.filter((i) => byMeter(i.waterMode)).map((i) => i.month)).size
  return {
    electric,
    water,
    total: sum((i) => i.total),
    owed: sum(owedOf),
    months,
    avgElectric: months ? Math.round(electric / months) : 0,
    avgWater: metered ? Math.round(water / metered) : 0
  }
}
export interface YearRow {
  month: string
  electric: number | null
  water: number | null
}
// Chart rows for the 12 months of a year; a month without an invoice is null (no bar).
export function yearRows(year: number | string, invoices: UsageInvoice[]): YearRow[] {
  return Array.from({ length: 12 }, (_, k) => {
    const month = `${year}-${pad(k + 1)}`
    const list = invoices.filter((x) => x.month === month) // a move-out month has two
    const sum = (f: (i: UsageInvoice) => number) => (list.length ? list.reduce((a, i) => a + f(i), 0) : null)
    return { month, electric: sum((i) => i.newElectric - i.oldElectric), water: sum((i) => i.newWater - i.oldWater) }
  })
}

// Preview rows from the server -> the three groups the owner sees, and the sum of what would be created.
export function splitPreview<T extends PreviewRow>(rows: T[]) {
  const by = (s: string) => rows.filter((r) => r.status === s)
  const ok = by('ok')
  return { errors: by('error'), ok, skipped: by('skipped'), total: ok.reduce((a, r) => a + (r.total ?? 0), 0) }
}
// Exactly what was previewed: the server rechecks every number and refuses a changed one.
export const importBody = (month: string, okRows: PreviewRow[]) => ({
  month,
  rows: okRows.map(({ roomId, oldElectric, oldWater, newElectric, newWater, fees, total }) => ({
    roomId,
    oldElectric,
    oldWater,
    newElectric,
    newWater,
    fees,
    total
  }))
})

export function billSummary(invoices: PaidInvoice[]) {
  const due = invoices.reduce((a, i) => a + i.total, 0)
  const collected = invoices.reduce((a, i) => a + i.paid, 0)
  return { collected, due, owed: due - collected }
}

// Same as Billing.Prorate on the server: a whole month is exact, else round half up to the đồng. For previews only; the server decides.
export const prorate = (amount: number, days: number, monthDays: number) =>
  days === monthDays ? amount : Math.floor((amount * days * 2 + monthDays) / (2 * monthDays))
// Same as Billing.WaterFixed: the water line that no meter counts, for the billed days.
export const waterFixed = (mode: WaterMode, price: number, people: number | null, days: number, monthDays: number) =>
  mode === 'person'
    ? prorate(price * (people ?? 0), days, monthDays)
    : mode === 'room'
      ? prorate(price, days, monthDays)
      : 0
// "15/31 ngày" for a part month, '' for a whole one.
export const daysText = (days: number, monthDays: number) => (days === monthDays ? '' : `${days}/${monthDays} ngày`)
// What stands where the m³ would, for a month no meter counts.
export const waterWords = (mode: WaterMode | undefined, people: number | null | undefined) =>
  mode === 'person' ? `${people ?? '?'} người` : mode === 'room' ? 'Cố định' : 'Không thu riêng'
// Beside "Nước" on a bill without water readings: the people, then the days of a part month.
export const waterHow = (i: {
  waterMode?: WaterMode
  waterPeople?: number | null
  waterPrice: number
  days: number
  monthDays: number
}) =>
  [
    i.waterMode === 'person' ? `${i.waterPeople} người×${formatInt(i.waterPrice)}` : '',
    i.days < i.monthDays ? `(${daysText(i.days, i.monthDays)})` : ''
  ].filter(Boolean)
// "dd/MM" of an ISO date (yyyy-MM-dd).
export const shortDate = (iso: string) => iso.split('-').reverse().slice(0, 2).join('/')

export interface RoomState {
  id: number
  name: string
  who: string | null | undefined
  phone: string | null | undefined
  state: 'owe' | 'todo' | 'paid' | 'none' | 'vacant'
  amount?: number
  pending?: true
  noted?: true // still to bill, both readings saved
  floor: number
  branchId?: number
}
export const isNoted = (p: PendingRoom) =>
  p.saved?.newElectric != null && (!byMeter(p.waterMode) || p.saved.newWater != null)
// Every room of the month with its one state: owe (any invoice unpaid) > todo (still to bill) > paid; none/vacant without invoices.
export function roomStates(invoices: StateInvoice[], pending: PendingRoom[], rooms: RoomInfo[]): RoomState[] {
  const byId = new Map(rooms.map((r) => [r.id, r]))
  const ids = new Set([...invoices, ...pending].map((x) => x.roomId))
  const names = (list: StateInvoice[]) => [...new Set(list.map((i) => i.tenantName))].join(', ')
  const billed = [...ids].map((id) => {
    const mine = invoices.filter((i) => i.roomId === id)
    const p = pending.find((x) => x.roomId === id)
    const unpaid = mine.filter((i) => !i.paidAt)
    const shown = unpaid.length ? unpaid : mine // the phone goes with the name shown
    const phone = unpaid.length || (mine.length && !p) ? shown.at(-1)!.phone : byId.get(id)?.phone
    const room = { id, name: (mine[0] ?? p).roomName, phone, ...(p && { pending: true as const }) } // pending: still to bill, even when the tile shows owe
    if (unpaid.length) {
      return { ...room, who: names(unpaid), amount: unpaid.reduce((a, i) => a + owedOf(i), 0), state: 'owe' as const }
    }
    if (p) return { ...room, who: p.tenantName, state: 'todo' as const, ...(isNoted(p) && { noted: true as const }) }
    return { ...room, who: names(mine), amount: mine.reduce((a, i) => a + i.total, 0), state: 'paid' as const }
  })
  return [
    ...billed,
    ...rooms
      .filter((r) => r.isActive && !ids.has(r.id))
      .map((r) => ({
        id: r.id,
        name: r.name,
        who: r.tenantName,
        phone: r.phone,
        state: r.tenantName ? ('none' as const) : ('vacant' as const)
      }))
  ].map((r) => ({ ...r, floor: byId.get(r.id)?.floor ?? 0, branchId: byId.get(r.id)?.branchId }))
}

// Returns the total, or a Vietnamese problem text, or null while a field is still empty.
export function evaluate(
  base: Omit<Charges, 'newElectric' | 'newWater' | 'fees'>,
  eText: string,
  wText: string,
  feeRows: FeeRow[]
): { total: number | null; problem: string | null } {
  const ne = parseReading(eText)
  const metered = byMeter(base.waterMode)
  const w = metered ? wText : String(base.oldWater) // no meter: whatever was typed for water does not count
  const nw = parseReading(w)
  if (!eText.trim() || !w.trim()) return { total: null, problem: null }
  if (readingTooLarge(eText) || readingTooLarge(w)) {
    return { total: null, problem: 'Số quá lớn: tối đa 99.999.999.' }
  }
  if (ne == null || nw == null) return { total: null, problem: 'Nhập số nguyên, không âm.' }
  if (ne < base.oldElectric || nw < base.oldWater) return { total: null, problem: 'Số mới không được nhỏ hơn số cũ.' }
  const read = readFees(feeRows)
  if (read.fees === null) return { total: null, problem: read.problem }
  return { total: computeTotal({ ...base, newElectric: ne, newWater: nw, fees: read.fees }), problem: null }
}

// What a room used on one invoice.
export interface Usage {
  electric: number
  water: number | null // null: that month was not by the meter
  days: number
}
const LEAST_MORE = { electric: 30, water: 5 } // kWh, m³: below this a doubling is normal
const wholeMonth = (days: number) => days >= 28

// A reading that is many times last month: a slip of the finger, or a leak. Null when there is nothing to say.
export function usageWarning(
  prev: Usage | null | undefined,
  electric: number | null,
  water: number | null,
  days: number
): { line: string; short: string; meter: 'electric' | 'water' } | null {
  if (!prev || prev.days < 7) return null // a few days say little about a month
  const share = (d: number) => (wholeMonth(d) ? 1 : d / 30)
  const whole = wholeMonth(days) && wholeMonth(prev.days)
  const over = (['electric', 'water'] as const).flatMap((meter) => {
    const now = meter === 'electric' ? electric : water
    const was = prev[meter]
    if (now == null || was == null) return []
    const usual = (was * share(days)) / share(prev.days)
    if (now < 2 * usual || now - usual < LEAST_MORE[meter]) return []
    const name = meter === 'electric' ? 'Điện' : 'Nước'
    const times = Math.round((now / usual) * 10) / 10
    return [
      {
        meter,
        text: usual ? `${name} gấp ${String(times).replace('.', ',')} lần` : `${name} tăng vọt so với`,
        amounts: `${formatInt(was)} → ${formatInt(now)} ${meter === 'electric' ? 'kWh' : 'm³'}`
      }
    ]
  })
  if (!over.length) return null
  const short = `${over.map((x, i) => (i ? x.text.toLowerCase() : x.text)).join(', ')} tháng trước`
  const line = !whole ? `${short}, tính theo ngày` : over.length > 1 ? short : `${short} (${over[0].amounts})`
  return { line, short, meter: over[0].meter }
}

// Monthly fee rows as typed -> their share of days. Only a fee that rounds to 0 is dropped; a typed 0 stays for readFees to refuse.
export const scaleFees = <T extends FeeRow>(rows: T[], days: number, monthDays: number): T[] =>
  rows.flatMap((r) => {
    const n = parseWhole(r.amount, MAX_MONEY)
    if (n == null) return [r]
    const share = prorate(n, days, monthDays)
    return n > 0 && share === 0 ? [] : [{ ...r, amount: String(share) }]
  })

// Money still owed on one invoice. A partly paid one has no paidAt yet, so never read it from paidAt.
export const owedOf = (i: PaidInvoice) => i.total - i.paid
// What a slip and its QR ask for: the rest of this invoice plus what earlier months still owe.
export const amountDue = (i: PaidInvoice & { oldDebt: { month: string; owed: number }[] }) =>
  owedOf(i) + i.oldDebt.reduce((a, o) => a + o.owed, 0)
export const lastPaidOn = (payments: { paidOn: string }[]) =>
  payments
    .map((p) => p.paidOn)
    .sort()
    .at(-1) ?? null
// Where a collection goes: oldest first, in the order the server gives the months. For the preview only.
export function allocate(months: { month: string; owed: number }[], amount: number) {
  let rest = amount
  return months.flatMap(({ month, owed }) => {
    const take = Math.min(rest, owed)
    if (take <= 0) return []
    rest -= take
    return [{ month, take, left: owed - take }]
  })
}
// Same order as the server: damage is kept first, then the debt, the rest is handed back.
export function settleDeposit(amount: number, damage: number, debt: number) {
  const free = Math.max(0, amount - damage)
  const debtPart = Math.min(debt, free)
  return { debtPart, refunded: free - debtPart, short: debt - debtPart }
}
// "tháng 11 và tháng 12"; a month of another year than `now` (yyyy-MM) says its year.
export function monthsText(months: string[], now: string) {
  const words = [...new Set(months)].map((m) => {
    const [y, mo] = m.split('-')
    return `tháng ${Number(mo)}${y === now.slice(0, 4) ? '' : `/${y}`}`
  })
  return words.length < 2 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} và ${words.at(-1)}`
}
// A random v4 uuid. Not crypto.randomUUID: a phone opening the app over plain http does not have it.
export function newBatchId() {
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}
