import { create } from 'zustand'
import { addMonth, currentMonth } from './calc'

// The month on screen (shared by the month bar and the pages) and the room the invoice screen opens on.
interface MonthStore {
  month: string
  room: number | null
  step: (delta: number) => void
  setRoom: (room: number | null) => void
}

export const useMonth = create<MonthStore>((set) => ({
  month: currentMonth(),
  room: null,
  step: (delta) => set((s) => ({ month: addMonth(s.month, delta) })),
  setRoom: (room) => set({ room })
}))
