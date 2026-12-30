/// <reference lib="dom" /> // page.evaluate callbacks run in the browser
import { expect, test, type Page } from '@playwright/test'

const branches = [1, 2].map((id) => ({
  id,
  name: `Nhà ${id}`,
  address: null,
  position: id,
  rooms: 1,
  latitude: null,
  longitude: null,
  color: 'cyan'
}))

// A server that remembers who is signed in: `who.id` null = signed out. Signing in gives `who.next`.
async function server(page: Page, who: { id: number | null; next: number; canMail?: boolean; login?: object }) {
  const sent: string[] = []
  await page.route('**/tile.openstreetmap.org/**', (r) => r.abort())
  await page.route('**/api/**', (r) => {
    const path = new URL(r.request().url()).pathname.replace('/api', '')
    if (r.request().method() === 'POST') {
      sent.push(path)
      if (path === '/auth/login') {
        if (who.login) return r.fulfill({ status: 403, json: who.login })
        who.id = who.next
      }
      if (path === '/auth/logout') who.id = null
      return r.fulfill({ status: 204 })
    }
    if (path === '/auth/status') {
      const username = who.id === null ? null : `chu${who.id}`
      return r.fulfill({
        json: { needsSetup: false, canMail: who.canMail ?? true, userId: who.id, username, isAdmin: false, pending: 0 }
      })
    }
    if (who.id === null) return r.fulfill({ status: 401, json: {} })
    const json = path === '/branches' ? branches : path === '/invoices' ? { invoices: [], pending: [] } : []
    return r.fulfill({ json })
  })
  return sent
}
const heading = (page: Page) => page.getByRole('heading', { level: 1 })
const signIn = async (page: Page) => {
  await page.getByLabel('Tên đăng nhập hoặc email').fill('vidu@example.com')
  await page.getByLabel('Mật khẩu').fill('mat-khau-dai-1')
  await page.getByRole('button', { name: 'Đăng nhập' }).click()
}
const fits = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

test('wide: the card floats on the right of the full, un-faded picture', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await server(page, { id: null, next: 1 })
  await page.goto('/')
  await expect(heading(page)).toHaveText('Đăng nhập')
  const card = (await page.locator('[data-slot=card]').boundingBox())!
  expect(card.width).toBe(440)
  expect(card.x + card.width).toBeGreaterThan(1440 * 0.85)
  const art = page.locator('.scene')
  await expect(art).toHaveCount(1)
  await expect(art).toHaveCSS('opacity', '1')
  expect((await art.boundingBox())!).toMatchObject({ y: 0, width: 1440, height: 900 })
})

for (const [height, strip] of [
  [812, 216],
  [560, 151]
]) {
  test(`375x${height}: picture strip on top, sheet below, 44px targets, no sideways scroll`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: height! })
    await server(page, { id: null, next: 1 })
    await page.goto('/')
    await expect(heading(page)).toHaveText('Đăng nhập')
    expect(Math.round((await page.locator('.scene').boundingBox())!.height)).toBe(strip)
    const card = (await page.locator('[data-slot=card]').boundingBox())!
    expect(card.x).toBe(0)
    expect(card.width).toBe(375)
    expect(Math.round(card.y)).toBe(strip! - 24)
    for (const name of ['Đăng nhập', 'Quên mật khẩu?', 'Đăng ký']) {
      expect((await page.getByRole('button', { name }).boundingBox())!.height).toBeGreaterThanOrEqual(44)
    }
    await fits(page)
    await page.getByRole('button', { name: 'Đăng ký' }).click()
    await expect(heading(page)).toHaveText('Đăng ký')
    await page.getByRole('button', { name: 'Đăng ký' }).scrollIntoViewIfNeeded()
    await page.getByRole('button', { name: 'Đăng ký' }).click({ trial: true })
    await fits(page)
  })
}

