import { expect, test, type Page } from '@playwright/test'
import { NO_CASH } from './no-cash'

const branches = [1, 2].map((id) => ({
  id,
  name: `Nhà ${id}`,
  address: null,
  position: id,
  rooms: 1,
  latitude: null,
  longitude: null
}))
// the picture itself, not the `?import` module the dev server makes of it
const PICTURE = /picker-(day|night)(-[\w-]+)?\.webp$/

// Nothing is drawn before the background picture is there, so the two show together (never longer than the cap).
async function openPicker(page: Page, cap?: 'never') {
  await page.route('**/tile.openstreetmap.org/**', (r) => r.abort())
  await page.route('**/api/**', (r) => {
    const path = new URL(r.request().url()).pathname.replace('/api', '')
    const json =
      path === '/auth/status'
        ? { needsSetup: false, userId: 1, username: 'chu' }
        : path === '/branches'
          ? branches
          : path === '/cashflow'
            ? NO_CASH
            : path === '/stats'
              ? { collected: 0, outstanding: 0, series: [] }
              : path === '/invoices'
                ? { invoices: [], pending: [] }
                : []
    return r.fulfill({ json })
  })
  // push the 1 s cap out of the way, so only the picture can release the card
  if (cap === 'never') {
    await page.addInitScript(
      'const real = setTimeout; window.setTimeout = (f, ms) => real(f, ms === 1000 ? 60000 : ms)'
    )
  }
  await page.goto('/', { waitUntil: 'domcontentloaded' }) // 'load' waits for the picture too
}

const held = () => {
  let release!: () => void
  const gate = new Promise<void>((resolve) => (release = resolve))
  return { gate, release }
}

test('a slow picture: the page waits, then both show', async ({ page }) => {
  const { gate, release } = held()
  await page.route(PICTURE, async (r) => {
    await gate
    await r.continue()
  })
  await openPicker(page, 'never')
  await page.waitForTimeout(500)
  await expect(page.locator('#app')).toBeEmpty()
  release()
  await expect(page.locator('.picker-card')).toBeVisible()
  expect(await page.locator('.scene').evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true)
})

test('a picture that never comes: the card shows at the cap', async ({ page }) => {
  await page.route(PICTURE, () => {})
  await openPicker(page)
  await expect(page.locator('.picker-card')).toBeVisible()
})

test('a failed picture does not block the card', async ({ page }) => {
  await page.route(PICTURE, (r) => r.abort())
  await openPicker(page, 'never')
  await expect(page.locator('.picker-card')).toBeVisible()
})

for (const [theme, file] of [
  ['light', 'day'],
  ['dark', 'night']
]) {
  test(`${theme}: the page head preloads that picture only`, async ({ page }) => {
    const asked = new Set<string>()
    page.on('request', (r) => {
      const name = PICTURE.exec(r.url())?.[1]
      if (name) asked.add(name)
    })
    await page.addInitScript((t) => localStorage.setItem('theme', t), theme)
    await openPicker(page)
    await expect(page.locator('.picker-card')).toBeVisible()
    await expect(page.locator('head link[rel=preload][as=image]')).toHaveAttribute('href', new RegExp(`picker-${file}`))
    expect([...asked]).toEqual([file])
  })
}

test('the picker and the working pages keep one picture, so none is drawn late', async ({ page }) => {
  await openPicker(page, 'never')
  await page.locator('.scene').evaluate((i) => i.setAttribute('data-same', ''))
  await page.getByRole('button', { name: /^Nhà 1/ }).click()
  await page.getByRole('button', { name: /Đổi chi nhánh/ }).click()
  await expect(page.locator('.picker-card')).toBeVisible()
  await expect(page.locator('.scene[data-same]')).toHaveCount(1)
})
