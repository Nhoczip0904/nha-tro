import { act, renderHook } from '@testing-library/react'
import { initTheme, themeStore, useTheme } from './theme'

const html = document.documentElement

function fakeDarkScheme(dark: boolean) {
  const listeners = new Set<() => void>()
  const mq = {
    matches: dark,
    addEventListener: (_: string, f: () => void) => listeners.add(f),
    removeEventListener: (_: string, f: () => void) => listeners.delete(f)
  }
  window.matchMedia = (() => mq) as unknown as typeof window.matchMedia
  return {
    flip: (next: boolean) => {
      mq.matches = next
      listeners.forEach((f) => f())
    }
  }
}

beforeEach(() => {
  localStorage.clear()
  html.classList.remove('dark')
  themeStore.setState({ theme: 'system' })
})

describe('theme', () => {
  it('defaults to system and follows the OS scheme (also when it changes)', () => {
    const os = fakeDarkScheme(true)
    const { result } = renderHook(() => useTheme())
    expect(result.current.theme).toBe('system')
    expect(html).toHaveClass('dark')
    act(() => os.flip(false))
    expect(html).not.toHaveClass('dark')
  })

  it('setTheme("dark") saves under localStorage `theme` and puts the dark class on <html>', () => {
    fakeDarkScheme(false)
    const { result } = renderHook(() => useTheme())
    act(() => result.current.setTheme('dark'))
    expect(localStorage.getItem('theme')).toBe('dark')
    expect(html).toHaveClass('dark')
    act(() => result.current.setTheme('light'))
    expect(localStorage.getItem('theme')).toBe('light')
    expect(html).not.toHaveClass('dark')
  })

  it('light wins over a dark OS; initTheme restores the saved choice, junk falls back to system', () => {
    fakeDarkScheme(true)
    localStorage.setItem('theme', 'light')
    initTheme()
    expect(themeStore.getState().theme).toBe('light')
    expect(html).not.toHaveClass('dark')
    localStorage.setItem('theme', 'purple')
    initTheme()
    expect(themeStore.getState().theme).toBe('system')
    expect(html).toHaveClass('dark')
  })
})
