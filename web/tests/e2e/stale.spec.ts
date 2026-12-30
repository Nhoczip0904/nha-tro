import { expect, test } from '@playwright/test'

const MESSAGE = 'Dữ liệu đã được sửa ở nơi khác. Tải lại rồi sửa tiếp.'
const room = {
  id: 5,
  branchId: 1,
  version: 1,
  name: 'P201',
  floor: 2,
  monthlyRent: 3000000,
  initialElectric: 0,
  initialWater: 0,
  isActive: true,
  tenantName: null,
  hasInvoices: false,
  fees: [],
  tenants: []
}

// FEAT-02: a mocked 409 keeps what was typed until "Tải lại", which opens the form on the newer record.
for (const width of [375, 1360]) {
  test(`${width}px: an outdated room form is refused, reloads and saves`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    let now = room
    const sent: { version: number; monthlyRent: number }[] = []
    await page.route('**/api/auth/status', (r) =>
      r.fulfill({ json: { needsSetup: false, userId: 1, username: 'chu' } })
    )
    await page.route('**/api/branches', (r) =>
      r.fulfill({
        json: [{ id: 1, name: 'Nhà chính', address: null, position: 0, rooms: 1, latitude: null, longitude: null }]
      })
    )
    await page.route('**/api/incidents*', (r) => r.fulfill({ json: [] }))
    await page.route('**/api/fees*', (r) => r.fulfill({ json: [] }))
    await page.route('**/api/rooms*', (r) => r.fulfill({ json: [now] }))
    await page.route('**/api/rooms/5/deposits', (r) => r.fulfill({ json: [] }))
    await page.route('**/api/rooms/5', (r) => {
      sent.push(r.request().postDataJSON())
      if (sent.length > 1) return r.fulfill({ json: now })
      now = { ...room, version: 2, monthlyRent: 4000000 }
      return r.fulfill({ status: 409, json: { error: MESSAGE, code: 'stale' } })
    })

    await page.goto('/#/phong')
    await page.getByRole('button', { name: /^Sửa\s*phòng P201$/ }).click()
    const dlg = page.locator('#modal')
    const rent = dlg.getByLabel('Tiền thuê mỗi tháng (đ)')
    await rent.fill('5000000')
    await dlg.getByRole('button', { name: 'Lưu phòng' }).click()
    await expect(dlg.getByRole('alert').filter({ hasText: MESSAGE })).toBeVisible()
    await expect(rent).toHaveValue('5.000.000')
    const reload = dlg.getByRole('button', { name: 'Tải lại' })
    await expect(reload).toBeInViewport()
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)

    await reload.click()
    await expect(rent).toHaveValue('4.000.000')
    await expect(dlg.getByText(MESSAGE)).toHaveCount(0)
    await dlg.getByRole('button', { name: 'Lưu phòng' }).click()
    await expect(dlg).toHaveCount(0)
    expect(sent.map((b) => b.version)).toEqual([1, 2])
  })
}

// The invoice form lives in the page, not in a dialog: "Tải lại" must draw it anew on the refetched invoice.
test('375px: an outdated invoice edit is refused, reloads and saves', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 })
  const invoice = {
    id: 7,
    version: 1,
    branchId: 1,
    roomId: 5,
    roomName: 'P201',
    month: '2026-12',
    tenantName: 'An',
    phone: null,
    rent: 3000000,
    oldElectric: 100,
    newElectric: 110,
    electricPrice: 3500,
    oldWater: 20,
    newWater: 25,
    waterPrice: 15000,
    fees: [],
    total: 3110000,
    paidAt: null,
    paid: 0,
    payments: [],
    oldDebt: [],
    isLatest: true,
    canDelete: true,
    closing: false,
    fromDate: null,
    toDate: null,
    days: 31,
    monthDays: 31
  }
  let now = invoice
  const sent: { version: number }[] = []
  await page.route('**/api/auth/status', (r) => r.fulfill({ json: { needsSetup: false, userId: 1, username: 'chu' } }))
  await page.route('**/api/branches', (r) =>
    r.fulfill({
      json: [{ id: 1, name: 'Nhà chính', address: null, position: 0, rooms: 1, latitude: null, longitude: null }]
    })
  )
  await page.route('**/api/settings*', (r) => r.fulfill({ json: { electricPrice: 3500, waterPrice: 15000 } }))
  await page.route('**/api/fees*', (r) => r.fulfill({ json: [] }))
  await page.route('**/api/rooms*', (r) => r.fulfill({ json: [{ ...room, tenantName: 'An' }] }))
  await page.route('**/api/invoices?month=*', (r) => r.fulfill({ json: { invoices: [now], pending: [] } }))
  await page.route('**/api/invoices/7', (r) => {
    sent.push(r.request().postDataJSON())
    if (sent.length > 1) return r.fulfill({ json: now })
    now = { ...invoice, version: 2, newElectric: 130 }
    return r.fulfill({ status: 409, json: { error: MESSAGE, code: 'stale' } })
  })

  await page.goto('/#/hoa-don')
  await page.locator('[data-tile="5"]').click()
  await page.locator('[data-k="edit-7"]').click()
  const electric = page.getByLabel('Số điện mới')
  await electric.fill('150')
  await page.getByRole('button', { name: 'Lưu thay đổi' }).click()
  await expect(page.getByRole('alert').filter({ hasText: MESSAGE })).toBeVisible()
  await expect(electric).toHaveValue('150')
  await page.getByRole('button', { name: 'Tải lại' }).click()
  await expect(electric).toHaveValue('130')
  await expect(page.getByText(MESSAGE)).toHaveCount(0)
  await page.getByRole('button', { name: 'Lưu thay đổi' }).click()
  await expect.poll(() => sent.map((b) => b.version)).toEqual([1, 2])
})
