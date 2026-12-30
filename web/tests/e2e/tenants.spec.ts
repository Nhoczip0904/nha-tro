import { expect, test } from '@playwright/test'

const person = {
  id: 1,
  name: 'Nguyễn Văn An',
  phone: '0901234567',
  idNumber: null,
  roomId: 5,
  roomName: 'P201',
  isMain: true
}
const room = {
  id: 5,
  name: 'P201',
  floor: 2,
  isActive: true,
  tenantName: person.name,
  tenants: [{ id: 1, name: person.name, phone: null, isMain: true }]
}
const pending = {
  branchId: 1,
  electricPrice: 3500,
  waterPrice: 15000,
  roomId: 5,
  roomName: 'P201',
  tenantName: person.name,
  monthlyRent: 3100000,
  oldElectric: 100,
  oldWater: 10,
  fees: [],
  days: 31,
  monthDays: 31
}

test('move-out with a closing bill', async ({ page }) => {
  let put: Record<string, unknown> | undefined
  await page.route('**/api/auth/status', (r) => r.fulfill({ json: { needsSetup: false, userId: 1, username: 'chu' } }))
  await page.route('**/api/branches', (r) =>
    r.fulfill({
      json: [{ id: 1, name: 'Nhà chính', address: null, position: 0, rooms: 1, latitude: null, longitude: null }]
    })
  )
  await page.route('**/api/tenants*', (r) => r.fulfill({ json: [person] }))
  await page.route('**/api/rooms*', (r) => r.fulfill({ json: [room] }))
  await page.route('**/api/rooms/5/deposits', (r) => r.fulfill({ json: [] }))
  await page.route('**/api/settings*', (r) => r.fulfill({ json: { electricPrice: 3500, waterPrice: 15000 } }))
  await page.route('**/api/invoices?*', (r) => r.fulfill({ json: { pending: [pending] } }))
  await page.route('**/api/tenants/1', (r) => {
    put = r.request().postDataJSON()
    return r.fulfill({ json: { ...person, roomId: null, closingInvoiceId: 9 } })
  })
  await page.goto('/#/nguoi-thue')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Người thuê')
  await page.getByRole('heading', { name: person.name }).click()
  await page.getByRole('button', { name: /^Trả phòng/ }).click()
  const dlg = page.locator('#modal')
  await expect(dlg.getByLabel('Ngày trả phòng', { exact: false }).first()).toBeFocused()
  await dlg.getByLabel('Số điện mới lúc trả phòng').fill('110')
  await dlg.getByLabel('Số nước mới lúc trả phòng').fill('12')
  await expect(dlg.locator('output.total')).not.toHaveText('')
  await dlg.getByRole('button', { name: 'Trả phòng' }).click()
  await expect(
    page.locator('[data-sonner-toast]').filter({ hasText: 'Đã trả phòng P201 và lập hóa đơn trả phòng' })
  ).toBeVisible()
  expect(put).toMatchObject({ roomId: null, bill: { newElectric: 110, newWater: 12, fees: [] } })
})

test('focus returns to the button that opened a dialog', async ({ page }) => {
  await page.route('**/api/auth/status', (r) => r.fulfill({ json: { needsSetup: false, userId: 1, username: 'chu' } }))
  await page.route('**/api/branches', (r) =>
    r.fulfill({
      json: [{ id: 1, name: 'Nhà chính', address: null, position: 0, rooms: 1, latitude: null, longitude: null }]
    })
  )
  await page.route('**/api/tenants*', (r) => r.fulfill({ json: [person] }))
  await page.route('**/api/rooms*', (r) => r.fulfill({ json: [room] }))
  await page.goto('/#/nguoi-thue')
  await page.getByRole('heading', { name: person.name }).click()
  const edit = page.getByRole('button', { name: /^Sửa/ })
  await edit.click()
  await page.locator('#modal').getByRole('button', { name: 'Hủy' }).click()
  await expect(edit).toBeFocused()
  const out = page.getByRole('button', { name: /^Trả phòng/ })
  await out.click()
  await page.keyboard.press('Escape')
  await expect(out).toBeFocused()
  const add = page.getByRole('button', { name: 'Thêm người thuê' })
  await add.click()
  await page.keyboard.press('Escape')
  await expect(add).toBeFocused()
})

