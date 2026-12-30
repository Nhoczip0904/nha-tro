/// <reference lib="dom" /> // page.evaluate callbacks run in the browser
import { expect, test } from '@playwright/test'

const room = (id: number, name: string, floor: number, tenants: object[] = []) => ({
  id,
  name,
  floor,
  monthlyRent: 2_500_000,
  initialElectric: 0,
  initialWater: 0,
  isActive: true,
  hasInvoices: true,
  fees: [{ feeId: 1, name: 'Rác', amount: 20000 }],
  tenants
})
const inv = (id: number, total: number, extra: object = {}) => ({
  id,
  month: '2025-03',
  tenantName: 'An',
  rent: 2_000_000,
  oldElectric: 100,
  newElectric: 150,
  electricPrice: 3500,
  oldWater: 10,
  newWater: 15,
  waterPrice: 15000,
  fees: [],
  total,
  paid: 0,
  paidAt: null,
  closing: false,
  toDate: null,
  days: 31,
  monthDays: 31,
  ...extra
})

test('rooms list opens a room history with both invoices of the month', async ({ page }) => {
  await page.route('**/api/auth/status', (r) => r.fulfill({ json: { needsSetup: false, userId: 1, username: 'chu' } }))
  await page.route('**/api/branches', (r) =>
    r.fulfill({
      json: [{ id: 1, name: 'Nhà chính', address: null, position: 0, rooms: 1, latitude: null, longitude: null }]
    })
  )
  await page.route('**/api/incidents*', (r) => r.fulfill({ json: [] }))
  await page.route('**/api/rooms*', (r) =>
    r.fulfill({ json: [room(5, 'P101', 1, [{ id: 1, name: 'An', phone: '0901', isMain: true }]), room(6, 'T1', 0)] })
  )
  await page.route('**/api/fees*', (r) => r.fulfill({ json: [{ id: 1, name: 'Rác', amount: 20000 }] }))
  await page.route('**/api/rooms/5/history', (r) =>
    r.fulfill({
      json: {
        roomId: 5,
        roomName: 'P101',
        year: 2025,
        firstYear: 2025,
        lastYear: 2025,
        invoices: [inv(1, 2_300_000), inv(2, 700_000, { closing: true, toDate: '2025-03-15' })],
        stays: [{ id: 3, tenantName: 'An', movedIn: '2025-01-10', movedOut: null, isOpen: true }]
      }
    })
  )

  await page.goto('/#/phong')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Phòng')
  await expect(page.getByRole('heading', { level: 2 })).toHaveText(['Trệt', 'Tầng 1'])

  await page.getByRole('link', { name: /Lịch sử\s*phòng P101/ }).click()
  await expect(page).toHaveURL(/#\/phong\/5$/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Lịch sử phòng P101')
  await expect(page.getByRole('navigation', { name: 'Chính' }).getByRole('link', { name: 'Phòng' })).toHaveAttribute(
    'aria-current',
    'page'
  )
  await expect(page.getByText('2 hóa đơn')).toBeVisible()
  await expect(page.getByText('· Trả phòng 15/03')).toBeVisible()
  await expect(page.getByText('Còn nợ 3.000.000 đ')).toBeVisible()
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
  await expect(page).toHaveTitle('Lịch sử phòng P101 · Nhà trọ')

  await page.getByRole('link', { name: 'Phòng', exact: true }).first().click()
  await expect(page).toHaveURL(/#\/phong$/)
})

test('375px: rooms and history do not scroll sideways', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.route('**/api/auth/status', (r) => r.fulfill({ json: { needsSetup: false, userId: 1, username: 'chu' } }))
  await page.route('**/api/branches', (r) =>
    r.fulfill({
      json: [{ id: 1, name: 'Nhà chính', address: null, position: 0, rooms: 1, latitude: null, longitude: null }]
    })
  )
  await page.route('**/api/incidents*', (r) => r.fulfill({ json: [] }))
  await page.route('**/api/rooms*', (r) =>
    r.fulfill({ json: [room(5, 'P101', 1, [{ id: 1, name: 'An', phone: '0901', isMain: true }]), room(6, 'T1', 0)] })
  )
  await page.route('**/api/fees*', (r) => r.fulfill({ json: [{ id: 1, name: 'Rác', amount: 20000 }] }))
  await page.route('**/api/rooms/5/history', (r) =>
    r.fulfill({
      json: {
        roomId: 5,
        roomName: 'P101',
        year: 2025,
        firstYear: 2025,
        lastYear: 2025,
        invoices: [inv(1, 2_300_000), inv(2, 700_000, { closing: true, toDate: '2025-03-15' })],
        stays: [{ id: 3, tenantName: 'An', movedIn: '2025-01-10', movedOut: null, isOpen: true }]
      }
    })
  )
  const fits = () => page.locator('main').evaluate((m) => m.scrollWidth <= m.clientWidth)
  await page.goto('/#/phong')
  await expect(page.locator('.r-who').first()).toBeVisible()
  expect(await fits()).toBe(true)
  await page.goto('/#/phong/5')
  await expect(page.getByText('2 hóa đơn')).toBeVisible()
  expect(await fits()).toBe(true)
})

test('rooms: search, status chip and floor filter, with no overflow at 375px', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.route('**/api/auth/status', (r) => r.fulfill({ json: { needsSetup: false, userId: 1, username: 'chu' } }))
  await page.route('**/api/branches', (r) =>
    r.fulfill({ json: [{ id: 1, name: 'Nhà chính', address: null, position: 0, rooms: 3 }] })
  )
  await page.route('**/api/incidents*', (r) => r.fulfill({ json: [] }))
  await page.route('**/api/rooms*', (r) =>
    r.fulfill({
      json: [
        room(1, 'P101', 1, [{ id: 1, name: 'Nguyễn Ân', phone: '0901 234 567', isMain: true }]),
        room(2, 'P201', 2),
        room(3, 'T1', 0)
      ]
    })
  )
  await page.route('**/api/fees*', (r) => r.fulfill({ json: [] }))
  await page.goto('/#/phong')
  await page.getByRole('searchbox', { name: 'Tìm phòng' }).fill('nguyen an')
  await expect(page.locator('.r-no')).toHaveText(['P101'])
  await expect(page.getByText('Hiện 1 / 3 phòng')).toBeVisible()
  await page.getByRole('searchbox', { name: 'Tìm phòng' }).fill('')
  await page.getByRole('button', { name: /^Trống/ }).click()
  await page.getByRole('combobox', { name: 'Tầng' }).selectOption('2')
  await expect(page.locator('.r-no')).toHaveText(['P201'])
  expect(await page.locator('main').evaluate((m) => m.scrollWidth <= m.clientWidth)).toBe(true)
  await page.getByRole('searchbox', { name: 'Tìm phòng' }).fill('zzz')
  await page.getByRole('button', { name: 'Xóa bộ lọc' }).click()
  await expect(page.locator('.r-no')).toHaveCount(3)
})

