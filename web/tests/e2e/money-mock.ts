import { NO_CASH } from './no-cash'
import type { Page } from '@playwright/test'

// A small stateful server for the money screens: room 203 (Minh) owes November and December and holds a deposit.
const now = new Date()
const ym = (back: number) => {
  const d = new Date(now.getFullYear(), now.getMonth() - back, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}
export const thisMonth = ym(0)
export const lastMonth = ym(1)

export interface Pay {
  batchId: string
  amount: number
  paidOn: string
  method: string
}
// pending: this month is not billed yet, so a move-out makes a closing bill (no rent, so its total does not depend on
// today's date: 40 kWh and 5 m³ from the readings 140 -> 180 and 15 -> 20).
// movedOut: the tenant has left still owing. Invoices and debts keep their number (it is the person's own).
export async function mockServer(page: Page, { pending = false, movedOut = false } = {}) {
  const invoice = (id: number, month: string) => ({
    id,
    branchId: 1,
    roomId: 5,
    roomName: '203',
    month,
    tenantName: 'Minh',
    tenantId: 1,
    phone: '0901234567',
    rent: 2_200_000,
    oldElectric: 100,
    newElectric: 140,
    electricPrice: 3500,
    oldWater: 10,
    newWater: 15,
    waterPrice: 16000,
    fees: [],
    total: 2_420_000,
    payments: [] as Pay[],
    isLatest: id === 2,
    canDelete: false,
    closing: false,
    fromDate: null,
    toDate: null,
    days: 30,
    monthDays: 30
  })
  const invoices = pending ? [invoice(1, lastMonth)] : [invoice(1, lastMonth), invoice(2, thisMonth)]
  const paidOf = (i: (typeof invoices)[number]) => i.payments.reduce((a, p) => a + p.amount, 0)
  const view = (i: (typeof invoices)[number]) => ({
    ...i,
    paid: paidOf(i),
    paidAt: paidOf(i) >= i.total ? '2026-01-01T00:00:00Z' : null,
    oldDebt: invoices
      .filter((o) => o.month < i.month && paidOf(o) < o.total)
      .map((o) => ({ month: o.month, owed: o.total - paidOf(o) }))
  })
  const debts = () => {
    const owing = invoices.filter((i) => paidOf(i) < i.total)
    if (!owing.length) return []
    return [
      {
        roomId: 5,
        roomName: '203',
        branchId: 1,
        tenantName: 'Minh',
        tenantId: 1,
        partlyPaid: owing.some((i) => paidOf(i) > 0),
        phone: '0901234567',
        total: owing.reduce((a, i) => a + i.total - paidOf(i), 0),
        months: owing.map((i) => ({ invoiceId: i.id, month: i.month, owed: i.total - paidOf(i) }))
      }
    ]
  }
  const deposit = {
    id: 1,
    tenantName: 'Minh',
    tenantId: 1,
    amount: 3_000_000,
    receivedOn: '2026-01-05',
    settledOn: null as string | null,
    debtPart: 0,
    damagePart: 0,
    damageNote: null as string | null,
    refunded: 0
  }
  const person = {
    id: 1,
    branchId: 1,
    name: 'Minh',
    phone: '0901234567',
    idNumber: null,
    roomId: 5,
    roomName: '203',
    isMain: true
  }
  const room = {
    id: 5,
    branchId: 1,
    name: '203',
    floor: 2,
    monthlyRent: 2_200_000,
    initialElectric: 0,
    initialWater: 0,
    isActive: true,
    hasInvoices: true,
    fees: [],
    tenantName: 'Minh',
    phone: '0901234567',
    tenants: [{ id: 1, name: 'Minh', phone: '0901234567', isMain: true }],
    deposit
  }
  const sent: { method: string; path: string; body: Record<string, unknown> | null }[] = []
  // Everything under /api is answered here: nothing may reach the real server through the dev proxy.
  await page.route('**/api/**', (r) => {
    const req = r.request()
    const method = req.method()
    const url = new URL(req.url())
    const path = url.pathname.replace('/api', '')
    const body = method === 'GET' ? null : req.postDataJSON()
    if (method !== 'GET') sent.push({ method, path, body })
    // the debts the deposit may pay, as GET /rooms/{id}/deposit/debts lists them
    const unpaid = () =>
      invoices
        .filter((i) => paidOf(i) < i.total)
        .map((i) => ({
          invoiceId: i.id,
          month: i.month,
          tenantName: i.tenantName,
          tenantId: 1,
          owed: i.total - paidOf(i),
          own: true
        }))
    const settle = (damage: number, damageNote: string | null, invoiceIds: number[]) => {
      const owed = unpaid()
        .filter((d) => invoiceIds.includes(d.invoiceId))
        .reduce((a, d) => a + d.owed, 0)
      let part = Math.min(owed, deposit.amount - damage)
      Object.assign(deposit, {
        settledOn: '2026-12-22',
        damagePart: damage,
        damageNote,
        debtPart: part,
        refunded: deposit.amount - damage - part
      })
      for (const i of invoices.filter((x) => invoiceIds.includes(x.id))) {
        const take = Math.min(part, i.total - paidOf(i))
        if (take > 0) i.payments.push({ batchId: 'dep', amount: take, paidOn: '2026-12-22', method: 'deposit' })
        part -= take
      }
      return deposit
    }
    const json = () => {
      if (path === '/auth/status') return { needsSetup: false, userId: 1, username: 'chu' }
      if (path === '/branches') {
        return [{ id: 1, name: 'Nhà chính', address: null, position: 0, rooms: 1, latitude: null, longitude: null }]
      }
      if (path === '/settings') return { electricPrice: 3500, waterPrice: 16000 }
      if (path === '/settings/bank') return { bankBin: '970436', accountNo: '0123456789', accountName: 'CHU NHA' }
      if (path === '/debts') return debts()
      if (path === '/cashflow') return NO_CASH
      if (path === '/stats') return { collected: 0, outstanding: debts()[0]?.total ?? 0, series: [] }
      if (path === '/invoices') {
        const m = url.searchParams.get('month')
        const unbilled = pending && m === thisMonth && !invoices.some((i) => i.month === m)
        const next = {
          roomId: 5,
          roomName: '203',
          branchId: 1,
          tenantName: 'Minh',
          monthlyRent: 0,
          oldElectric: 140,
          oldWater: 15,
          electricPrice: 3500,
          waterPrice: 16000,
          fees: [],
          days: 30,
          monthDays: 30
        }
        return { invoices: invoices.filter((i) => i.month === m).map(view), pending: unbilled ? [next] : [] }
      }
      if (path === '/rooms') {
        return [movedOut ? { ...room, tenantName: null, phone: null, tenants: [], deposit: null } : room]
      }
      if (path === '/tenants') return [person]
      if (path === '/rooms/5/deposits') return [deposit]
      if (path === '/rooms/5/deposit/debts') return unpaid()
      if (path === '/rooms/5/payments') {
        let rest = body.amount as number
        for (const i of invoices) {
          const take = Math.min(rest, i.total - paidOf(i))
          if (take > 0) {
            i.payments.push({ batchId: body.batchId, amount: take, paidOn: body.paidOn, method: body.method })
          }
          rest -= take
        }
        return { batchId: body.batchId, invoices: [] }
      }
      if (path.startsWith('/payments/')) {
        const id = path.split('/')[2]
        for (const i of invoices) i.payments = i.payments.filter((p) => p.batchId !== id)
        return {}
      }
      if (path === '/rooms/5/move-out') {
        const bill = body.bill as { newElectric: number; newWater: number } | null
        let closingInvoiceId: number | null = null
        if (pending && bill) {
          const total = (bill.newElectric - 140) * 3500 + (bill.newWater - 15) * 16000
          invoices.push({ ...invoice(2, thisMonth), total, closing: true })
          closingInvoiceId = 2
        }
        const d = body.deposit as {
          damage: number
          damageNote: string | null
          invoiceIds: number[]
          includeClosing: boolean
        }
        const ids = d && [...d.invoiceIds, ...(d.includeClosing && closingInvoiceId ? [closingInvoiceId] : [])]
        return { tenants: [], closingInvoiceId, deposit: d ? settle(d.damage, d.damageNote, ids) : null }
      }
      if (path === '/tenants/1') {
        return {
          ...person,
          roomId: null,
          deposit: body.deposit ? settle(body.deposit.damage, body.deposit.damageNote, body.deposit.invoiceIds) : null
        }
      }
      return []
    }
    return r.fulfill({ json: json() })
  })
  return { sent, invoices }
}
