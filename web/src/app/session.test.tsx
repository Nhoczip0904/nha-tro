import { render, screen, waitFor } from '@testing-library/react'
import { api } from '@/lib/api'
import { queryClient } from '@/lib/query-client'
import { App } from './App'
import { useSession } from './session'
import { useBranch } from '@/lib/branch-store'

const json = (body: unknown, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status }))

afterEach(() => vi.unstubAllGlobals())

describe('session', () => {
  it('a 401 while signed in goes back to the login screen, with one status call however many 401s', async () => {
    let signedIn = true
    // The invoices page mounts too: while signed in it gets valid empty data, so only the test's own calls 401.
    const data = (url: string) =>
      url.endsWith('/branches')
        ? [{ id: 1, name: 'Nhà chính', address: null, position: 0, rooms: 0 }] // every house has one
        : url.includes('/invoices?')
          ? { invoices: [], pending: [] }
          : url.includes('/settings')
            ? { electricPrice: 0, waterPrice: 0 }
            : []
    const fetchMock = vi.fn((url: string) =>
      url.endsWith('/auth/status')
        ? json({ needsSetup: false, userId: signedIn ? 1 : null, username: signedIn ? 'chu' : null })
        : signedIn
          ? json(data(url))
          : json({}, 401)
    )
    vi.stubGlobal('fetch', fetchMock)
    render(<App />)
    await screen.findByRole('navigation', { name: 'Chính' })
    await waitFor(() => expect(screen.queryByText('Đang tải…')).toBeNull()) // the page has what it asked for
    queryClient.setQueryData(['rooms'], [1])

    signedIn = false
    await Promise.allSettled([api('GET', '/rooms'), api('GET', '/invoices'), api('GET', '/fees')])

    expect(await screen.findByRole('button', { name: 'Đăng nhập' })).toBeInTheDocument()
    expect(screen.queryByRole('navigation')).toBeNull()
    expect(fetchMock.mock.calls.filter(([u]) => u.endsWith('/auth/status'))).toHaveLength(2) // first boot + one re-boot
    expect(queryClient.getQueryData(['rooms'])).toBeUndefined() // nothing of the old session is kept
  })

  it('ignores an older status reply that arrives after a newer one', async () => {
    const replies: ((r: Response) => void)[] = []
    vi.stubGlobal('fetch', () => new Promise<Response>((resolve) => replies.push(resolve)))
    const first = useSession.getState().boot()
    const second = useSession.getState().boot()
    const status = (username: string | null) =>
      new Response(JSON.stringify({ needsSetup: false, userId: username ? 1 : null, username }))
    replies[1](status(null)) // the newer call answers first: signed out
    await second
    replies[0](status('chu')) // the older answer must not sign us back in
    await first
    expect(useSession.getState().session.kind).toBe('login')
  })
})

const reply = (status: object) =>
  vi.stubGlobal('fetch', () => json({ needsSetup: false, canMail: true, pending: 0, ...status }))

it('an account that only has an email is signed in (username null)', async () => {
  reply({ userId: 5, username: null, name: 'Trần Thị Ví Dụ', email: 'vidu@example.com', isAdmin: false })
  await useSession.getState().boot()
  expect(useSession.getState().session).toEqual({
    kind: 'in',
    user: { id: 5, isAdmin: false, pending: 0, email: 'vidu@example.com', canMail: true }
  })
  expect(useBranch.getState().user).toBe(5)
})

it('signed out keeps whether mail works', async () => {
  reply({ userId: null, username: null })
  await useSession.getState().boot()
  expect(useSession.getState().session).toEqual({ kind: 'login', canMail: true })
  expect(useBranch.getState().user).toBeNull()
})

it('another account than before: no cached data and not its branch', async () => {
  reply({ userId: 1, username: 'chu' })
  await useSession.getState().boot()
  useBranch.getState().enter(9)
  queryClient.setQueryData(['rooms'], [1])
  reply({ userId: 2, username: null })
  await useSession.getState().boot()
  expect(queryClient.getQueryData(['rooms'])).toBeUndefined()
  expect(useBranch.getState()).toMatchObject({ user: 2, branchId: 0, entered: false })
})

describe('another tab', () => {
  let status: object
  let calls: number
  const as = (userId: number | null) => (status = { needsSetup: false, canMail: true, userId, pending: 0 })
  beforeEach(async () => {
    calls = 0
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 3_600_000) // past any earlier check
    vi.stubGlobal('fetch', () => {
      calls++
      return json(status)
    })
    as(1)
    await useSession.getState().boot()
    calls = 0
  })
  afterEach(() => vi.useRealTimers())
  const storage = () => window.dispatchEvent(new StorageEvent('storage', { key: 'session-changed' }))
  const settled = () => new Promise((resolve) => setTimeout(resolve, 20))

  it('says it signed out: cache and branch are cleared, this tab is signed out', async () => {
    useBranch.getState().enter(9)
    queryClient.setQueryData(['rooms'], [1])
    as(null)
    storage()
    await waitFor(() => expect(useSession.getState().session.kind).toBe('login'))
    expect(queryClient.getQueryData(['rooms'])).toBeUndefined()
    expect(useBranch.getState()).toMatchObject({ user: null, branchId: 0 })
  })

  it('signed in as someone else: everything is dropped before the new account is set', async () => {
    useBranch.getState().enter(null)
    queryClient.setQueryData(['rooms'], [1])
    const seen: string[] = []
    const stop = useSession.subscribe((s) => seen.push(s.session.kind))
    as(2)
    storage()
    await waitFor(() => expect(useSession.getState().session).toMatchObject({ user: { id: 2 } }))
    stop()
    expect(seen).toEqual(['loading', 'in']) // leaving "in" closes dialogs and the menu
    expect(queryClient.getQueryData(['rooms'])).toBeUndefined()
    expect(useBranch.getState()).toMatchObject({ user: 2, branchId: 0, entered: false })
  })

  it('focus and visibility check again, once in a few seconds', async () => {
    window.dispatchEvent(new Event('focus'))
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('focus'))
    await settled()
    expect(calls).toBe(1)
    vi.setSystemTime(Date.now() + 6_000)
    as(null)
    document.dispatchEvent(new Event('visibilitychange'))
    await waitFor(() => expect(useSession.getState().session.kind).toBe('login'))
  })

  it('a check that cannot reach the server changes nothing', async () => {
    vi.stubGlobal('fetch', () => Promise.reject(new Error('offline')))
    window.dispatchEvent(new Event('focus'))
    await settled()
    expect(useSession.getState().session.kind).toBe('in')
  })
})
