export interface Tenant {
  id: number
  version: number
  branchId: number | null // null: not in any room
  name: string
  phone: string | null
  idNumber: string | null
  roomId: number | null
  roomName: string | null
  isMain: boolean
}
export interface RoomWithTenants {
  id: number
  version: number
  branchId?: number
  name: string
  floor: number
  isActive: boolean
  tenantName: string | null
  tenants: { id: number; name: string; phone: string | null; isMain: boolean }[]
}
export interface TenantStay {
  id: number
  roomId: number
  roomName: string
  branchId: number
  branchName: string
  movedIn: string | null
  movedOut: string | null
  isOpen: boolean
}
