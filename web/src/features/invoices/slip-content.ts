// What a slip says: one source for the printed slip and the picture, so they and the QR cannot disagree.
import {
  amountDue,
  byMeter,
  daysText,
  formatDate,
  formatInt,
  formatMonth,
  lastPaidOn,
  shortDate,
  waterHow
} from '@/lib/calc'
import type { Branch } from '@/lib/branch-store'
import { bankOf, invoiceQr, type Banks } from './qr'
import type { Invoice } from './types'

export interface SlipLine {
  label: string
  detail?: string
  amount: number
  strong?: boolean
}
export type SlipContent = ReturnType<typeof slipContent>

// branch: only with several branches.
export function slipContent(inv: Invoice, bank: Banks, branch?: Branch) {
  const due = amountDue(inv)
  const paidOn = lastPaidOn(inv.payments)
  // Money already taken or owed from before: the slip then asks for what is left, not for this month's total.
  const adjusted = due > 0 && (inv.paid > 0 || inv.oldDebt.length > 0)
  const used = (label: string, unit: string, from: number, to: number, price: number): SlipLine => ({
    label,
    detail: `${formatInt(from)}–${formatInt(to)}: ${formatInt(to - from)}${unit}×${formatInt(price)}`,
    amount: (to - from) * price
  })
  const span = inv.fromDate && inv.toDate ? `, ${shortDate(inv.fromDate)}–${shortDate(inv.toDate)}` : ''
  const water: SlipLine[] = byMeter(inv.waterMode)
    ? [used('Nước', 'm³', inv.oldWater, inv.newWater, inv.waterPrice)]
    : inv.waterMode === 'none'
      ? []
      : [{ label: 'Nước', detail: waterHow(inv).join(' ') || undefined, amount: inv.waterFixed ?? 0 }]
  const lines: SlipLine[] = [
    {
      label: 'Tiền phòng',
      detail: inv.days < inv.monthDays ? `(${daysText(inv.days, inv.monthDays)}${span})` : undefined,
      amount: inv.rent
    },
    used('Điện', 'kWh', inv.oldElectric, inv.newElectric, inv.electricPrice),
    ...water,
    ...inv.fees.map((f) => ({ label: f.name, amount: f.amount })),
    ...(inv.rounding ? [{ label: 'Làm tròn', amount: inv.rounding }] : []),
    ...(adjusted
      ? [
          { label: 'Cộng tháng này', amount: inv.total, strong: true },
          ...(inv.paid > 0 ? [{ label: 'Đã trả', amount: -inv.paid }] : []),
          ...inv.oldDebt.map((o) => ({ label: `Nợ cũ tháng ${formatMonth(o.month)}`, amount: o.owed }))
        ]
      : [])
  ]
  return {
    branch: branch && { name: branch.name, address: branch.address },
    room: inv.roomName,
    title: `${inv.closing ? 'Hóa đơn trả phòng' : 'Tiền phòng'} ${formatMonth(inv.month)}`,
    who: inv.tenantName,
    state: due <= 0 ? `Đã thu${paidOn ? ` ${formatDate(paidOn)}` : ''}` : 'Chưa thanh toán',
    lines,
    totalLabel: adjusted ? 'Còn phải trả' : 'Tổng cộng',
    total: adjusted ? due : inv.total,
    qr: invoiceQr(inv, bankOf(bank, inv))
  }
}
