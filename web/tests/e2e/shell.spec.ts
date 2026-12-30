import { expect, test, type Page } from '@playwright/test'

// Every screen fetches its data on open: answer those with empty but valid payloads (registered first, so the specific routes win).
const emptyData = (page: Page) =>
  page.route('**/api/**', (route) => {
    const url = route.request().url()
    const json = url.includes('/branches')
      ? [{ id: 1, name: 'Nhà chính', address: null, position: 0, rooms: 1, latitude: null, longitude: null }]
      : url.includes('/invoices?')
        ? { invoices: [], pending: [] }
        : url.includes('/settings')
          ? { electricPrice: 0, waterPrice: 0 }
          : url.includes('/history')
            ? { roomId: 12, roomName: 'P12', year: 2026, firstYear: null, lastYear: null, invoices: [], stays: [] }
            : []
    return route.fulfill({ json })
  })

const status = (page: Page, body: object) => page.route('**/api/auth/status', (route) => route.fulfill({ json: body }))

test('signed in: one branch skips the picker: nav has 5 links, #/tong-quan by default, logout returns to sign-in', async ({
  page
}) => {
  await emptyData(page)
  await status(page, { needsSetup: false, userId: 1, username: 'chu' })
  await page.goto('/')
  const nav = page.getByRole('navigation', { name: 'Chính' })
  await expect(nav.getByRole('link')).toHaveText(['Tổng quan', 'Hóa đơn', 'Thu chi', 'Phòng', 'Người thuê', 'Cài đặt'])
  await expect(page).toHaveURL(/#\/tong-quan$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Tổng quan')
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
  await expect(nav.getByRole('link', { name: 'Tổng quan' })).toHaveAttribute('aria-current', 'page')
  await expect(page).toHaveTitle('Tổng quan · Nhà trọ')

  await nav.getByRole('link', { name: 'Cài đặt' }).click()
  await expect(page).toHaveURL(/#\/cai-dat$/)
  await page.goto('/#/phong/12')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lịch sử phòng')
  await expect(nav.getByRole('link', { name: 'Phòng' })).toHaveAttribute('aria-current', 'page')
  await page.goto('/#/khong-co')
  await expect(page).toHaveURL(/#\/tong-quan$/)

  await page.route('**/api/auth/logout', (route) => route.fulfill({ status: 204 }))
  await status(page, { needsSetup: false, userId: null, username: null })
  await page.getByRole('button', { name: 'Tài khoản' }).click()
  await page.getByRole('menuitem', { name: 'Đăng xuất mọi thiết bị' }).click()
  await expect(page.getByRole('button', { name: 'Đăng nhập' })).toBeVisible()
})

test('375px: the shell does not scroll sideways, the bottom menu has 40px+ targets', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await emptyData(page)
  await status(page, { needsSetup: false, userId: 1, username: 'chu' })
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Tổng quan')
  const main = page.locator('main')
  expect(await main.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  for (const link of await page.getByRole('navigation', { name: 'Chính' }).getByRole('link').all()) {
    const box = await link.boundingBox()
    expect(box?.height).toBeGreaterThanOrEqual(40)
  }
})

test('signed out: login form shows', async ({ page }) => {
  await status(page, { needsSetup: false, userId: null, username: null })
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1, name: 'Đăng nhập' })).toBeVisible()
  await expect(page).toHaveTitle('Đăng nhập · Nhà trọ')
  await expect(page.getByLabel('Tên đăng nhập')).toBeFocused()
  await expect(page.getByRole('button', { name: 'Đăng nhập' })).toBeVisible()
  await expect(page.getByRole('navigation')).toHaveCount(0)
})

test('backdrop: only the current theme file loads, and print has none', async ({ page }) => {
  const loaded: string[] = []
  page.on('request', (r) => {
    const name = /picker-(day|night)[^/?]*\.webp$/.exec(r.url())?.[1]
    if (name) loaded.push(name)
  })
  await emptyData(page)
  await status(page, { needsSetup: false, userId: 1, username: 'chu' })
  await page.addInitScript(() => localStorage.setItem('theme', 'dark'))
  await page.goto('/#/hoa-don')
  const art = page.locator('.scene')
  await expect(art).toHaveCSS('position', 'fixed')
  await expect(art).toHaveAttribute('src', /picker-night/)
  await expect.poll(() => loaded).toContain('night')
  expect(loaded).not.toContain('day')
  await page.emulateMedia({ media: 'print' })
  await expect(art).toBeHidden()
})
