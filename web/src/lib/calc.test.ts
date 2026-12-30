import { test } from 'vitest'
import assert from 'node:assert/strict'
import {
  addMonth,
  billSummary,
  computeTotal,
  currentMonth,
  daysText,
  floorFromName,
  floorName,
  formatCompactMoney,
  formatTileMoney,
  formatDate,
  formatMoney,
  formatMonth,
  groupFloors,
  importBody,
  matchesNumber,
  matchesSearch,
  missingFees,
  niceScale,
  parseIdNumber,
  parseReading,
  parseWhole,
  prorate,
  waterFixed,
  roundTotal,
  isFutureMonth,
  readFees,
  readingTooLarge,
  roomStates,
  evaluate,
  isNoted,
  waterHow,
  waterWords,
  scaleFees,
  shortDate,
  spellDate,
  splitPreview,
  today,
  yearRows,
  yearSummary,
  usageWarning,
  walkOrder
} from './calc'

test('formatMoney uses dot separators and đ', () => {
  assert.equal(formatMoney(1250000), '1.250.000 đ')
  assert.equal(formatMoney(0), '0 đ')
  assert.equal(formatMoney(999), '999 đ')
  assert.equal(formatMoney(-1500), '-1.500 đ')
})
test('formatMonth', () => {
  assert.equal(formatMonth('2026-12'), '12/2026')
  assert.equal(formatMonth('2026-01'), '01/2026')
})
test('addMonth crosses year boundaries', () => {
  assert.equal(addMonth('2026-12', 1), '2027-01')
  assert.equal(addMonth('2026-01', -1), '2025-12')
  assert.equal(addMonth('2026-05', -12), '2025-05')
})
test('currentMonth', () => {
  assert.equal(currentMonth(new Date(2026, 11, 17)), '2026-12')
  assert.equal(currentMonth(new Date(2026, 0, 1)), '2026-01')
})
test('water without a meter is a share of the month, rounded once', () => {
  assert.equal(waterFixed('person', 60_000, 2, 30, 30), 120_000)
  assert.equal(waterFixed('person', 60_000, 2, 15, 30), 60_000)
  assert.equal(waterFixed('person', 50_001, 3, 16, 31), 77_421)
  assert.equal(waterFixed('room', 100_000, null, 15, 30), 50_000)
  assert.equal(waterFixed('none', 0, null, 30, 30), 0)
  assert.equal(waterFixed('meter', 15_000, null, 30, 30), 0)
})
test('computeTotal takes fixed water instead of the readings', () => {
  const base = {
    rent: 1000,
    oldElectric: 0,
    newElectric: 0,
    electricPrice: 0,
    oldWater: 5,
    newWater: 5,
    waterPrice: 60
  }
  assert.equal(computeTotal({ ...base, waterMode: 'person', waterFixed: 120 }), 1120)
  assert.equal(computeTotal({ ...base, newWater: 7 }), 1120)
})
test('computeTotal follows the contract formula', () => {
  const t = computeTotal({
    rent: 2000000,
    oldElectric: 100,
    newElectric: 150,
    electricPrice: 3500,
    oldWater: 10,
    newWater: 14,
    waterPrice: 15000,
    fees: [{ amount: 50000 }]
  })
  assert.equal(t, 2000000 + 50 * 3500 + 4 * 15000 + 50000)
})
test('parseReading', () => {
  assert.equal(parseReading('150'), 150)
  assert.equal(parseReading(' 12 '), 12)
  assert.equal(parseReading(''), null)
  assert.equal(parseReading('1.5'), null)
  assert.equal(parseReading('-3'), null)
  assert.equal(parseReading('abc'), null)
  assert.equal(parseReading('100000000'), null)
})
test('niceScale gives round ticks covering max', () => {
  assert.deepEqual(niceScale(0), { max: 1, ticks: [0, 1] })
  const s = niceScale(8300000)
  assert.ok(s.max >= 8300000)
  assert.equal(s.ticks[0], 0)
  assert.equal(s.ticks.at(-1), s.max)
  assert.ok(s.ticks.length >= 3 && s.ticks.length <= 7)
  assert.deepEqual(niceScale(37).ticks, [0, 10, 20, 30, 40])
})

