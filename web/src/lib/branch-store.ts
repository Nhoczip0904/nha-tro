import { useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { create } from 'zustand'
import type { BranchColor } from '@/features/branches/colors'
import { api } from './api'

export interface Branch {
  id: number
  name: string
  address: string | null
  position: number
  rooms: number
  latitude: number | null
  longitude: number | null
  color: BranchColor
}

const KEY = 'branch'
const LAST = 'branch-last'
const ENTERED = 'branch-entered'
// branchId: the branch on screen; null = "Tất cả" (only Tổng quan shows it). 0 = nothing chosen yet (no branch has id 0): sync() picks the first.
// last: the last concrete branch chosen, what the other pages show while the store holds "Tất cả".
interface BranchStore {
  user: number | null // whose choice this is: the keys in storage hold the account id (no names)
  branchId: number | null
  last: number
  // entered: the user chose a branch (or Tất cả) on the picker in this tab; the pages behind the picker need it.
  entered: boolean
  count: number // branches seen at the last sync (0 = not synced yet in this tab)
  browsing: boolean // the user opened the picker on purpose (branch button): it stays even with one branch
  setBranch: (id: number | null) => void
  enter: (id: number | null) => void
  leave: () => void
  browse: () => void
  sync: (branches: Branch[]) => void
  signIn: (user: number, path: string) => void
  signOut: () => void
}

// Storage can be blocked (cookies off, some private modes): then the choice lasts for this visit only.
const load = (key: string) => {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
const save = (key: string, value: string) => {
  try {
    localStorage.setItem(key, value)
  } catch {
    /* kept in memory only */
  }
}

// "Entered" lives per tab: a new tab at the root address opens on the picker.
const loadEntered = () => {
  try {
    return sessionStorage.getItem(ENTERED)
  } catch {
    return null
  }
}
const saveEntered = (user: number | null) => {
  try {
    if (user === null) sessionStorage.removeItem(ENTERED)
    else sessionStorage.setItem(ENTERED, String(user))
  } catch {
    /* not entered on the next load */
  }
}

// The pages that show exactly one branch.
const ONE_BRANCH = ['/hoa-don', '/phong', '/nguoi-thue', '/cai-dat']

const NOBODY = { user: null, branchId: 0, last: 0, entered: false, count: 0, browsing: false }

// What may stay chosen: a branch that exists; "Tất cả" only while there are several; else the first.
export function resolveBranch(id: number | null, branches: Branch[]) {
  if (!branches.length) return id
  if (branches.length === 1) return branches[0]!.id
  return id === null || branches.some((b) => b.id === id) ? id : branches[0]!.id
}

// The branch the pages without "Tất cả" show: the chosen one, else the last chosen that still exists, else the first by position.
export function concreteBranch(id: number | null, last: number, branches: Branch[]) {
  if (id !== null) return id
  const sorted = [...branches].sort((a, b) => a.position - b.position)
  return (sorted.find((b) => b.id === last) ?? sorted[0])?.id ?? 0
}

export const useBranch = create<BranchStore>((set, get) => ({
  ...NOBODY,
  // A link to a page opens it with this account's last branch; the root address shows the picker.
  signIn: (user, path) => {
    const saved = load(`${KEY}:${user}`)
    const last = Number(load(`${LAST}:${user}`)) || 0
    const onePage = ONE_BRANCH.some((p) => path.startsWith(p))
    let branchId = saved === 'all' ? null : Number(saved) || 0
    if (onePage && branchId === null && last) branchId = last
    const direct = path !== '/' && saved !== null && !(onePage && branchId === null)
    set({ ...NOBODY, user, branchId, last, entered: direct || loadEntered() === String(user) })
  },
  signOut: () => set(NOBODY),
  setBranch: (id) => set(id === null ? { branchId: null } : { branchId: id, last: id }),
  enter: (id) =>
    set(
      id === null
        ? { branchId: null, entered: true, browsing: false }
        : { branchId: id, last: id, entered: true, browsing: false }
    ),
  leave: () => set({ entered: false, browsing: false }),
  browse: () => set({ entered: false, browsing: true }),
  sync: (branches) => {
    const prev = get().branchId
    const next = resolveBranch(prev, branches)
    // The entered branch was deleted (several remain): back to the picker, never another branch's data under the old chip.
    const gone = prev !== null && prev !== next && branches.length > 1
    if (next !== prev) set(next === null ? { branchId: null } : { branchId: next, last: next })
    if (gone && prev !== 0) set({ entered: false })
    // Inside the only branch and a second one is added (Cài đặt): stay where you are, not thrown to the picker.
    if (get().count === 1 && branches.length > 1 && next !== null && !gone) set({ entered: true })
    set({ count: branches.length })
  }
}))
useBranch.subscribe((s) => {
  if (s.user === null) return
  // 0 = nothing chosen yet: not worth keeping.
  if (s.branchId !== 0) save(`${KEY}:${s.user}`, s.branchId === null ? 'all' : String(s.branchId))
  if (s.last) save(`${LAST}:${s.user}`, String(s.last))
  saveEntered(s.entered ? s.user : null)
})

// For every page but Tổng quan: always one real branch (never null), and the list is cached once the app has opened.
export function useConcreteBranch() {
  const { branchId, last } = useBranch()
  return concreteBranch(branchId, last, useBranches().data ?? [])
}

// Optional filter of a list endpoint: nothing for "Tất cả" (the server then returns every branch).
export const branchQuery = (path: string, branchId: number | null) =>
  branchId === null ? path : `${path}${path.includes('?') ? '&' : '?'}branchId=${branchId}`

export const BRANCHES_KEY = ['branches'] as const
export const fetchBranches = () => api<Branch[]>('GET', '/branches')

// The branch list, kept in step with the store (a deleted branch is replaced by the first one).
export function useBranches() {
  const q = useQuery({ queryKey: BRANCHES_KEY, queryFn: fetchBranches })
  useEffect(() => {
    if (q.data) useBranch.getState().sync(q.data)
  }, [q.data])
  return q
}
