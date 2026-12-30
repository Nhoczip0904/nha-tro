import { useSyncExternalStore } from 'react'
import day from '@/assets/picker-day.webp'
import night from '@/assets/picker-night.webp'

const CAP = 1000 // ms: a slow picture never holds the app longer than this
const picture = () => (document.documentElement.classList.contains('dark') ? night : day)

// Done when the current theme's background is there (or failed), so the first drawing of the app has it.
// index.html preloads the same file.
export function sceneReady() {
  const img = new Image()
  img.src = picture()
  return Promise.race([img.decode().catch(() => {}), new Promise<void>((resolve) => setTimeout(resolve, CAP))])
}

const onTheme = (changed: () => void) => {
  const seen = new MutationObserver(changed)
  seen.observe(document.documentElement, { attributeFilter: ['class'] })
  return () => seen.disconnect()
}
export const useScene = () => useSyncExternalStore(onTheme, picture)