test('formatCompactMoney is distinct and true for small and large amounts', () => {
  assert.equal(formatCompactMoney(0), '0')
  assert.equal(formatCompactMoney(400000), '400 k')
  assert.equal(formatCompactMoney(500000), '500 k')
  assert.equal(formatCompactMoney(1000000), '1 tr')
  assert.equal(formatCompactMoney(1500000), '1,5 tr')
  assert.equal(formatCompactMoney(1050000), '1,05 tr')
  assert.equal(formatCompactMoney(20000000), '20 tr')
})
test('formatTileMoney: thousands as k, millions with at most one decimal', () => {
  assert.equal(formatTileMoney(467000), '467k')
  assert.equal(formatTileMoney(999000), '999k')
  assert.equal(formatTileMoney(1000000), '1 tr')
  assert.equal(formatTileMoney(3000000), '3 tr')
  assert.equal(formatTileMoney(3480000), '3,5 tr')
  assert.equal(formatTileMoney(3100000), '3,1 tr')
  assert.equal(formatTileMoney(999500), '1 tr') // rounds into millions, never "1000k"
  assert.equal(formatTileMoney(1050000), '1,1 tr')
})
test('money axis labels never repeat', () => {
  for (const max of [1, 7, 400000, 1200000, 8300000, 15000000, 99000000]) {
    const labels = niceScale(max).ticks.map(formatCompactMoney)
    assert.equal(new Set(labels).size, labels.length, `max ${max}: ${labels}`)
  }
})
test('niceScale ticks are unique integers for tiny maxima', () => {
  for (const max of [1, 2, 3, 7]) {
    const { ticks } = niceScale(max)
    assert.equal(new Set(ticks).size, ticks.length, `max ${max}: ${ticks}`)
    assert.ok(ticks.every(Number.isInteger))
    assert.ok(ticks.at(-1)! >= max)
  }
  assert.deepEqual(niceScale(2).ticks, [0, 1, 2])
})
test('readingTooLarge', () => {
  assert.equal(readingTooLarge('99999999'), false)
  assert.equal(readingTooLarge('100000000'), true)
  assert.equal(readingTooLarge('abc'), false)
})

test('missingFees lists the room fees an invoice does not charge', () => {
  const wifi = { name: 'Wifi', amount: 100000 }
  const bike = { name: 'Gửi xe', amount: 120000 }
  assert.deepEqual(missingFees([], [wifi, bike]), [wifi, bike])
  assert.deepEqual(
    missingFees(
      [
        { name: 'Wifi', amount: 80000 },
        { name: 'Sửa khóa', amount: 1 }
      ],
      [wifi, bike]
    ),
    [bike]
  )
  assert.deepEqual(missingFees([wifi], []), [])
})

test('parseWhole reads Vietnamese thousands dots and refuses anything ambiguous', () => {
  const cap = 1_000_000_000
  assert.equal(parseWhole('15.000', cap), 15000)
  assert.equal(parseWhole('2.000.000', cap), 2000000)
  assert.equal(parseWhole(' 3500 ', cap), 3500)
  assert.equal(parseWhole('0', cap), 0)
  for (const bad of ['', '15.00', '1.5', '15,000', '0.500', '1.0000', '-5', '1e3', 'abc', '1.000.000.001']) {
    assert.equal(parseWhole(bad, cap), null, bad)
  }
})
test('readings accept thousands dots too', () => {
  assert.equal(parseReading('12.345'), 12345)
  assert.equal(readingTooLarge('100.000.000'), true)
})

