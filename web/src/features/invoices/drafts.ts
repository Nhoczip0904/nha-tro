import type { FeeRow } from '@/lib/calc'

export interface Draft {
  e: string
  w: string
  fees: FeeRow[]
  monthly: { name: string; on: boolean; text: string | null }[]
  days?: string
  people?: string // for water billed per person, when changed from who lives there
  adding?: { name: string; amount: string } // a one-off fee still in its boxes
  base?: number // the saved version the typing started from
  room?: { name: string; branchId: number; tenant: string; tenantId: number | null } // whose values, and to show them once the room has left
}

// Readings typed but not saved yet, by month and room: every save redraws the whole list.
export const drafts = new Map<string, Draft>()
export const draftKey = (month: string, roomId: number) => `${month}/${roomId}`

// closing the tab would lose them
addEventListener('beforeunload', (e) => {
  if (drafts.size) e.preventDefault()
})
