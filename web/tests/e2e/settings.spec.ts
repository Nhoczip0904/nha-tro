import { expect, test, type Page } from '@playwright/test'

const branch = (id: number, name: string) =>
  ({ id, name, address: null, position: id - 1, rooms: 1, latitude: null, longitude: null }) as const

const server = (page: Page) =>
  page.route('**/api/**', (route) => {
    const url = route.request().url()
    const json = url.includes('/auth/status')
      ? { needsSetup: false, canMail: true, userId: 1, username: 'chu', isAdmin: true, pending: 0 }
      : url.includes('/branches')
        ? [branch(1, 'Nhà chính'), branch(2, 'Cơ sở Bình Thạnh')]
        : url.includes('/settings/phone')
          ? { open: true, addresses: ['192.168.100.200'] }
          : url.includes('/settings/bank')
            ? { bankBin: null, accountNo: null, accountName: null }
            : url.includes('/settings')
              ? { electricPrice: 3500, waterPrice: 15000 }
              : []
    return route.fulfill({ json })
  })

test('375px, dark, no branch chosen: the account page fits, with 44px targets', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.emulateMedia({ colorScheme: 'dark' })
  await server(page)
  await page.goto('/#/tai-khoan') // a new tab: nothing entered yet
  await expect(page.getByRole('img', { name: 'QR mở http://192.168.100.200:5287' })).toBeVisible()
  await expect(page).toHaveURL(/#\/tai-khoan$/)
  await expect(page.getByRole('button', { name: 'Chọn chi nhánh' })).toBeVisible()
  await expect(page.getByRole('navigation', { name: 'Chính' })).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  const main = page.locator('main')
  expect(await main.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
  for (const target of [
    page.getByRole('button', { name: 'Chọn chi nhánh' }),
    page.getByLabel('Mật khẩu hiện tại'),
    page.getByRole('button', { name: 'Đổi mật khẩu' }),
    page.getByLabel('Email mới'),
    page.getByRole('button', { name: 'Gửi mã' })
  ]) {
    expect((await target.boundingBox())?.height).toBeGreaterThanOrEqual(44)
  }
  await page.getByRole('button', { name: 'Đổi mật khẩu' }).click({ trial: true }) // nothing covers it
})

test('from the avatar menu: the account page opens with its heading focused, cards side by side', async ({ page }) => {
  await server(page)
  await page.goto('/')
  await page.getByRole('button', { name: 'Tài khoản' }).click()
  await page.getByRole('menuitem', { name: 'Tài khoản, mật khẩu' }).click()
  await expect(page).toHaveURL(/#\/tai-khoan$/)
  const heading = page.getByRole('heading', { level: 1, name: 'Tài khoản' })
  await expect(page.getByRole('img', { name: 'QR mở http://192.168.100.200:5287' })).toBeVisible()
  await expect(heading).toBeFocused()
  const password = await page.getByLabel('Mật khẩu hiện tại').boundingBox()
  const email = await page.getByLabel('Email mới').boundingBox()
  expect(email!.x).toBeGreaterThan(password!.x + password!.width)
})
