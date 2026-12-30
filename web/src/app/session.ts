import { create } from 'zustand'
import { api, setUnauthorizedHandler } from '@/lib/api'
import { useBranch } from '@/lib/branch-store'
import { queryClient } from '@/lib/query-client'

export interface User {
  id: number
  isAdmin: boolean
  pending: number // accounts waiting for approval (admin only)
  email: string | null
  canMail: boolean
}

type Session =
  | { kind: 'loading' }
  | { kind: 'error'; message: string }
  | { kind: 'setup' }
  | { kind: 'login'; canMail?: boolean }
  | { kind: 'in'; user: User }

interface Status {
  needsSetup: boolean
  canMail: boolean
  userId: number | null
  email: string | null
  isAdmin: boolean
  pending: number
}

function read(s: Status): Session {
  if (s.needsSetup) return { kind: 'setup' }
  // by id: an account made by e-mail has no username
  if (s.userId == null) return { kind: 'login', canMail: !!s.canMail }
  const user = {
    id: s.userId,
    isAdmin: !!s.isAdmin,
    pending: s.pending ?? 0,
    email: s.email ?? null,
    canMail: !!s.canMail
  }
  return { kind: 'in', user }
}

const userId = (s: Session) => (s.kind === 'in' ? s.user.id : null)

interface SessionStore {
  session: Session
  boot: (quiet?: boolean) => Promise<void> // quiet: an unreachable server changes nothing
  update: (patch: Partial<User>) => void // what the app itself just changed
}

let latest = 0 // only the newest boot may write: an older reply that arrives late is dropped
let booting = false

// Asks the server who is signed in (the cookie is HttpOnly: no token is kept here).
export const useSession = create<SessionStore>((set, get) => ({
  session: { kind: 'loading' },
  update: (patch) => {
    const s = get().session
    if (s.kind === 'in') set({ session: { kind: 'in', user: { ...s.user, ...patch } } })
  },
  boot: async (quiet) => {
    const mine = ++latest
    booting = true
    let next: Session
    try {
      next = read(await api<Status>('GET', '/auth/status', undefined, { anonymous: true }))
    } catch (e) {
      next = { kind: 'error', message: (e as Error).message }
    }
    if (mine !== latest) return
    booting = false
    if (quiet && next.kind === 'error' && get().session.kind !== 'loading') return
    const id = userId(next)
    const was = userId(get().session)
    if (id !== null && id !== was) {
      // Another account than the one on screen (changed in another tab): out first, so all of it is dropped.
      if (was !== null) set({ session: { kind: 'loading' } })
      // Before the app draws: this account's branch, never the one of whoever was here.
      useBranch.getState().signIn(id, window.location.hash.slice(1).split('?')[0] || '/')
    }
    set({ session: next })
  }
}))

// Nothing fetched for one session may show in the next one.
useSession.subscribe((s, prev) => {
  if (prev.session.kind !== 'in' || s.session.kind === 'in') return
  queryClient.clear()
  useBranch.getState().signOut()
})

// Several requests can fail with 401 at once: one check is enough.
setUnauthorizedHandler(() => {
  if (useSession.getState().session.kind === 'in' && !booting) void useSession.getState().boot()
})

// Tabs share the cookie. A sign-in or sign-out writes only the time, and the other tabs ask again who is signed in.
const CHANGED = 'session-changed'
export function announce() {
  try {
    localStorage.setItem(CHANGED, String(Date.now()))
  } catch {
    /* storage blocked: the other tabs find out when they are looked at again */
  }
}
window.addEventListener('storage', (e) => {
  if (e.key === CHANGED) void useSession.getState().boot(true)
})
let looked = 0
const onReturn = () => {
  const { session, boot } = useSession.getState()
  if (document.visibilityState !== 'visible' || session.kind === 'loading' || booting) return
  if (Date.now() - looked < 3000) return
  looked = Date.now()
  void boot(true)
}
window.addEventListener('focus', onReturn)
document.addEventListener('visibilitychange', onReturn)