test('extra fees are optional, added to the total, and half-filled rows are refused', () => {
  assert.deepEqual(readFees([]), { fees: [], problem: null })
  assert.deepEqual(readFees([{ name: ' ', amount: '' }]).fees, [])
  assert.deepEqual(readFees([{ name: ' Gửi xe ', amount: '50.000' }]).fees, [{ name: 'Gửi xe', amount: 50000 }])
  for (const r of [
    { name: 'Gửi xe', amount: '' },
    { name: '', amount: '5000' },
    { name: 'a', amount: '0' },
    { name: 'a', amount: '5.00' }
  ]) {
    assert.equal(readFees([r]).fees, null)
    assert.ok(readFees([r]).problem)
  }
  const base = { rent: 100, oldElectric: 0, newElectric: 0, electricPrice: 1, oldWater: 0, newWater: 0, waterPrice: 1 }
  assert.equal(computeTotal(base), 100)
  assert.equal(
    computeTotal({
      ...base,
      fees: [
        { name: 'a', amount: 5 },
        { name: 'b', amount: 7 }
      ]
    }),
    112
  )
})

test('rooms are grouped by floor, top floor first, in natural name order', () => {
  const names = (g: ReturnType<typeof groupFloors>) => g.map((f) => [f.floor, f.rooms.map((r) => r.name)])
  assert.deepEqual(
    names(
      groupFloors([
        { name: 'Phòng 10', floor: 0 },
        { name: 'P201', floor: 2 },
        { name: 'Phòng 2', floor: 0 },
        { name: 'X', floor: 12 }
      ])
    ),
    [
      [12, ['X']],
      [2, ['P201']],
      [0, ['Phòng 2', 'Phòng 10']]
    ]
  )
  assert.deepEqual(groupFloors([]), [])
})

test('the floor suggested for a new room follows its name', () => {
  assert.deepEqual(
    ['P203', '101', 'P1203', '01', 'Bếp', 'P9901', '123456', ' A302 '].map(floorFromName),
    [2, 1, 12, 0, 0, 0, 0, 3]
  )
  assert.deepEqual([0, 3].map(floorName), ['Trệt', 'Tầng 3'])
})
test('matchesSearch ignores accents, case and word order', () => {
  const hit = (q: string) => matchesSearch(q, 'P01', 'Đỗ Hưng Thịnh')
  for (const q of ['', 'p01', 'thinh', 'THỊNH', 'do hung', 'thịnh p01', '01']) assert.ok(hit(q), q)
  for (const q of ['p02', 'lan', 'thinh p02']) assert.ok(!hit(q), q)
})

test('parseIdNumber: empty is null, 9 or 12 digits pass, spaces and dots dropped, the rest undefined', () => {
  assert.equal(parseIdNumber(''), null)
  assert.equal(parseIdNumber('  . '), null)
  assert.equal(parseIdNumber('079 123 456 789'), '079123456789')
  assert.equal(parseIdNumber('079.123.456.789'), '079123456789')
  assert.equal(parseIdNumber('123456789'), '123456789')
  for (const bad of [
    '12345678',
    '1234567890',
    '12345678901',
    '1234567890123',
    '07912345678a',
    '-79123456789',
    '079,123,456,789',
    '０７９１２３４５６７８９'
  ]) {
    assert.equal(parseIdNumber(bad), undefined, bad)
  }
})

test('matchesNumber ignores spaces and dots on both sides', () => {
  assert.equal(matchesNumber('001.099.000.001', null, '001099000001'), true)
  assert.equal(matchesNumber('0901234567', '0901 234 567'), true)
  assert.equal(matchesNumber('0901 235', '0901 234 567'), false)
  assert.equal(matchesNumber('12', '0901', '2345'), false, 'never across two numbers')
  assert.equal(matchesNumber('lan', '0901'), false)
  assert.equal(matchesNumber('', '0901'), false)
})