for (const width of [768, 1024, 1180]) {
  test(`${width}px: a long name never runs over the next column and nothing scrolls sideways`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await page.route('**/api/auth/status', (r) =>
      r.fulfill({ json: { needsSetup: false, userId: 1, username: 'chu' } })
    )
    await page.route('**/api/branches', (r) =>
      r.fulfill({ json: [{ id: 1, name: 'Nhà chính', address: null, position: 0, rooms: 1 }] })
    )
    const people = ['Trần Thị Thanh Bình Nguyên', 'Lan'].map((name, i) => ({ id: i + 1, name, isMain: i === 0 }))
    await page.route('**/api/incidents*', (r) => r.fulfill({ json: [] }))
    await page.route('**/api/rooms*', (r) => r.fulfill({ json: [room(1, 'P101', 1, people)] }))
    await page.route('**/api/fees*', (r) => r.fulfill({ json: [] }))
    await page.goto('/#/phong')
    const who = page.locator('.r-who')
    await expect(who).toContainText('và 1 người nữa')
    expect(await who.evaluate((c) => c.scrollWidth <= c.clientWidth)).toBe(true)
    const list = page.locator('[data-slot=table-container], ul.rows')
    expect(await list.evaluate((c) => c.scrollWidth <= c.clientWidth)).toBe(true)
  })
}

