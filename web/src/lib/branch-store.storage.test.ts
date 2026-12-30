import { afterEach, describe, expect, it, vi } from 'vitest'

describe('branch store when the browser blocks storage', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.resetModules()
  })

  it('loads and keeps the choice for this visit instead of crashing', async () => {
    const blocked = () => {
      throw new DOMException('blocked', 'SecurityError')
    }
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked)
    const { useBranch } = await import('./branch-store')
    expect(() => useBranch.getState().signIn(1, '/phong')).not.toThrow()
    expect(useBranch.getState().branchId).toBe(0)
    expect(() => useBranch.getState().setBranch(2)).not.toThrow()
    expect(useBranch.getState().branchId).toBe(2)
    expect(useBranch.getState().entered).toBe(false)
    expect(() => useBranch.getState().enter(2)).not.toThrow()
    expect(useBranch.getState().entered).toBe(true)
  })
})