test('today is the local date, not UTC', () => {
  assert.equal(today(new Date(2026, 2, 1, 0, 30)), '2026-03-01')
  assert.equal(today(new Date(2026, 11, 31, 23, 59)), '2026-12-31')
  assert.equal(today(new Date(2026, 0, 5)), '2026-01-05')
})
test('formatDate', () => {
  assert.equal(formatDate('2026-03-01'), '01/03/2026')
  assert.equal(formatDate(null), 'chưa rõ')
})
const inv = (month: string, e: number, w: number, total: number, paid?: boolean) => ({
  month,
  oldElectric: 100,
  newElectric: 100 + e,
  oldWater: 10,
  newWater: 10 + w,
  total,
  paid: paid ? total : 0
})
test('yearSummary sums, averages and counts what is owed', () => {
  const s = yearSummary([
    inv('2026-01', 180, 10, 1000, true),
    inv('2026-02', 190, 11, 2000, false),
    inv('2026-03', 645, 40, 500, false)
  ])
  assert.deepEqual(s, { electric: 1015, water: 61, total: 3500, owed: 2500, months: 3, avgElectric: 338, avgWater: 20 })
})
test('yearSummary of nothing is zero', () => {
  assert.deepEqual(yearSummary([]), {
    electric: 0,
    water: 0,
    total: 0,
    owed: 0,
    months: 0,
    avgElectric: 0,
    avgWater: 0
  })
})
test('yearRows has 12 months, gaps are null', () => {
  const rows = yearRows(2026, [inv('2026-03', 182, 11, 1)])
  assert.equal(rows.length, 12)
  assert.deepEqual(rows[0], { month: '2026-01', electric: null, water: null })
  assert.deepEqual(rows[2], { month: '2026-03', electric: 182, water: 11 })
})

test('spellDate names the month, because some browsers show month/day', () => {
  assert.equal(spellDate('2026-08-01'), '1 tháng 8 năm 2026')
  assert.equal(spellDate(''), '')
})

const row = (status: string, id: number, total: number | null = null, extra = {}) => ({
  roomId: id,
  roomName: `P${id}`,
  status,
  total,
  oldElectric: 10,
  oldWater: 1,
  newElectric: 20,
  newWater: 3,
  fees: [],
  ...extra
})
test('splitPreview groups rows by status and sums only the ok ones', () => {
  const rows = [row('ok', 1, 1000), row('error', 2, null, { error: 'x' }), row('skipped', 3), row('ok', 4, 2500)]
  const r = splitPreview(rows)
  assert.deepEqual(
    r.ok.map((x) => x.roomId),
    [1, 4]
  )
  assert.deepEqual(
    r.errors.map((x) => x.roomId),
    [2]
  )
  assert.deepEqual(
    r.skipped.map((x) => x.roomId),
    [3]
  )
  assert.equal(r.total, 3500)
  assert.deepEqual(splitPreview([]), { errors: [], ok: [], skipped: [], total: 0 })
})
test('importBody sends exactly the previewed fields of the ok rows', () => {
  const ok = row('ok', 7, 1234, { fees: [{ name: 'Sửa khóa', amount: 50000 }], tenantName: 'A', rent: 5 })
  assert.deepEqual(importBody('2026-12', [ok]), {
    month: '2026-12',
    rows: [
      {
        roomId: 7,
        oldElectric: 10,
        oldWater: 1,
        newElectric: 20,
        newWater: 3,
        fees: [{ name: 'Sửa khóa', amount: 50000 }],
        total: 1234
      }
    ]
  })
})

test('billSummary splits collected and owed', () => {
  assert.deepEqual(
    billSummary([
      { total: 300, paid: 300 },
      { total: 500, paid: 0 }
    ]),
    { collected: 300, due: 800, owed: 500 }
  )
  assert.deepEqual(billSummary([]), { collected: 0, due: 0, owed: 0 })
})

