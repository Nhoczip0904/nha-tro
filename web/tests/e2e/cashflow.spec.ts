/// <reference lib="dom" /> // page.evaluate callbacks run in the browser
import { expect, test } from '@playwright/test'

const branch = (id: number, name: string) => ({
  id,
  name,
  address: null,
  position: id,
  rooms: 4,
  latitude: null,
  longitude: null
})
const expense = {
  source: 'expense',
  id: 7,
  roomId: null,
  branchId: 1,
  kind: 'rent',
  name: 'Thuê nhà',
  date: '',
  amount: 987_654_000,
  repeats: true,
  note: 'Hợp đồng ba năm với chủ đất, trả vào đầu tháng',
  version: 3
}

// Money in, money out, what is left: a page of one branch and one of all, at phone and computer width.
for (const [width, colorScheme] of [
  [360, 'light'],
  [360, 'dark'],
  [1280, 'light'],
  [1280, 'dark']
] as const) {
  test(`${width}px ${colorScheme}: all branches, one branch, add and change an expense`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await page.emulateMedia({ colorScheme })
    const sent: { method: string; path: string; body: Record<string, unknown> }[] = []
    await page.route('**/api/**', (r) => {
      const req = r.request()
      const url = new URL(req.url())
      const path = url.pathname
      if (path === '/api/auth/status') return r.fulfill({ json: { needsSetup: false, userId: 1, username: 'chu' } })
      if (path === '/api/branches') return r.fulfill({ json: [branch(1, 'Nhà Lê Lợi'), branch(2, 'Nhà Hoa Sữa')] })
      if (path === '/api/invoices') return r.fulfill({ json: { invoices: [], pending: [] } })
      if (path === '/api/cashflow') {
        const month = url.searchParams.get('month') as string
        const one = url.searchParams.has('branchId')
        const sum = { collected: 1_300_000_000, spent: 1_334_567_000, profit: -34_567_000, powerMissing: true }
        return r.fulfill({
          json: {
            month,
            ...sum,
            depositKept: 500_000,
            outstanding: 2_490_000,
            items: one ? [{ ...expense, date: `${month}-01` }] : [],
            series: Array.from({ length: 12 }, (_, i) => ({ month: `2026-${String(i + 1).padStart(2, '0')}`, ...sum })),
            branches: one ? null : [1, 2].map((id) => ({ id, name: id === 1 ? 'Nhà Lê Lợi' : 'Nhà Hoa Sữa', ...sum }))
          }
        })
      }
      if (path.startsWith('/api/expenses')) {
        sent.push({ method: req.method(), path, body: req.postDataJSON() })
        return r.fulfill({ json: { ...expense, version: 4 } })
      }
      return r.fulfill({ json: [] })
    })
    const fits = async () =>
      expect(
        await page.evaluate(() =>
          [document.documentElement, document.querySelector('main') as Element].every(
            (el) => el.scrollWidth <= el.clientWidth
          )
        )
      ).toBe(true)
    const main = page.locator('main')

    await page.goto('/')
    await page.getByRole('button', { name: 'Tổng hợp tất cả chi nhánh' }).click()
    await page.getByRole('navigation', { name: 'Chính' }).getByRole('link', { name: 'Thu chi' }).click()
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Thu chi')
    await expect(main).toContainText('Cộng 2 chi nhánh')
    await expect(main).toContainText('Chưa có khoản chi chung nào.')
    await fits()

    await main.getByText('Nhà Lê Lợi').click()
    await expect(main).toContainText('Chưa có tiền điện tháng này, nên lỗ đang thấp hơn thật.')
    await expect(main).toContainText('Khách còn nợ')
    await fits()
    // six names in the bottom menu, none wider than its place
    for (const link of await page.getByRole('navigation', { name: 'Chính' }).getByRole('link').all()) {
      expect(await link.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true)
    }

    await page.getByRole('button', { name: 'Thêm khoản chi' }).click()
    const dlg = page.locator('#modal')
    await dlg.getByText('Internet', { exact: true }).click()
    await dlg.getByLabel(/Số tiền/).fill('250000')
    const save = await dlg.getByRole('button', { name: /^Lưu/ }).boundingBox()
    expect(Math.round(save?.height ?? 0)).toBeGreaterThanOrEqual(44)
    await fits()
    await dlg.getByRole('button', { name: /^Lưu/ }).click()
    await expect(page.getByText('Đã lưu khoản chi.')).toBeVisible()
    expect(sent[0]).toMatchObject({
      method: 'POST',
      path: '/api/expenses',
      body: { branchId: 1, kind: 'internet', amount: 250000, repeats: false, note: null }
    })

    await main.getByRole('button', { name: /Sửa Thuê nhà/ }).click()
    await expect(dlg).toContainText('trở đi, kể cả các tháng sau đã sửa riêng.')
    await dlg.getByRole('button', { name: /^Lưu/ }).click()
    await expect.poll(() => sent.length).toBe(2)
    expect(sent[1]).toMatchObject({
      method: 'PUT',
      path: '/api/expenses/7',
      body: { version: 3, amount: 987_654_000 }
    })
  })
}