test('"/" focuses the search; no horizontal scroll at 375px', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 })
  await page.route('**/api/auth/status', (r) => r.fulfill({ json: { needsSetup: false, userId: 1, username: 'chu' } }))
  await page.route('**/api/branches', (r) =>
    r.fulfill({
      json: [{ id: 1, name: 'Nhà chính', address: null, position: 0, rooms: 1, latitude: null, longitude: null }]
    })
  )
  await page.route('**/api/tenants*', (r) => r.fulfill({ json: [person] }))
  await page.route('**/api/rooms*', (r) => r.fulfill({ json: [room] }))
  await page.goto('/#/nguoi-thue')
  await expect(page.getByRole('heading', { name: person.name })).toBeVisible()
  await page.keyboard.press('/')
  await expect(page.getByRole('searchbox', { name: 'Tìm người thuê' })).toBeFocused()
  const fits = await page.locator('main').evaluate((m) => m.scrollWidth <= m.clientWidth)
  expect(fits).toBe(true)
})

test('move out the whole room: one POST, toast, focus off the body', async ({ page }) => {
  let post: Record<string, unknown> | undefined
  const bila = { id: 2, name: 'Trần Thị Bình', phone: null, idNumber: null, roomId: 5, roomName: 'P201', isMain: false }
  const two = {
    ...room,
    tenants: [...room.tenants, { id: 2, name: bila.name, phone: null, isMain: false }]
  }
  await page.route('**/api/auth/status', (r) => r.fulfill({ json: { needsSetup: false, userId: 1, username: 'chu' } }))
  await page.route('**/api/branches', (r) =>
    r.fulfill({
      json: [{ id: 1, name: 'Nhà chính', address: null, position: 0, rooms: 1, latitude: null, longitude: null }]
    })
  )
  await page.route('**/api/tenants*', (r) => r.fulfill({ json: [person, bila] }))
  await page.route('**/api/rooms*', (r) => r.fulfill({ json: [two] }))
  await page.route('**/api/rooms/5/deposits', (r) => r.fulfill({ json: [] }))
  await page.route('**/api/settings*', (r) => r.fulfill({ json: { electricPrice: 3500, waterPrice: 15000 } }))
  await page.route('**/api/invoices?*', (r) => r.fulfill({ json: { pending: [pending] } }))
  await page.route('**/api/rooms/5/move-out', (r) => {
    post = r.request().postDataJSON()
    return r.fulfill({ json: { tenants: [], closingInvoiceId: 9 } })
  })
  await page.goto('/#/nguoi-thue')
  await page.getByRole('heading', { name: person.name }).click()
  const open = page.getByRole('button', { name: /^Trả cả phòng/ })
  await open.click()
  const dlg = page.locator('#modal')
  await expect(dlg.getByText(bila.name)).toBeVisible()
  await dlg.getByLabel('Số điện mới lúc trả phòng').fill('110')
  await dlg.getByLabel('Số nước mới lúc trả phòng').fill('12')
  await dlg.getByRole('button', { name: 'Trả cả phòng' }).click()
  await expect(
    page.locator('[data-sonner-toast]').filter({ hasText: 'Đã trả phòng P201 và lập hóa đơn trả phòng' })
  ).toBeVisible()
  expect(post).toMatchObject({ bill: { newElectric: 110, newWater: 12, fees: [] } })
  await expect(dlg).toHaveCount(0)
  await expect(page.locator('body')).not.toBeFocused() // the opener is not guaranteed to survive; focus falls back to the person's card or the page
})

test('a long room name leaves room for the person at 360px', async ({ page }) => {
  const roomName = 'Phòng tầng trệt sát cổng số 12B'.slice(0, 30)
  await page.setViewportSize({ width: 360, height: 740 })
  await page.route('**/api/auth/status', (r) => r.fulfill({ json: { needsSetup: false, userId: 1, username: 'chu' } }))
  await page.route('**/api/branches', (r) =>
    r.fulfill({
      json: [{ id: 1, name: 'Nhà chính', address: null, position: 0, rooms: 1, latitude: null, longitude: null }]
    })
  )
  await page.route('**/api/tenants*', (r) =>
    r.fulfill({
      json: [
        { ...person, roomName },
        { ...person, id: 2, name: 'Tên rất dài '.repeat(8).trim() }
      ]
    })
  )
  await page.route('**/api/rooms*', (r) => r.fulfill({ json: [{ ...room, name: roomName }] }))
  await page.route('**/api/settings*', (r) => r.fulfill({ json: { electricPrice: 3500, waterPrice: 15000 } }))
  await page.goto('/#/nguoi-thue')
  const name = page.getByRole('heading', { level: 3, name: person.name })
  await expect(name).toBeVisible()
  expect((await name.boundingBox())!.width).toBeGreaterThan(90)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
})