test('prorate mirrors the server: whole month exact, else half up to the đồng', () => {
  assert.equal(prorate(3_100_000, 31, 31), 3_100_000)
  assert.equal(prorate(1_234_567, 31, 31), 1_234_567)
  assert.equal(prorate(3_100_000, 15, 31), 1_500_000)
  assert.equal(prorate(2_500_000, 7, 31), 564_516)
  assert.equal(prorate(100_000, 7, 31), 22_581)
  assert.equal(prorate(1, 1, 2), 1) // half up
  assert.equal(prorate(1, 1, 3), 0)
  assert.equal(prorate(0, 5, 31), 0)
})
test('a total is rounded once, half up to 1.000, as on the server', () => {
  assert.equal(roundTotal(564_516 + 22_581 + 140_000 + 160_000), 887_000)
  assert.equal(roundTotal(499), 0)
  assert.equal(roundTotal(500), 1000)
})
test('a month after the current one cannot be billed until it comes', () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 25))
  assert.equal(isFutureMonth('2026-12'), false)
  assert.equal(isFutureMonth('2027-01'), true)
  vi.setSystemTime(new Date(2027, 0, 1))
  assert.equal(isFutureMonth('2027-01'), false)
  vi.useRealTimers()
})
test('daysText and shortDate', () => {
  assert.equal(daysText(15, 31), '15/31 ngày')
  assert.equal(daysText(31, 31), '')
  assert.equal(shortDate('2026-12-15'), '15/12')
})
test('roomStates: one tile per room, owe beats todo beats paid', () => {
  const rooms = [1, 2, 3, 4, 5].map((id) => ({
    id,
    name: `P${id}`,
    floor: 0,
    isActive: true,
    tenantName: id === 5 ? null : `T${id}`
  }))
  const i = (id: number, roomId: number, total: number, paid: boolean, tenantName = `T${roomId}`) => ({
    id,
    roomId,
    roomName: `P${roomId}`,
    tenantName,
    total,
    paid: paid ? total : 0,
    paidAt: paid ? 'x' : null
  })
  const all = roomStates(
    [
      i(1, 1, 100, true, 'Cu'),
      i(2, 1, 50, false, 'Moi'),
      i(3, 2, 70, true, 'Cu'),
      i(4, 2, 30, true, 'Moi'),
      i(5, 3, 80, true, 'Cu')
    ],
    [{ roomId: 3, roomName: 'P3', tenantName: 'Moi' }],
    rooms
  )
  assert.equal(all.length, 5)
  assert.deepEqual(
    all.find((r) => r.id === 1),
    { id: 1, name: 'P1', phone: undefined, who: 'Moi', amount: 50, state: 'owe', floor: 0, branchId: undefined }
  )
  assert.equal(all.find((r) => r.id === 2)!.amount, 100)
  assert.equal(all.find((r) => r.id === 2)!.state, 'paid')
  assert.deepEqual([all.find((r) => r.id === 3)!.state, all.find((r) => r.id === 3)!.who], ['todo', 'Moi'])
  assert.equal(all.find((r) => r.id === 4)!.state, 'none')
  assert.equal(all.find((r) => r.id === 5)!.state, 'vacant')
})
test('yearRows adds up two invoices of one month', () => {
  const rows = yearRows(2026, [inv('2026-03', 10, 1, 1), inv('2026-03', 5, 2, 1)])
  assert.deepEqual(rows[2], { month: '2026-03', electric: 15, water: 3 })
})