for (const width of [375, 1360]) {
  test(`${width}px: Phòng and Người thuê start right under the heading, the same way`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await page.route('**/api/auth/status', (r) =>
      r.fulfill({ json: { needsSetup: false, userId: 1, username: 'chu' } })
    )
    await page.route('**/api/branches', (r) =>
      r.fulfill({ json: [{ id: 1, name: 'Nhà chính', address: null, position: 0, rooms: 1 }] })
    )
    const person = { id: 1, name: 'An', phone: null, idNumber: null, roomId: 1, roomName: 'P101', isMain: true }
    await page.route('**/api/tenants*', (r) => r.fulfill({ json: [person] }))
    await page.route('**/api/incidents*', (r) => r.fulfill({ json: [] }))
    await page.route('**/api/rooms*', (r) => r.fulfill({ json: [room(1, 'P101', 1)] }))
    await page.route('**/api/fees*', (r) => r.fulfill({ json: [] }))
    const gap = async (path: string, search: string) => {
      await page.goto(path)
      const box = page.getByRole('searchbox', { name: search })
      await expect(box).toBeVisible()
      // the page rises in: measure once it is still
      await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)))
      const head = (await page.locator('.page-head').boundingBox())!
      return (await box.boundingBox())!.y - (head.y + head.height)
    }
    const rooms = await gap('/#/phong', 'Tìm phòng')
    const tenants = await gap('/#/nguoi-thue', 'Tìm người thuê')
    expect(rooms).toBeGreaterThanOrEqual(0)
    expect(rooms).toBeLessThanOrEqual(17)
    expect(Math.abs(rooms - tenants)).toBeLessThanOrEqual(1)
  })
}

test('a 30-character room name covers nothing at 360px, and the table cuts it with an ellipsis', async ({ page }) => {
  const name = 'QA_20261225_<b>XSS</b>\'"_ABCDE' // 30 characters, no spaces to wrap at
  await page.route('**/api/auth/status', (r) => r.fulfill({ json: { needsSetup: false, userId: 1, username: 'chu' } }))
  await page.route('**/api/branches', (r) =>
    r.fulfill({ json: [{ id: 1, name: 'Nhà chính', address: null, position: 0, rooms: 1 }] })
  )
  await page.route('**/api/incidents*', (r) => r.fulfill({ json: [] }))
  await page.route('**/api/fees*', (r) => r.fulfill({ json: [] }))
  await page.route('**/api/rooms*', (r) => r.fulfill({ json: [room(1, name, 1)] }))
  await page.setViewportSize({ width: 360, height: 740 })
  await page.goto('/#/phong')
  const card = page.locator('.rrow')
  await expect(card.locator('.r-no')).toHaveText(name)
  expect(name).toHaveLength(30)
  // the name, the status and the rent stay inside the card and apart
  const box = async (css: string) => (await card.locator(css).first().boundingBox())!
  const [all, no, sum, badge] = [
    (await card.boundingBox())!,
    await box('.r-no'),
    await box('.r-sum'),
    await box('.r-no + *')
  ]
  for (const b of [no, sum, badge]) expect(b.x + b.width).toBeLessThanOrEqual(all.x + all.width)
  expect(no.x + no.width).toBeLessThanOrEqual(badge.x)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)

  await page.setViewportSize({ width: 1366, height: 900 })
  const cell = page.getByTitle(name)
  await expect(cell).toHaveCSS('text-overflow', 'ellipsis')
  expect(await cell.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(true)
  const [own, next] = [(await cell.boundingBox())!, (await page.locator('.r-who').boundingBox())!]
  expect(own.x + own.width).toBeLessThanOrEqual(next.x)
})
