import { useEffect, useRef } from 'react'

const typing = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))
// Widgets that use the arrow keys themselves (a fee Switch, a slider, a tab list) or sit in a row people move along
// (filter chips): only the arrows leave them alone.
const usesArrows = (el: EventTarget | null) =>
  el instanceof HTMLElement &&
  (el.hasAttribute('aria-pressed') || /^(switch|slider|tab|radio|combobox)$/.test(el.getAttribute('role') ?? ''))

// key: an event.key ('/', 'n', 'ArrowLeft', 'Escape') or 'mod+k' (Ctrl or ⌘ + K).
// Plain keys are ignored while the user types in a field (unless allowInInputs) and while a dialog/panel is open
// (unless allowInDialog); Esc and mod+k always get through. Plain keys do not fire with Ctrl/⌘/Alt held.
export function useShortcut(
  key: string,
  handler: () => void | false,
  opts: { allowInInputs?: boolean; allowInDialog?: boolean } = {}
) {
  const latest = useRef(handler)
  useEffect(() => {
    latest.current = handler
  })
  const { allowInInputs, allowInDialog } = opts
  useEffect(() => {
    const mod = key.startsWith('mod+')
    const want = (mod ? key.slice(4) : key).toLowerCase()
    const on = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== want) return
      if (e.key !== 'Escape' && (e.defaultPrevented || e.isComposing)) return // handled elsewhere / IME in progress
      if (mod ? !(e.ctrlKey || e.metaKey) || e.altKey : e.ctrlKey || e.metaKey || e.altKey) return
      if (!mod && e.key !== 'Escape') {
        if (!allowInInputs && (typing(e.target) || (e.key.startsWith('Arrow') && usesArrows(e.target)))) return
        if (!allowInDialog && document.querySelector('[role=dialog],[role=alertdialog]')) return
      }
      if (latest.current() !== false) e.preventDefault()
    }
    document.addEventListener('keydown', on)
    return () => document.removeEventListener('keydown', on)
  }, [key, allowInInputs, allowInDialog])
}
