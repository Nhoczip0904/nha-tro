import { useEffect, useRef } from 'react'
import { create } from 'zustand'

// Where Tổng quan sends the owner on the Phòng page: those rooms open, and the first one's section takes focus.
interface Target {
  section: 'contract' | 'repairs'
  roomIds: number[]
}
export const useCareTarget = create<{ target: Target | null }>(() => ({ target: null }))

// A ref for the element that takes focus when this room's section is the target. Used once.
export function useLanding<T extends HTMLElement>(roomId: number, section: Target['section']) {
  const ref = useRef<T>(null)
  useEffect(() => {
    const t = useCareTarget.getState().target
    if (t?.section !== section || t.roomIds[0] !== roomId) return
    ref.current?.focus({ preventScroll: true })
    ref.current?.scrollIntoView({ block: 'center' })
    useCareTarget.setState({ target: null })
  }, [roomId, section])
  return ref
}
