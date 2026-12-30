export type ExpenseKind = 'rent' | 'water' | 'internet' | 'wage' | 'repair' | 'other'

// In form order. Electricity is not here: it is the power company's bill.
export const KIND_LABEL: Record<ExpenseKind, string> = {
  rent: 'Thuê nhà',
  water: 'Tiền nước',
  internet: 'Internet',
  wage: 'Lương',
  repair: 'Sửa chữa',
  other: 'Khác'
}

export interface CashItem {
  source: 'expense' | 'power' | 'repair'
  id: number | null // the expense or the repair; null for the power bill
  roomId: number | null // of a repair
  branchId: number | null // null: shared by several branches
  kind: ExpenseKind | null // of an expense
  name: string // "Thuê nhà", "Tiền điện", "Sửa ống nước (P102)"; an "other" expense is called by its note
  date: string | null // yyyy-MM-dd in the asked month; null for the power bill
  amount: number
  repeats: boolean
  note: string | null
  version: number | null // of an expense
}

export interface CashPoint {
  month: string // yyyy-MM
  collected: number
  spent: number
  profit: number
}

export interface CashBranch {
  id: number
  name: string
  collected: number
  spent: number
  profit: number
  powerMissing: boolean
}

export interface CashflowData {
  month: string
  collected: number // paid invoices of the month + depositKept
  depositKept: number
  outstanding: number
  spent: number
  profit: number
  powerMissing: boolean
  powerMissingBefore: boolean // the same of the month before, so its profit is too high to compare with
  items: CashItem[] // of the branch; for every branch together only the shared ones. Biggest first.
  series: CashPoint[] // 12 months ending with the asked one
  branches: CashBranch[] | null // null when one branch was asked for
}
