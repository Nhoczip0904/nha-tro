import type { Fee, RoomInfo, Usage, WaterMode } from '@/lib/calc'
import type { RoomWithTenants } from '@/features/tenants/types'

export interface Invoice {
  rounding?: number | null // the 'Làm tròn' line; null on invoices from before the total was rounded
  id: number
  version: number
  branchId: number
  roomId: number
  roomName: string
  month: string
  tenantName: string
  phone: string | null
  rent: number
  oldElectric: number
  newElectric: number
  electricPrice: number
  oldWater: number
  newWater: number
  waterPrice: number
  waterMode?: WaterMode // left out: by the meter
  waterPeople?: number | null // only with 'person'
  waterFixed?: number // the water line when no meter counts it, for the billed days
  fees: Fee[]
  total: number
  paidAt: string | null
  isLatest: boolean
  canDelete: boolean
  closing: boolean
  fromDate: string | null
  toDate: string | null
  days: number
  monthDays: number
  paid: number
  payments: Payment[]
  oldDebt: { month: string; owed: number }[] // earlier unpaid invoices of the same room and tenant
  tenantId?: number | null
  previous?: Usage | null // what the invoice before used; null when that was not last month
  sentAt?: string | null // when the owner marked the slip as sent
}
export interface Payment {
  batchId: string // one collection, maybe over several months
  amount: number
  paidOn: string
  method: 'cash' | 'bank' | 'deposit'
}
export const METHOD = { cash: 'Tiền mặt', bank: 'Chuyển khoản', deposit: 'Trừ tiền cọc' } as const

// One person in one room, every month still owed, oldest first (GET /debts).
export interface Debt {
  roomId: number
  roomName: string
  branchId: number
  tenantName: string
  tenantId?: number | null
  partlyPaid?: boolean
  phone: string | null
  total: number
  months: { invoiceId: number; month: string; owed: number }[]
}
// Two people of one room may share a name: the id tells them apart when the server sends it.
export const debtKey = (d: { roomId: number; tenantName: string; tenantId?: number | null }) =>
  `${d.roomId}/${d.tenantId ?? d.tenantName}`

// Rent and fees are full-month amounts; days of monthDays is what a new invoice bills.
export interface PendingBill {
  branchId: number
  electricPrice: number // the prices of the room's own branch
  waterPrice: number // by waterMode: per m³, per person or per room
  waterMode?: WaterMode // left out: by the meter
  people?: number // who live there now: what 'person' bills unless changed
  roomId: number
  roomName: string
  tenantName: string
  tenantId: number | null // the person the room's next invoice is for
  monthlyRent: number
  oldElectric: number
  oldWater: number
  fees: Fee[]
  days: number
  monthDays: number
  incidents?: Repair[] // repairs the server adds to the invoice by itself
  heldIncidents?: HeldRepair[] // repairs it adds only when asked for
  previous?: Usage | null
  saved?: SavedReading | null // noted down, not billed yet
}
// version is opaque: send it back unchanged with the next save.
export interface SavedReading {
  newElectric: number | null
  newWater: number | null
  fees: Fee[]
  version: number
}
// A repair the tenant pays, not billed yet.
export interface Repair {
  id: number
  title: string
  cost: number
  reportedOn: string
}
export interface HeldRepair extends Repair {
  reason: string
}

export interface Prices {
  electricPrice: number
  waterPrice: number
  waterMode?: WaterMode // left out: by the meter
}
export interface FeeType extends Fee {
  id: number
}
export interface BillRoom extends RoomInfo {
  version: number
  fees: Fee[]
  tenantName: string | null
  tenants: RoomWithTenants['tenants']
}

export interface MonthData {
  settings: Prices // the prices of the branch on screen
  invoices: Invoice[]
  pending: PendingBill[]
  types: Record<number, FeeType[]> // fee types by branch
  rooms: BillRoom[]
}

// A room's deposit (GET /rooms/{id}/deposits, newest first). Open while settledOn is null.
export interface Deposit {
  id: number
  version: number
  tenantId?: number | null
  tenantName: string
  amount: number
  receivedOn: string
  settledOn: string | null
  debtPart: number
  damagePart: number
  damageNote: string | null
  refunded: number
}

// An unpaid bill of the room, offered to the deposit (GET /rooms/{id}/deposit/debts). own: the holder's, ticked beforehand.
export interface DepositDebt {
  invoiceId: number
  month: string
  tenantName: string
  tenantId: number | null
  owed: number
  own: boolean
}
