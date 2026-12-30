import type { WaterMode } from '@/lib/calc'

export interface RoomRow {
  id: number
  branchId: number
  version: number // sent back with an edit: the server refuses one older than the record
  name: string
  floor: number
  monthlyRent: number
  initialElectric: number
  initialWater: number
  waterMode?: WaterMode | null // null: as the branch
  waterPrice?: number | null
  needsWaterStart?: boolean // its newest bill is not by the meter: going back to it asks what the meter shows
  isActive: boolean
  tenantName: string | null
  contractFrom?: string | null
  contractTo?: string | null
  hasInvoices: boolean
  fees: { feeId: number; name: string; amount: number }[]
  tenants: { id: number; name: string; phone: string | null; isMain: boolean }[]
  deposit?: { id: number; tenantName: string; amount: number; receivedOn: string } | null // the open one
}
export interface FeeItem {
  id: number
  name: string
  amount: number
}
export interface RoomsData {
  rooms: RoomRow[]
  items: FeeItem[] // the fee types of the branch on screen
}
