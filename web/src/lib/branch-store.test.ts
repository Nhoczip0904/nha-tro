import { useBranch, resolveBranch, branchQuery, concreteBranch, type Branch } from './branch-store'

const b = (id: number, name = `CN ${id}`): Branch => ({
  id,
  name,
  address: null,
  position: id,
  rooms: 0,
  latitude: null,
  longitude: null,
  color: 'cyan'
})
const two = [b(1), b(2)]

beforeEach(() => {
  localStorage.clear()
  sessionStorage.clear()
  useBranch.setState({ user: 7, branchId: 0, last: 0, entered: false, count: 0 })
})

it('nothing saved: the first branch', () => {
  expect(resolveBranch(0, two)).toBe(1)
})
it('a saved id that still exists stays; one that is gone becomes the first branch', () => {
  expect(resolveBranch(2, two)).toBe(2)
  expect(resolveBranch(9, two)).toBe(1)
})
it('"Tất cả" (null) stays with several branches but never with one', () => {
  expect(resolveBranch(null, two)).toBeNull()
  expect(resolveBranch(null, [b(5)])).toBe(5)
})
it('sync() writes the resolved branch to the store', () => {
  useBranch.getState().sync(two)
  expect(useBranch.getState().branchId).toBe(1)
  useBranch.getState().setBranch(2)
  useBranch.getState().sync([b(1)]) // branch 2 was deleted
  expect(useBranch.getState().branchId).toBe(1)
})
it('keeps the choice in localStorage', () => {
  useBranch.getState().setBranch(2)
  expect(localStorage.getItem('branch:7')).toBe('2')
  useBranch.getState().setBranch(null)
  expect(localStorage.getItem('branch:7')).toBe('all')
})
it('branchQuery: nothing for "Tất cả", ?branchId= or &branchId= otherwise', () => {
  expect(branchQuery('/rooms', null)).toBe('/rooms')
  expect(branchQuery('/rooms', 3)).toBe('/rooms?branchId=3')
  expect(branchQuery('/invoices?month=2026-12', 3)).toBe('/invoices?month=2026-12&branchId=3')
})

describe('concreteBranch: the one branch of every page but Tổng quan', () => {
  it('a chosen branch is used as it is', () => {
    expect(concreteBranch(2, 1, two)).toBe(2)
  })
  it('"Tất cả" falls back to the last branch chosen, else the first by position', () => {
    expect(concreteBranch(null, 2, two)).toBe(2)
    expect(concreteBranch(null, 0, two)).toBe(1)
    expect(concreteBranch(null, 9, two)).toBe(1) // that one was deleted
    expect(
      concreteBranch(null, 0, [
        { ...b(7), position: 2 },
        { ...b(8), position: 1 }
      ])
    ).toBe(8)
  })
  it('no branches yet: 0', () => {
    expect(concreteBranch(null, 0, [])).toBe(0)
  })
})
it('setBranch remembers the last concrete branch; "Tất cả" does not forget it', () => {
  useBranch.getState().setBranch(2)
  useBranch.getState().setBranch(null)
  expect(useBranch.getState().last).toBe(2)
  expect(localStorage.getItem('branch-last:7')).toBe('2')
})

describe('entered: the branch the user walked into', () => {
  it('enter(id) sets the branch, remembers it and marks entered in sessionStorage', () => {
    useBranch.getState().enter(2)
    expect(useBranch.getState()).toMatchObject({ branchId: 2, last: 2, entered: true })
    expect(sessionStorage.getItem('branch-entered')).toBe('7')
  })
  it('enter(null) is "Tất cả" and keeps the last branch', () => {
    useBranch.getState().enter(2)
    useBranch.getState().enter(null)
    expect(useBranch.getState()).toMatchObject({ branchId: null, last: 2, entered: true })
  })
  it('leave() clears entered', () => {
    useBranch.getState().enter(1)
    useBranch.getState().leave()
    expect(useBranch.getState().entered).toBe(false)
    expect(sessionStorage.getItem('branch-entered')).toBeNull()
  })
  it('exactly one branch: sync picks it but does not persist "entered" (the list may grow later)', () => {
    useBranch.getState().sync([b(5)])
    expect(useBranch.getState()).toMatchObject({ branchId: 5, entered: false })
  })
  it('the entered branch is deleted: entered clears so the picker shows', () => {
    useBranch.getState().enter(2)
    useBranch.getState().sync([b(1), b(3)])
    expect(useBranch.getState().entered).toBe(false)
  })
  it('"Tất cả" stays entered while several branches remain', () => {
    useBranch.getState().enter(null)
    useBranch.getState().sync(two)
    expect(useBranch.getState().entered).toBe(true)
  })
  it('a second branch is added while inside the only one: stays inside it, no jump to the picker', () => {
    useBranch.getState().sync([b(5)])
    useBranch.getState().sync([b(5), b(6)])
    expect(useBranch.getState()).toMatchObject({ branchId: 5, entered: true })
  })
  it('opening the app with several branches: not entered (the picker shows)', () => {
    useBranch.getState().sync([b(5), b(6)])
    expect(useBranch.getState().entered).toBe(false)
  })
  it('several branches: sync leaves entered alone', () => {
    useBranch.getState().sync(two)
    expect(useBranch.getState().entered).toBe(false)
  })
})

describe('FEAT-07: the last branch is kept per account', () => {
  const signIn = (user: number, path: string) => {
    useBranch.getState().signOut()
    sessionStorage.clear() // another day, another tab
    useBranch.getState().signIn(user, path)
    return useBranch.getState()
  }
  const chose = (user: number, id: number | null) => {
    useBranch.getState().signIn(user, '/')
    useBranch.getState().enter(2)
    useBranch.getState().enter(id)
  }

  it("a page address opens with that account's last branch", () => {
    chose(1, 2)
    expect(signIn(1, '/phong')).toMatchObject({ branchId: 2, entered: true })
  })
  it('the root address still shows the picker', () => {
    chose(1, 2)
    expect(signIn(1, '/')).toMatchObject({ branchId: 2, entered: false })
  })
  it('another account on the same browser never gets it', () => {
    chose(1, 2)
    useBranch.getState().signOut()
    expect(useBranch.getState()).toMatchObject({ branchId: 0, last: 0, entered: false, count: 0 })
    expect(signIn(3, '/phong')).toMatchObject({ branchId: 0, last: 0, entered: false })
  })
  it('a deleted branch goes to the picker', () => {
    chose(1, 2)
    signIn(1, '/phong')
    useBranch.getState().sync([b(1), b(3)])
    expect(useBranch.getState().entered).toBe(false)
  })
  it('"Tất cả" was last: Tổng quan keeps it, a branch page opens the last real branch', () => {
    chose(1, null)
    expect(signIn(1, '/tong-quan')).toMatchObject({ branchId: null, entered: true })
    expect(signIn(1, '/phong')).toMatchObject({ branchId: 2, entered: true })
  })
  it('signing out does not forget the choice', () => {
    chose(1, 2)
    useBranch.getState().signOut()
    expect(localStorage.getItem('branch:1')).toBe('2')
  })
  it('the keys hold the account id and no names', () => {
    chose(1, 2)
    expect(Object.keys(localStorage).sort()).toEqual(['branch-last:1', 'branch:1'])
  })
})
