import { useEffect } from 'react'
import { create } from 'zustand'

export type Theme = 'light' | 'dark' | 'system'
const KEY = 'theme' // a display preference of this browser, not user data

const read = (): Theme => {
  try {
    const v = localStorage.getItem(KEY)
    return v === 'light' || v === 'dark' ? v : 'system'
  } catch {
    return 'system' // storage blocked
  }
}
const osDark = () => window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? false
const apply = (t: Theme) =>
  document.documentElement.classList.toggle('dark', t === 'dark' || (t === 'system' && osDark()))

export const themeStore = create<{ theme: Theme }>(() => ({ theme: read() }))

// Call once before the first render so the page does not flash the wrong scheme.
export function initTheme() {
  const theme = read()
  themeStore.setState({ theme })
  apply(theme)
}

function setTheme(theme: Theme) {
  try {
    localStorage.setItem(KEY, theme)
  } catch {
    /* storage blocked: the choice lasts for this visit */
  }
  themeStore.setState({ theme })
}

export function useTheme() {
  const theme = themeStore((s) => s.theme)
  useEffect(() => {
    apply(theme)
    if (theme !== 'system') return
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)')
    const on = () => apply('system')
    mq?.addEventListener('change', on)
    return () => mq?.removeEventListener('change', on)
  }, [theme])
  return { theme, setTheme }
}
