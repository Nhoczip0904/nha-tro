// What is typed in a room's forms but not saved yet. Kept outside the row: turning a phone draws the row anew.
// A form is open while it has a draft.
import { useEffect } from 'react'
import { toast as sonner } from 'sonner'
import { create } from 'zustand'
import { useBranch } from '@/lib/branch-store'

export interface ContractDraft {
  base: string // the room's saved dates it was typed over; a draft over other dates is stale
  from: string
  to: string
  anchor: string // the end date as loaded or typed; the months pressed count from it
  months: number
}
export interface RepairDraft {
  base: string // the saved fields it was typed over, as for a contract; '' for a new repair
  title: string
  cost: string
  reportedOn: string
  charge: boolean
}

export const useDrafts = create<{
  contract: Record<number, ContractDraft | undefined>
  repair: Record<number, RepairDraft | undefined> // a new one, by room
  edit: Record<number, RepairDraft | undefined> // a recorded one, by its own id
}>(() => ({ contract: {}, repair: {}, edit: {} }))

export const setDraft = <K extends 'contract' | 'repair' | 'edit'>(
  kind: K,
  id: number,
  draft: ReturnType<typeof useDrafts.getState>[K][number]
) => useDrafts.setState((s) => ({ [kind]: { ...s[kind], [id]: draft } }))

// The contract form as it opens, on the room's saved dates.
export function contractDraft(room: { contractFrom?: string | null; contractTo?: string | null }): ContractDraft {
  const [from, to] = [room.contractFrom ?? '', room.contractTo ?? '']
  return { base: `${from}|${to}`, from, to, anchor: to, months: 0 }
}

// Whether this form is open. When what it was typed over has changed since, it closes and says why: saving it would
// undo that change.
export function useOpenDraft(kind: 'contract' | 'edit', id: number, base: string, what: string, onStale: () => void) {
  const kept = useDrafts((s) => s[kind][id]?.base)
  const stale = kept !== undefined && kept !== base
  useEffect(() => {
    if (!stale) return
    setDraft(kind, id, undefined)
    sonner.error(`${what} vừa được đổi trên thiết bị khác. Xem lại rồi sửa tiếp.`, { duration: 5000 })
    onStale()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per change, not per drawing
  }, [stale])
  return kept === base
}

export const clearDrafts = () => useDrafts.setState({ contract: {}, repair: {}, edit: {} })
useBranch.subscribe((s, prev) => {
  if (s.branchId !== prev.branchId) clearDrafts()
})
