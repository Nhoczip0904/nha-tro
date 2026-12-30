import { create } from 'zustand'

// Open state of the Ctrl K palette. Its own file so Dialogs (sign-out) and CommandMenu do not import each other.
export const menuOpener: { at: Element | null } = { at: null } // who had focus when it opened (Radix only restores it to a Trigger)
export const useCommandMenu = create<{ open: boolean; setOpen: (open: boolean) => void }>((set) => ({
  open: false,
  setOpen: (open) => {
    if (open) menuOpener.at = document.activeElement
    set({ open })
  }
}))
