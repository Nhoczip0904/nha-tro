import '@testing-library/jest-dom/vitest'
import { cleanup, configure } from '@testing-library/react'
import { afterEach } from 'vitest'

// 14 files run at once, so a cold first render can take longer than the 1s default; a real failure still fails, only later.
configure({ asyncUtilTimeout: 5000 })

afterEach(() => cleanup())

// jsdom has no matchMedia (sonner, theme and the phone/desktop panel switch read it): a desktop, light screen.
window.matchMedia ??= ((query: string) => ({
  matches: false,
  media: query,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false,
  onchange: null
})) as unknown as typeof window.matchMedia
// Radix (select, dropdown, scroll) measures and captures pointers.
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
}
Element.prototype.scrollIntoView ??= () => {}
Element.prototype.hasPointerCapture ??= () => false
Element.prototype.releasePointerCapture ??= () => {}
Element.prototype.setPointerCapture ??= () => {}
