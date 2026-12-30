/// <reference lib="dom" /> // page.evaluate callbacks run in the browser
import { expect, test, type Page } from '@playwright/test'
import { mockServer } from './money-mock'

// No axe here: these two checks assert its `aria-valid-attr-value` and `color-contrast` rules directly.

const dangling = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('[aria-controls]')]
      .flatMap((e) => e.getAttribute('aria-controls')!.split(/\s+/))
      .filter((id) => !document.getElementById(id))
  )

// The lowest contrast of the text in each unselected label (its count too), as the browser paints it:
// every background from the page down is drawn on one canvas pixel, then the text colour on top.
const contrasts = (page: Page) =>
  page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = 1
    const ctx = canvas.getContext('2d', { willReadFrequently: true })!
    const paint = (color: string) => {
      ctx.fillStyle = color
      ctx.fillRect(0, 0, 1, 1)
    }
    const lum = () => {
      const [r, g, b] = [...ctx.getImageData(0, 0, 1, 1).data].map((v) => {
        const s = v / 255
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
    }
    const off = '[data-slot="tabs-trigger"][data-state="inactive"], button[aria-pressed="false"][data-state]'
    return [...document.querySelectorAll<HTMLElement>(off)].flatMap((label) =>
      [label, ...label.querySelectorAll<HTMLElement>('span')].map((el) => {
        const chain: Element[] = []
        for (let e: Element | null = el; e; e = e.parentElement) chain.unshift(e)
        paint('white')
        for (const e of chain) paint(getComputedStyle(e).backgroundColor)
        const bg = lum()
        paint(getComputedStyle(el).color)
        const fg = lum()
        return { text: el.textContent, ratio: (Math.max(fg, bg) + 0.05) / (Math.min(fg, bg) + 0.05) }
      })
    )
  })

async function check(page: Page) {
  expect(await dangling(page)).toEqual([])
  const found = await contrasts(page)
  expect(found.length).toBeGreaterThan(0)
  for (const { text, ratio } of found) expect(ratio, `"${text}"`).toBeGreaterThanOrEqual(4.5)
}

const rooms = async (page: Page) => {
  await page.route('**/api/auth/status', (r) => r.fulfill({ json: { needsSetup: false, userId: 1, username: 'chu' } }))
  await page.route('**/api/branches', (r) =>
    r.fulfill({ json: [{ id: 1, name: 'Nhà chính', address: null, position: 0, rooms: 1 }] })
  )
  await page.route('**/api/incidents*', (r) => r.fulfill({ json: [] }))
  await page.route('**/api/fees*', (r) => r.fulfill({ json: [] }))
  await page.route('**/api/rooms*', (r) =>
    r.fulfill({
      json: [{ id: 1, name: 'P101', floor: 1, monthlyRent: 1, isActive: true, fees: [], tenants: [] }]
    })
  )
  await page.goto('/#/phong')
  await expect(page.locator('.r-no')).toHaveText(['P101'])
}

for (const scheme of ['light', 'dark'] as const) {
  test(`${scheme}: /#/phong, no dangling aria-controls and readable unselected labels`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
    await rooms(page)
    await check(page)
  })

  test(`${scheme}: /#/hoa-don, the map and the list`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
    await mockServer(page, { pending: true })
    await page.goto('/#/hoa-don')
    const list = page.getByRole('tab', { name: 'Danh sách' })
    await expect(list).toBeVisible()
    await check(page)
    await list.click()
    await expect(page.getByRole('group', { name: 'Trạng thái hóa đơn' })).toBeVisible()
    await check(page)
  })
}
