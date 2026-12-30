import { addMonths, contractLeft, contractNotice, repairText } from './care'

describe('addMonths', () => {
  it('clamps to the end of a shorter month', () => {
    expect(addMonths('2026-08-31', 6)).toBe('2027-02-28')
    expect(addMonths('2027-08-31', 6)).toBe('2028-02-29')
    expect(addMonths('2028-02-29', 12)).toBe('2029-02-28')
  })
  it('keeps the day otherwise', () => {
    expect(addMonths('2026-12-22', 6)).toBe('2027-06-22')
    expect(addMonths('2027-01-03', 12)).toBe('2028-01-03')
  })
})

describe('contractNotice', () => {
  const on = (to: string) => contractNotice(to, '2026-12-22')
  it('speaks from 30 days before the end', () => {
    expect(on('2027-01-03')).toBe('Hợp đồng còn 12 ngày, hết 03/01/2027')
    expect(on('2027-01-21')).toBe('Hợp đồng còn 30 ngày, hết 21/01/2027')
    expect(on('2027-01-22')).toBeNull()
  })
  it('says today and how long ago', () => {
    expect(on('2026-12-22')).toBe('Hợp đồng hết hạn hôm nay')
    expect(on('2026-12-19')).toBe('Hợp đồng hết hạn 3 ngày trước')
  })
})

describe('contractLeft', () => {
  const on = (to: string) => contractLeft(to, '2026-12-22')
  it('counts down, then up', () => {
    expect(on('2027-02-23')).toBe('Còn 63 ngày. Tổng quan nhắc trước 30 ngày.')
    expect(on('2027-01-03')).toBe('Còn 12 ngày.')
    expect(on('2026-12-22')).toBe('Hết hạn hôm nay.')
    expect(on('2026-12-19')).toBe('Hết hạn 3 ngày trước.')
  })
})

describe('repairText', () => {
  const base = { reportedOn: '2026-12-18', fixedOn: null, invoiceMonth: null, chargeTenant: true }
  it('says reported or fixed, and the invoice that holds it', () => {
    expect(repairText(base, '2026-12-22')).toBe('Báo 18/12, chưa sửa, khách trả')
    expect(repairText({ ...base, chargeTenant: false }, '2026-12-22')).toBe('Báo 18/12, chưa sửa, chủ trả')
    expect(repairText({ ...base, fixedOn: '2026-12-02', invoiceMonth: '2026-11' }, '2026-12-22')).toBe(
      'Đã sửa 02/12, đã vào hóa đơn tháng 11, khách trả'
    )
  })
  it('adds the year when it is not this one', () => {
    expect(repairText({ ...base, invoiceMonth: '2025-12' }, '2027-01-02')).toBe(
      'Báo 18/12/2026, chưa sửa, đã vào hóa đơn tháng 12/2025, khách trả'
    )
  })
})
