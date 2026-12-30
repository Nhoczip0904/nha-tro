import { describe, expect, it } from 'vitest'
import { crc16 } from '@/lib/vietqr'
import { invoiceQr } from './qr'
import type { Invoice } from './types'

const bank = { bankBin: '970436', accountNo: '0123456789', accountName: 'NGUYEN VAN A' }
const inv = (o: Partial<Invoice> = {}) =>
  ({
    roomName: 'P304',
    month: '2026-12',
    total: 3_000_000,
    paid: 0,
    oldDebt: [],
    paidAt: null,
    closing: false,
    ...o
  }) as Invoice

describe('invoiceQr', () => {
  it('asks for the rest of this invoice plus the old debt', () => {
    const q = invoiceQr(inv({ paid: 1_000_000, oldDebt: [{ month: '2026-11', owed: 500_000 }] }), bank)!
    expect(q.payload).toContain('54072500000')
  })
  it('asks for the old debt of a paid invoice', () => {
    const q = invoiceQr(inv({ paid: 3_000_000, oldDebt: [{ month: '2026-11', owed: 500_000 }] }), bank)!
    expect(q.payload).toContain('5406500000')
  })
  it('carries the invoice total, note and bank line', () => {
    const q = invoiceQr(inv(), bank)!
    expect(q.payload).toContain('54073000000')
    expect(q.note).toBe('P304 T12 2026')
    expect(q.line).toBe('Vietcombank · 0123456789 · NGUYEN VAN A')
    expect(crc16(q.payload.slice(0, -4))).toBe(q.payload.slice(-4))
  })
  it('two invoices of one room each get their own amount and TP', () => {
    const a = invoiceQr(inv({ total: 1_500_000, closing: true }), bank)!
    const b = invoiceQr(inv({ total: 1_700_000 }), bank)!
    expect(a.payload).toContain('54071500000')
    expect(a.note).toBe('P304 T12 2026 TP')
    expect(b.payload).toContain('54071700000')
    expect(b.note).toBe('P304 T12 2026')
  })
  it('none (no throw) when the stored account is malformed', () => {
    expect(invoiceQr(inv(), { ...bank, accountNo: '12ab' })).toBeNull()
    expect(invoiceQr(inv(), { ...bank, bankBin: '97' })).toBeNull()
    expect(invoiceQr(inv({ total: 1.5 }), bank)).toBeNull()
  })
  it('none when paid, zero total, or no account', () => {
    expect(invoiceQr(inv({ paid: 3_000_000, paidAt: '2026-12-05T00:00:00Z' }), bank)).toBeNull()
    expect(invoiceQr(inv({ total: 0 }), bank)).toBeNull()
    expect(invoiceQr(inv(), { bankBin: null, accountNo: null, accountName: null })).toBeNull()
    expect(invoiceQr(inv(), undefined)).toBeNull()
  })
})
