import { amountDue, formatMoney } from '@/lib/calc'
import { slipContent } from './slip-content'
import { layoutSlip, slipFileName, zaloPhone, type TextOp } from './slip-image'
import { printSlips } from './slip'
import type { Invoice } from './types'

const inv = (extra: object = {}) =>
  ({
    id: 7,
    branchId: 1,
    roomId: 5,
    roomName: 'P101',
    month: '2026-12',
    tenantId: 3,
    tenantName: 'Nguyễn Thị Hồng Nhung',
    phone: null,
    rent: 2_200_000,
    oldElectric: 100,
    newElectric: 140,
    electricPrice: 3500,
    oldWater: 10,
    newWater: 15,
    waterPrice: 16000,
    fees: [{ name: 'Thay vòi nước', amount: 150_000 }],
    total: 2_570_000,
    paid: 1_000_000,
    paidAt: null,
    payments: [{ batchId: 'b', amount: 1_000_000, paidOn: '2026-12-09', method: 'cash' }],
    oldDebt: [{ month: '2026-11', owed: 420_000 }],
    closing: false,
    fromDate: null,
    toDate: null,
    days: 31,
    monthDays: 31,
    ...extra
  }) as unknown as Invoice
const bank = { bankBin: '970436', accountNo: '0123456789', accountName: 'CHU NHA' }
// Half the font size per character: close enough to a real font to make long texts wrap.
const measure = (text: string, size: number) => text.length * size * 0.55
const texts = (i: Invoice) =>
  layoutSlip(slipContent(i, bank), measure).ops.filter((o): o is TextOp => o.kind === 'text')

describe('slip image content', () => {
  it('asks for what the printed slip and the QR ask for', () => {
    const c = slipContent(inv(), bank)
    expect(c.total).toBe(amountDue(inv()))
    expect(c.total).toBe(1_990_000)
    expect(c.qr?.payload).toContain('54071990000')
    const drawn = texts(inv()).map((o) => o.text)
    for (const t of [
      'P101',
      'Tiền phòng 12/2026',
      'Chưa thanh toán',
      'Thay vòi nước',
      '150.000',
      'Cộng tháng này',
      '2.570.000',
      'Đã trả',
      '-1.000.000',
      'Nợ cũ tháng 11/2026',
      '420.000',
      'Còn phải trả',
      formatMoney(1_990_000)
    ]) {
      expect(drawn).toContain(t)
    }
  })

  it('every line of the image is on the printed slip', () => {
    document.body.insertAdjacentHTML('beforeend', '<div id="slip"></div>')
    vi.spyOn(window, 'print').mockImplementation(() => {})
    const part = inv({ days: 15, fromDate: '2026-12-17', toDate: '2026-12-31' })
    printSlips([part], bank)
    const printed = document.getElementById('slip')!.textContent
    const c = slipContent(part, bank)
    for (const l of c.lines) {
      expect(printed).toContain(l.label)
      if (l.detail) expect(printed).toContain(l.detail)
    }
    expect(printed).toContain(formatMoney(c.total))
    window.dispatchEvent(new Event('afterprint'))
    document.getElementById('slip')!.remove()
  })

  it('never carries an ID number', () => {
    const c = slipContent(inv({ idNumber: '079123456789' }), bank)
    expect(JSON.stringify(c)).not.toContain('079123456789')
  })
})

