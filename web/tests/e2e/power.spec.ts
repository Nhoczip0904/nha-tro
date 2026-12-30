/// <reference lib="dom" /> // page.evaluate callbacks run in the browser
import { expect, test } from '@playwright/test'

// FEAT-01: the month's electricity next to the power company's bill. It only compares.
for (const [width, colorScheme] of [
  [375, 'light'],
  [375, 'dark'],
  [1360, 'light'],
  [1360, 'dark']
] as const) {
  test(`${width}px ${colorScheme}: enter the power bill, see by how much the rooms pay more, delete it`, async ({
    page
  }) => {
    await page.setViewportSize({ width, height: 800 })
    await page.emulateMedia({ colorScheme })
    const billed = { billedKwh: 180, billedAmount: 540_000 }
    const none = { kwh: null, amount: null, version: null, over: null, ...billed }
    let now: object = none
    const sent: unknown[] = []
    await page.route('**/api/**', (r) => {
      const req = r.request()
      const path = new URL(req.url()).pathname
      if (path === '/api/auth/status') return r.fulfill({ json: { needsSetup: false, userId: 1, username: 'chu' } })
      if (path === '/api/branches') {
        return r.fulfill({
          json: [{ id: 1, name: 'Nhà chính', address: null, position: 0, rooms: 1, latitude: null, longitude: null }]
        })
      }
      if (path === '/api/settings') return r.fulfill({ json: { electricPrice: 3000, waterPrice: 15000 } })
      if (path === '/api/invoices') return r.fulfill({ json: { invoices: [], pending: [] } })
      if (path === '/api/power-bill') {
        if (req.method() === 'GET') return r.fulfill({ json: now })
        if (req.method() === 'DELETE') {
          now = none
          return r.fulfill({ status: 204 })
        }
        sent.push(req.postDataJSON())
        now = { kwh: 170, amount: 500_000, version: 1, over: 40_000, ...billed }
        return r.fulfill({ json: now })
      }
      return r.fulfill({ json: [] })
    })
    const fits = async () =>
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width)
    const tall = async (name: string | RegExp) =>
      expect(Math.round((await page.getByRole('button', { name }).boundingBox())!.height)).toBeGreaterThanOrEqual(44)
    const shot = (name: string) =>
      page.screenshot({ path: `../../shots/power-${name}-${width}-${colorScheme}.png`, animations: 'disabled' })

    await page.goto('/#/hoa-don')
    const card = page.getByRole('region', { name: 'Đối chiếu tiền điện' })
    await expect(card).toContainText('Điện đã tính cho phòng: 540.000 đ (180 kWh)')
    await expect(card).toContainText('Hóa đơn điện lực: chưa đối chiếu')
    await tall('Nhập hóa đơn điện lực')
    await fits()
    await shot('none')

    await card.getByRole('button', { name: 'Nhập hóa đơn điện lực' }).click()
    const dlg = page.locator('#modal')
    await dlg.getByLabel('Số điện (kWh)').fill('170')
    await dlg.getByLabel('Số tiền (đ)').fill('500000')
    await tall('Lưu')
    await fits()
    await shot('form')
    await dlg.getByRole('button', { name: 'Lưu' }).click()
    await expect(dlg).toHaveCount(0)
    expect(sent).toMatchObject([{ branchId: 1, kwh: 170, amount: 500_000, version: null }])
    await expect(card).toContainText('Hóa đơn điện lực: 500.000 đ (170 kWh)')
    await expect(card).toContainText('Chênh lệch: +40.000 đ')
    await fits()
    await shot('over')

    await card.getByRole('button', { name: 'Sửa hóa đơn điện lực' }).click()
    await tall('Xóa')
    await dlg.getByRole('button', { name: 'Xóa' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Xóa' }).click()
    await expect(card).toContainText('chưa đối chiếu')
  })
}
