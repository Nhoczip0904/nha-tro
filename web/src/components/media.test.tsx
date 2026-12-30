import { renderHook } from '@testing-library/react'
import { usePhone } from './media'

it('works without matchMedia (desktop)', () => {
  const orig = window.matchMedia
  // @ts-expect-error simulate an environment without matchMedia
  window.matchMedia = undefined
  const { result, unmount } = renderHook(() => usePhone())
  expect(result.current).toBe(false)
  unmount()
  window.matchMedia = orig
})