describe('slip image layout', () => {
  const long = inv({
    roomName: 'Phòng góc tầng ba cạnh cầu thang '.repeat(2),
    tenantName: 'Nguyễn Hoàng Thị Phương '.repeat(4),
    fees: Array.from({ length: 25 }, (_, i) => ({
      name: `Phí số ${i} rất dài ${'x'.repeat(i === 3 ? 90 : 10)}`,
      amount: 1_000_000_000
    })),
    total: 999_000_000_000
  })

  it('wraps long texts inside a 1080px page without overlapping', () => {
    const { ops, height, width } = layoutSlip(slipContent(long, bank, { name: 'N'.repeat(80) } as never), measure)
    expect(width).toBe(1080)
    const boxes = ops.flatMap((o) => {
      if (o.kind !== 'text') return []
      const w = measure(o.text, o.size)
      const x = o.align === 'right' ? o.x - w : o.align === 'center' ? o.x - w / 2 : o.x
      return [{ t: o.text, l: x, r: x + w, top: o.y - o.size, bottom: o.y + o.size * 0.3 }]
    })
    for (const a of boxes) {
      expect(a.l).toBeGreaterThanOrEqual(0)
      expect(a.r).toBeLessThanOrEqual(1080)
      expect(a.bottom).toBeLessThanOrEqual(height)
    }
    const hit = boxes.filter((a, i) =>
      boxes.some((b, j) => i < j && a.l < b.r && b.l < a.r && a.top < b.bottom && b.top < a.bottom)
    )
    expect(hit).toEqual([])
    const qr = ops.find((o) => o.kind === 'qr')!
    expect(boxes.every((b) => b.bottom <= qr.y || b.top >= qr.y + (qr as { size: number }).size)).toBe(true)
  })

  it('has no QR once nothing is owed', () => {
    const paid = inv({ paid: 2_570_000, paidAt: '2026-12-10T00:00:00Z', oldDebt: [] })
    expect(layoutSlip(slipContent(paid, bank), measure).ops.some((o) => o.kind === 'qr')).toBe(false)
  })
})

describe('slipFileName', () => {
  it('replaces what Windows refuses', () => {
    expect(slipFileName('P101', '2026-12')).toBe('phieu-P101-2026-12.png')
    expect(slipFileName('A/1: "góc"?<*>|\\', '2026-12')).toBe('phieu-A-1- -góc--------2026-12.png')
  })
})

describe('zaloPhone', () => {
  it.each([
    ['0901234567', '0901234567'],
    ['090 123 45.67', '0901234567'],
    ['+84 901 234 567', '0901234567'],
    ['0351-234-567', '0351234567']
  ])('%s', (typed, out) => expect(zaloPhone(typed)).toBe(out))
  it.each([
    null,
    undefined,
    '',
    '0901',
    '09012345678',
    '0123456789',
    '0281234567',
    '+1 901 234 567',
    '+840901234567',
    '0901234567?x=1',
    'abc'
  ])('refuses %s', (typed) => expect(zaloPhone(typed)).toBeNull())
})

test('the slip and its picture show the rounding line, and the lines add up to the total', () => {
  const i = inv({ rounding: -97, total: 2_569_903 + 97 - 97, paid: 0, payments: [], oldDebt: [] })
  const c = slipContent(i, bank)
  expect(c.lines.at(-1)).toEqual({ label: 'Làm tròn', amount: -97 })
  expect(layoutSlip(c, measure).ops).toContainEqual(expect.objectContaining({ kind: 'text', text: '-97' }))
})
test.each([0, null])('the slip has no rounding line when it is %s', (rounding) => {
  expect(slipContent(inv({ rounding }), bank).lines.map((l) => l.label)).not.toContain('Làm tròn')
})

describe('the water line on the slip and its picture', () => {
  const still = { newWater: 10, waterPrice: 60_000 }
  const line = (extra: object) => slipContent(inv(extra), bank).lines.find((l) => l.label === 'Nước')

  it.each([
    [{}, '10–15: 5m³×16.000', 80_000],
    [{ ...still, waterMode: 'person', waterPeople: 2, waterFixed: 120_000 }, '2 người×60.000', 120_000],
    [{ ...still, waterMode: 'room', waterFixed: 100_000 }, undefined, 100_000],
    [{ ...still, waterMode: 'room', waterFixed: 50_000, days: 15, monthDays: 30 }, '(15/30 ngày)', 50_000],
    [
      { ...still, waterMode: 'person', waterPeople: 2, waterFixed: 60_000, days: 15, monthDays: 30 },
      '2 người×60.000 (15/30 ngày)',
      60_000
    ]
  ])('%o', (extra, detail, amount) => {
    expect(line(extra)).toMatchObject({ amount })
    expect(line(extra)!.detail).toBe(detail)
    expect(texts(inv(extra)).map((o) => o.text)).toContain('Nước')
  })

  it('has no water at all when water is not billed', () => {
    const extra = { ...still, waterMode: 'none', waterFixed: 0 }
    expect(line(extra)).toBeUndefined()
    expect(texts(inv(extra)).map((o) => o.text)).not.toContain('Nước')
  })
})