test('scaleFees drops only a fee that rounds to 0, a typed 0 is left for validation', () => {
  const rows = [
    { name: 'Rác', amount: '30.000' },
    { name: 'Nhỏ', amount: '500' },
    { name: 'Không', amount: '0' },
    { name: 'Sai', amount: 'abc' },
    { name: 'Tí', amount: '1' }
  ]
  assert.deepEqual(scaleFees(rows, 15, 31), [
    { name: 'Rác', amount: '14516' },
    { name: 'Nhỏ', amount: '242' },
    { name: 'Không', amount: '0' },
    { name: 'Sai', amount: 'abc' }
  ])
  assert.deepEqual(
    scaleFees(rows, 31, 31).map((r) => r.amount),
    ['30000', '500', '0', 'abc', '1']
  )
})
test('roomStates: noted only for a room to bill with both readings saved', () => {
  const p = (roomId: number, saved?: { newElectric: number | null; newWater: number | null } | null) => ({
    roomId,
    roomName: `P${roomId}`,
    tenantName: 'An',
    saved
  })
  const owes = { roomId: 5, roomName: 'P5', tenantName: 'An', total: 100, paid: 0 }
  const all = roomStates(
    [owes],
    [
      p(1, { newElectric: 0, newWater: 0 }), // a reading of 0 is a reading
      p(2, { newElectric: 1, newWater: null }),
      p(3, null),
      p(4),
      p(5, { newElectric: 1, newWater: 1 })
    ],
    []
  )
  expect(all.filter((r) => r.noted).map((r) => r.id)).toEqual([1])
})

test('roomStates marks a room that is both owing and pending', () => {
  const all = roomStates(
    [{ id: 1, roomId: 1, roomName: 'P1', tenantName: 'A', total: 5, paid: 0, paidAt: null }],
    [{ roomId: 1, roomName: 'P1', tenantName: 'B' }],
    [{ id: 1, name: 'P1', floor: 0, isActive: true }]
  )
  assert.deepEqual([all[0].state, all[0].pending], ['owe', true])
})
test('roomStates: a room whose first invoice is the closing one shows that invoice name with its own phone, not the new main phone', () => {
  const rooms = [{ id: 1, name: 'P1', floor: 0, isActive: true, tenantName: 'B', phone: '222' }]
  const closing = { id: 1, roomId: 1, roomName: 'P1', tenantName: 'A', phone: null, total: 5, paid: 0, paidAt: null }
  const all = roomStates([closing], [], rooms)
  assert.deepEqual([all[0].who, all[0].phone], ['A', null])
  const todo = roomStates(
    [{ ...closing, paid: 5, paidAt: 'x' }],
    [{ roomId: 1, roomName: 'P1', tenantName: 'B' }],
    rooms
  )
  assert.deepEqual([todo[0].who, todo[0].phone], ['B', '222'])
})

describe('usageWarning', () => {
  const prev = { electric: 95, water: 4, days: 30 }
  const line = (e: number | null, w: number | null, days = 31, p: typeof prev | null = prev) =>
    usageWarning(p, e, w, days)?.line ?? null

  it('names the meter, how many times and both amounts', () => {
    expect(usageWarning(prev, 480, 5, 31)).toEqual({
      line: 'Điện gấp 5,1 lần tháng trước (95 → 480 kWh)',
      short: 'Điện gấp 5,1 lần tháng trước',
      meter: 'electric'
    })
    expect(line(95, 12)).toBe('Nước gấp 3 lần tháng trước (4 → 12 m³)')
  })
  it('both meters share one line, without the amounts', () => {
    expect(line(475, 12)).toBe('Điện gấp 5 lần, nước gấp 3 lần tháng trước')
  })
  it('needs both twice the usage and a real difference', () => {
    expect(line(189, 4)).toBeNull() // under twice
    expect(line(190, 4)).toBe('Điện gấp 2 lần tháng trước (95 → 190 kWh)')
    expect(line(34, 4, 31, { ...prev, electric: 5 })).toBeNull() // 29 kWh more
    expect(line(35, 4, 31, { ...prev, electric: 5 })).toBe('Điện gấp 7 lần tháng trước (5 → 35 kWh)')
    expect(line(95, 8)).toBeNull() // 4 m³ more
    expect(line(95, 9)).toBe('Nước gấp 2,3 lần tháng trước (4 → 9 m³)')
  })
  it('nothing used last month', () => {
    expect(line(30, 0, 31, { ...prev, electric: 0 })).toBe('Điện tăng vọt so với tháng trước (0 → 30 kWh)')
  })
  it('compares by day when either is not a whole month', () => {
    expect(line(150, 4, 31, { ...prev, electric: 50, days: 10 })).toBeNull()
    expect(line(450, 4, 31, { ...prev, electric: 50, days: 10 })).toBe('Điện gấp 3 lần tháng trước, tính theo ngày')
    expect(line(95, 2, 10)).toBe('Điện gấp 3 lần tháng trước, tính theo ngày')
  })
  it('stays quiet without a reading, without last month, or when that was only a few days', () => {
    expect(line(null, null)).toBeNull()
    expect(line(480, 5, 31, null)).toBeNull()
    expect(line(480, 5, 31, { ...prev, days: 6 })).toBeNull()
  })
})

