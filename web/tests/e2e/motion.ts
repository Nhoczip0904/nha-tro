import type { Page } from '@playwright/test'

// Notes the longest animation or transition that starts from now on, in ms: a look afterwards would miss a short one.
export async function watchMotion(page: Page) {
  const watch = () => {
    const w = window as unknown as { longest: number }
    w.longest = 0
    const note = (e: Event) => {
      for (const a of (e.target as Element).getAnimations({ subtree: true })) {
        const name = (a as CSSAnimation).animationName ?? (a as CSSTransition).transitionProperty
        if (name === ((e as AnimationEvent).animationName ?? (e as TransitionEvent).propertyName)) {
          w.longest = Math.max(w.longest, Number(a.effect!.getTiming().duration))
        }
      }
    }
    for (const type of ['animationstart', 'transitionrun']) document.addEventListener(type, note, true)
  }
  await page.addInitScript(watch)
  await page.evaluate(watch)
  return () =>
    page.evaluate(async () => {
      for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame) // the start events come with a frame
      return (window as unknown as { longest: number }).longest
    })
}
