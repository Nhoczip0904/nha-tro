import { describe, expect, it } from 'vitest'
import { crc16, transferNote, vietqrPayload } from './vietqr'

// Samples published in the README of npm `vietnam-qr-pay` (https://www.npmjs.com/package/vietnam-qr-pay, read 2026-12-19).
const SAMPLE_NOTE =
  '00020101021238530010A0000007270123000697041601092576788590208QRIBFTTA530370454051000058' +
  '02VN62150811Chuyen tien630453E6'
const SAMPLE_NO_AMOUNT = '00020101021138530010A0000007270123000697041601092576788590208QRIBFTTA53037045802VN6304AE9F'

describe('crc16', () => {
  it('matches the CRC-16/CCITT-FALSE check value', () => expect(crc16('123456789')).toBe('29B1'))
  it('matches published VietQR payloads', () => {
    for (const s of [SAMPLE_NOTE, SAMPLE_NO_AMOUNT]) expect(crc16(s.slice(0, -4))).toBe(s.slice(-4))
  })
  it('pads to 4 uppercase hex digits', () => expect(crc16('')).toBe('FFFF'))
})

describe('vietqrPayload', () => {
  it('rebuilds the published sample exactly (amount 10 000, note)', () => {
    expect(vietqrPayload({ bin: '970416', account: '257678859', amount: 10000, note: 'Chuyen tien' })).toBe(SAMPLE_NOTE)
  })
  it('puts amount and note in, ends with a valid CRC', () => {
    const p = vietqrPayload({ bin: '970436', account: '0123456789', amount: 3_110_000, note: 'P304 T12 2026' })
    expect(p).toContain('010212')
    expect(p).toContain('0010A000000727')
    expect(p).toContain('QRIBFTTA')
    expect(p).toContain('54073110000')
    expect(p).toContain('62170813P304 T12 2026')
    expect(crc16(p.slice(0, -4))).toBe(p.slice(-4))
  })
  it.each([0, -5, 1.5, NaN])('refuses amount %s', (amount) => {
    expect(() => vietqrPayload({ bin: '970436', account: '0123456789', amount, note: 'x' })).toThrow()
  })
  it('refuses a bad bin, account or note', () => {
    const ok = { bin: '970436', account: '0123456789', amount: 1000, note: 'P1 T01 2026' }
    expect(() => vietqrPayload({ ...ok, bin: '9704' })).toThrow()
    expect(() => vietqrPayload({ ...ok, account: '12ab' })).toThrow()
    expect(() => vietqrPayload({ ...ok, note: 'Phòng' })).toThrow()
  })
})

describe('transferNote', () => {
  it('formats room, month and year', () => expect(transferNote('304', '2026-12', false)).toBe('P304 T12 2026'))
  it('adds TP for a closing invoice', () => expect(transferNote('304', '2026-12', true)).toBe('P304 T12 2026 TP'))
  it('does not double the P of a room already named P304', () =>
    expect(transferNote('P304', '2026-12', false)).toBe('P304 T12 2026'))
  it('strips accents and odd characters', () => {
    const n = transferNote('Phòng 3A-ĐN', '2026-01', false)
    expect(n).toBe('PPHONG 3ADN T01 2026')
    expect(n).toMatch(/^[A-Z0-9 ]+$/)
  })
  it('never exceeds 25 chars and keeps the month, year and TP', () => {
    const n = transferNote('Phòng rất dài tên 1234567890', '2026-12', true)
    expect(n.length).toBeLessThanOrEqual(25)
    expect(n.endsWith(' T12 2026 TP')).toBe(true)
    expect(n).toMatch(/^[A-Z0-9 ]+$/)
  })
  it('works for an empty or all-symbol room name', () =>
    expect(transferNote('---', '2026-12', false)).toBe('P T12 2026'))
})