test('walkOrder: lowest floor first, rooms by number', () => {
  const r = (name: string, floor: number) => ({ name, floor })
  const names = walkOrder([r('201', 2), r('110', 1), r('12', 0), r('102', 1)]).map((x) => x.name)
  assert.deepEqual(names, ['12', '102', '110', '201'])
})

describe('water without a meter', () => {
  const base = { rent: 1000, oldElectric: 0, electricPrice: 10, oldWater: 5, waterPrice: 60 }
  const person = { ...base, waterMode: 'person' as const, waterFixed: 120 }

  it('needs only the electric reading', () => {
    expect(evaluate(person, '10', '', [])).toEqual({ total: 1220, problem: null })
    expect(evaluate(person, '10', 'abc', [])).toEqual({ total: 1220, problem: null })
    expect(evaluate(person, '', '', [])).toEqual({ total: null, problem: null })
    expect(evaluate(base, '10', '', [])).toEqual({ total: null, problem: null })
  })
  it('counts as noted with the electric reading alone', () => {
    const p = { roomId: 1, roomName: 'P1', tenantName: 'An', saved: { newElectric: 5, newWater: null } }
    expect(isNoted(p)).toBe(false)
    expect(isNoted({ ...p, waterMode: 'meter' })).toBe(false)
    expect(isNoted({ ...p, waterMode: 'none' })).toBe(true)
  })
  it('never warns about water when last month was not by the meter', () => {
    expect(usageWarning({ electric: 95, water: null, days: 30 }, 96, 40, 30)).toBeNull()
  })
  it('averages the m³ over the months by the meter only', () => {
    const bill = (month: string, water: number, waterMode?: 'person') => ({
      month,
      oldElectric: 0,
      newElectric: 10,
      oldWater: 0,
      newWater: water,
      total: 1,
      paid: 1,
      waterMode
    })
    const s = yearSummary([bill('2026-01', 8), bill('2026-02', 0, 'person'), bill('2026-03', 4)])
    expect([s.water, s.avgWater, s.months, s.avgElectric]).toEqual([12, 6, 3, 10])
  })
  it('has words for where the m³ stood, and a detail for the bill', () => {
    expect(waterWords('person', 2)).toBe('2 người')
    expect(waterWords('room', null)).toBe('Cố định')
    expect(waterWords('none', null)).toBe('Không thu riêng')
    const i = { waterPrice: 60_000, waterPeople: 2, days: 30, monthDays: 30 }
    expect(waterHow({ ...i, waterMode: 'person' })).toEqual(['2 người×60.000'])
    expect(waterHow({ ...i, waterMode: 'person', days: 15 })).toEqual(['2 người×60.000', '(15/30 ngày)'])
    expect(waterHow({ ...i, waterMode: 'room' })).toEqual([])
    expect(waterHow({ ...i, waterMode: 'room', days: 15 })).toEqual(['(15/30 ngày)'])
  })
})