test('sign up, confirm, wait: Back returns to sign-in and nothing typed reaches the address', async ({ page }) => {
  const sent = await server(page, { id: null, next: 1 })
  await page.goto('/#/phong')
  await page.getByRole('button', { name: 'Đăng ký' }).click()
  await page.goBack()
  await expect(heading(page)).toHaveText('Đăng nhập')
  await page.getByRole('button', { name: 'Đăng ký' }).click()
  await page.getByLabel('Họ tên').fill('Trần Thị Ví Dụ')
  await page.getByLabel('Email').fill('vidu@example.com')
  await page.getByLabel('Số điện thoại').fill('0900000001')
  await page.getByLabel('Mật khẩu').fill('mat-khau-dai-1')
  await page.getByRole('button', { name: 'Đăng ký' }).click()
  await expect(heading(page)).toHaveText('Xác nhận email')
  await expect(page).toHaveTitle('Xác nhận email · Nhà trọ')
  await expect(page.getByLabel('Mã 6 số')).toBeFocused()
  await expect(page.getByRole('button', { name: 'Gửi lại mã' })).toBeDisabled()
  await page.getByLabel('Mã 6 số').fill('123 456')
  await expect(page.getByLabel('Mã 6 số')).toHaveValue('123456')
  await page.getByRole('button', { name: 'Xác nhận' }).click()
  await expect(heading(page)).toHaveText('Đang chờ duyệt')
  expect(sent).toEqual(['/auth/register', '/auth/confirm'])
  expect(page.url()).toMatch(/\/#\/phong$/)
  await page.goBack()
  await expect(heading(page)).toHaveText('Đăng nhập')
  await expect(page).toHaveTitle('Đăng nhập · Nhà trọ')
})

test('a refused sign-in: pending leads to the waiting screen; no mail, no sign-up links', async ({ page }) => {
  await server(page, {
    id: null,
    next: 1,
    canMail: false,
    login: { error: 'Tài khoản đang chờ duyệt.', code: 'pending' }
  })
  await page.goto('/')
  await expect(heading(page)).toHaveText('Đăng nhập')
  await expect(page.getByRole('button', { name: 'Đăng ký' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Quên mật khẩu?' })).toHaveCount(0)
  await signIn(page)
  await expect(heading(page)).toHaveText('Đang chờ duyệt')
})

test('the title follows the screen: lost cookie, logout, signing in again (BUG-07)', async ({ page }) => {
  const who = { id: 1 as number | null, next: 1 }
  await server(page, who)
  await page.goto('/')
  await expect(page).toHaveTitle('Chọn chi nhánh · Nhà trọ')
  who.id = null // the cookie is gone
  await page.getByRole('button', { name: /^Nhà 1/ }).click()
  await expect(heading(page)).toHaveText('Đăng nhập')
  await expect(page).toHaveTitle('Đăng nhập · Nhà trọ')
  await signIn(page)
  await expect(heading(page)).toHaveText('Tổng quan')
  await expect(page).toHaveTitle('Tổng quan · Nhà trọ')
  await page.getByRole('button', { name: 'Tài khoản' }).click()
  await page.getByRole('menuitem', { name: 'Đăng xuất mọi thiết bị' }).click()
  await expect(page).toHaveTitle('Đăng nhập · Nhà trọ')
})

test('the last branch is remembered per account (FEAT-07)', async ({ page }) => {
  const who = { id: 1 as number | null, next: 1 }
  await server(page, who)
  await page.goto('/')
  await page.getByRole('button', { name: /^Nhà 2/ }).click()
  await expect(heading(page)).toHaveText('Tổng quan')

  // signed in again at a page address: that page, that branch
  who.id = null
  await page.goto('/#/phong')
  await page.reload()
  await signIn(page)
  await expect(heading(page)).toHaveText('Phòng')
  await expect(page.getByRole('button', { name: 'Đổi chi nhánh, đang ở Nhà 2' })).toBeVisible()

  // another account on the same browser: the picker, not Nhà 2
  who.id = null
  who.next = 3
  await page.reload()
  await signIn(page)
  await expect(heading(page)).toHaveText('Chọn chi nhánh')
  await expect(page.getByRole('button', { name: /đang ở/ })).toHaveCount(0)

  // the root address still shows the picker to the first one
  who.id = 1
  await page.goto('/')
  await expect(heading(page)).toHaveText('Chọn chi nhánh')
  expect(await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('branch')))).toEqual(
    expect.arrayContaining(['branch:1'])
  )
})

test('375px: a refused sign-in offers the confirm screen, also after a reload', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  const sent = await server(page, { id: null, next: 1 })
  await page.route('**/api/auth/login', (r) => r.fulfill({ status: 401, json: { error: 'Không đúng.' } }))
  const link = page.getByRole('button', { name: 'Vừa đăng ký mà chưa xác nhận email? Nhập mã' })
  await page.goto('/')
  await signIn(page)
  await link.click()
  await expect(heading(page)).toHaveText('Xác nhận email')
  await page.reload()
  await expect(heading(page)).toHaveText('Đăng nhập') // nothing typed survives a reload
  await signIn(page)
  expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  await fits(page)
  await link.click()
  await page.getByLabel('Mã 6 số').fill('123456')
  const asked = page.waitForRequest('**/api/auth/confirm')
  await page.getByRole('button', { name: 'Xác nhận' }).click()
  expect((await asked).postDataJSON()).toEqual({
    email: 'vidu@example.com',
    code: '123456',
    password: 'mat-khau-dai-1'
  })
  await expect(heading(page)).toHaveText('Đang chờ duyệt')
  expect(sent).toContain('/auth/confirm')
})

test('log out, another account signs in without a reload: nothing of the first one, not even a late reply', async ({
  page
}) => {
  let who: number | null = 1
  let release!: () => void
  const late = new Promise<void>((resolve) => (release = resolve))
  let held = false
  await page.route('**/api/**', async (r) => {
    const path = new URL(r.request().url()).pathname.replace('/api', '')
    const asker = who
    if (path === '/auth/login') who = 2
    if (path === '/auth/logout') who = null
    if (r.request().method() === 'POST') return r.fulfill({ status: 204 })
    if (path === '/auth/status') {
      return r.fulfill({
        json: { needsSetup: false, userId: who, username: who && `chu${who}`, isAdmin: false, pending: 0 }
      })
    }
    const name = asker === 1 ? 'Của A' : 'Của B'
    if (path === '/branches') return r.fulfill({ json: [{ ...branches[0], id: asker! * 10, name: `Nhà ${name}` }] })
    const json = path.startsWith('/rooms')
      ? [{ id: asker, name: `P ${name}`, floor: 1, monthlyRent: 1, isActive: true, fees: [], tenants: [] }]
      : []
    if (path.startsWith('/rooms') && asker === 1) {
      held = true
      await late
    }
    return r.fulfill({ json })
  })
  await page.goto('/#/phong')
  await expect(page.getByRole('button', { name: 'Đổi chi nhánh, đang ở Nhà Của A' })).toBeVisible()
  await expect.poll(() => held).toBe(true)
  await page.getByRole('button', { name: 'Tài khoản' }).click()
  await page.getByRole('menuitem', { name: 'Đăng xuất mọi thiết bị' }).click()
  await expect(heading(page)).toHaveText('Đăng nhập')
  await signIn(page)
  await page.getByRole('link', { name: 'Phòng' }).click()
  await expect(page.locator('.r-no')).toHaveText(['P Của B'])
  release()
  await page.waitForTimeout(500)
  await expect(page.locator('.r-no')).toHaveText(['P Của B'])
  await expect(page.locator('body')).not.toContainText('Của A')
})

test('two tabs: the other one follows a sign-out and another account', async ({ page, context }) => {
  let who: number | null = 1
  await context.route('**/api/**', (r) => {
    const path = new URL(r.request().url()).pathname.replace('/api', '')
    if (path === '/auth/login') who = 2
    if (path === '/auth/logout') who = null
    if (r.request().method() === 'POST') return r.fulfill({ status: 204 })
    if (path === '/auth/status') {
      return r.fulfill({
        json: { needsSetup: false, userId: who, username: who && `chu${who}`, isAdmin: false, pending: 0 }
      })
    }
    const name = who === 1 ? 'Nhà Của A' : 'Nhà Của B'
    return r.fulfill({ json: path === '/branches' ? [{ ...branches[0], id: who! * 10, name }] : [] })
  })
  const second = await context.newPage()
  await page.goto('/#/tai-khoan')
  await second.goto('/#/tai-khoan')
  const chip = (name: string) => page.getByRole('button', { name: `Đổi chi nhánh, đang ở ${name}` })
  await expect(chip('Nhà Của A')).toBeVisible()

  await second.getByRole('button', { name: 'Tài khoản' }).click()
  await second.getByRole('menuitem', { name: 'Đăng xuất mọi thiết bị' }).click()
  await expect(heading(page)).toHaveText('Đăng nhập') // the first tab, untouched
  await expect(page.locator('body')).not.toContainText('Của A')

  await signIn(second)
  await expect(chip('Nhà Của B')).toBeVisible()
  await expect(page.locator('body')).not.toContainText('Của A')
})
