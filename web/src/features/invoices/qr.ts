import { bankByBin } from '@/lib/banks'
import { amountDue } from '@/lib/calc'
import { transferNote, vietqrPayload } from '@/lib/vietqr'
import type { Invoice } from './types'

// What GET /settings/bank answers; nulls while the owner has not filled it in.
export interface BankAccount {
  bankBin: string | null
  accountNo: string | null
  accountName: string | null
}
// One account per branch: a slip must never carry another branch's account.
export const bankKey = (branchId: number) => ['bank', branchId] as const
// One account for everything on screen (one branch), or a lookup by the invoice's branch ("Tất cả").
export type Banks = BankAccount | null | undefined | ((branchId: number | undefined) => BankAccount | null | undefined)
export const bankOf = (banks: Banks, inv: { branchId?: number }) =>
  typeof banks === 'function' ? banks(inv.branchId) : banks
// Printing before the account is known would silently drop the QR: pending disables print, error says so.
export type BankStatus = 'pending' | 'error' | 'success'
export const BANK_ERROR = 'Không tải được tài khoản, phiếu sẽ không có QR.'

// The QR of one invoice, or null: only while something is owed (this month or earlier), and only once the account is set.
export function invoiceQr(inv: Invoice, bank: BankAccount | null | undefined) {
  const amount = amountDue(inv)
  if (amount <= 0 || !bank?.bankBin || !bank.accountNo) return null
  try {
    const note = transferNote(inv.roomName, inv.month, inv.closing)
    const payload = vietqrPayload({ bin: bank.bankBin, account: bank.accountNo, amount, note })
    const b = bankByBin(bank.bankBin)
    return { payload, note, line: [b?.shortName, bank.accountNo, bank.accountName].filter(Boolean).join(' · ') }
  } catch {
    return null // a bad stored value must not break the slip or the panel: no QR instead
  }
}
