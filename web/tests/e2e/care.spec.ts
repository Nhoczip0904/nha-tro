/// <reference lib="dom" /> // page.evaluate callbacks run in the browser
import { expect, test, type Page } from '@playwright/test'
import { NO_CASH } from './no-cash'

const pad = (n: number) => String(n).padStart(2, '0')
// A local calendar date, days from today.
const day = (days: number) => {
  const d = new Date()
  d.setDate(d.getDate() + days)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

const branches = [{ id: 1, name: 'Nhà chính', address: null, position: 0, rooms: 3 }]
const room = (id: number, name: string, tenant: string | null, contractTo: string | null) => ({
  id,
  branchId: 1,
  name,
  floor: 1,
  monthlyRent: 2_500_000,
  initialElectric: 0,
  initialWater: 0,
  isActive: true,
  hasInvoices: true,
  tenantName: tenant,
  phone: null,
  fees: [],
  tenants: tenant ? [{ id, name: tenant, phone: null, isMain: true }] : [],
  contractFrom: contractTo ? day(-300) : null,
  contractTo
})
const repair = (id: number, roomId: number, title: string, extra: object = {}) => ({
  id,
  roomId,
  roomName: `Phòng 10${roomId}`,
  branchId: 1,
  title,
  reportedOn: day(-4),
  fixedOn: null as string | null,
  cost: 350_000,
  chargeTenant: true,
  invoiceId: null as number | null,
  invoiceMonth: null as string | null,
  ...extra
})

// Every request is answered here; `sent` keeps the writes.
async function mock(page: Page) {
  const rooms = [
    room(1, 'Phòng 101', 'Lan', day(12)),
    room(2, 'Phòng 102', 'Minh', day(-3)),
    room(3, 'Phòng 103', null, null)
  ]
  let repairs = [
    repair(1, 1, 'Vòi nước nhà tắm rỉ'),
    repair(2, 3, 'Bóng đèn hành lang', { cost: 40_000, chargeTenant: false }),
    repair(3, 1, 'Ổ khóa cửa', {
      reportedOn: day(-40),
      fixedOn: day(-30),
      invoiceId: 7,
      invoiceMonth: day(-25).slice(0, 7)
    })
  ]
  const sent: [string, string, unknown][] = []
  await page.route('**/api/**', (r) => {
    const url = new URL(r.request().url())
    const path = url.pathname.replace('/api', '')
    const method = r.request().method()
    if (method !== 'GET') {
      const body = r.request().postDataJSON() as Record<string, unknown> | null
      sent.push([method, path, body])
      const id = Number(path.split('/')[2])
      if (path.endsWith('/contract')) {
        Object.assign(rooms.find((x) => x.id === id) ?? {}, { contractFrom: body?.from, contractTo: body?.to })
      } else if (method === 'POST') {
        repairs.push(repair(9, body?.roomId as number, body?.title as string, body ?? {}))
      } else if (method === 'PUT') {
        Object.assign(repairs.find((x) => x.id === id) ?? {}, body)
      } else {
        repairs = repairs.filter((x) => x.id !== id)
      }
      return r.fulfill({ json: {} })
    }
    const json =
      path === '/auth/status'
        ? { needsSetup: false, userId: 1, username: 'chu' }
        : path === '/branches'
          ? branches
          : path === '/rooms'
            ? rooms
            : path === '/incidents'
              ? repairs.filter((x) => url.searchParams.get('open') !== 'true' || !x.fixedOn)
              : path === '/cashflow'
                ? NO_CASH
                : path === '/stats'
                  ? { collected: 0, outstanding: 0, series: [] }
                  : path === '/invoices'
                    ? { invoices: [], pending: [] }
                    : []
    return r.fulfill({ json })
  })
  return sent
}
const fits = (page: Page) => page.locator('main').evaluate((m) => m.scrollWidth <= m.clientWidth)

// WCAG contrast of an element's text against the card under it, in whatever colour space the CSS uses.
const contrast = (page: Page, text: string) =>
  page
    .locator('.attention')
    .getByText(text)
    .evaluate((el) => {
      const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
      const lum = (color: string) => {
        ctx.fillStyle = color
        ctx.fillRect(0, 0, 1, 1)
        const [r, g, b] = [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)].map((v) => {
          const c = v / 255
          return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
        })
        return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
      }
      const card = el.closest('.attention')!
      const [hi, lo] = [lum(getComputedStyle(el).color), lum(getComputedStyle(card).backgroundColor)].sort(
        (a, b) => b - a
      )
      return (hi! + 0.05) / (lo! + 0.05)
    })

for (const scheme of ['light', 'dark'] as const) {
  test(`${scheme}: the contract lines are readable in their warning colours`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await mock(page)
    await page.goto('/#/tong-quan')
    for (const line of ['Hợp đồng còn 12 ngày', 'Hợp đồng hết hạn 3 ngày trước']) {
      expect(await contrast(page, line)).toBeGreaterThanOrEqual(4.5)
    }
  })
}

for (const width of [375, 1360]) {
  test(`${width}px: Cần để ý leads to the contract form, which saves the later date`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    const sent = await mock(page)
    await page.goto('/#/tong-quan')
    const block = page.locator('.attention')
    await expect(block.getByRole('listitem')).toHaveCount(3)
    await expect(block).toContainText('Hợp đồng hết hạn 3 ngày trước')
    await expect(block).toContainText('Hợp đồng còn 12 ngày')
    await expect(block).toContainText('2 chỗ hỏng chưa sửa')
    expect(await fits(page)).toBe(true)
    // under the debt list and the four numbers, above the rooms
    const top = async (selector: string) => (await page.locator(selector).boundingBox())!
    const at = await top('.attention')
    for (const above of ['#tq-viec', '.kpis']) {
      const box = await top(above)
      expect(at.y).toBeGreaterThanOrEqual(box.y + box.height)
    }
    expect((await top('#tq-phong')).y).toBeGreaterThanOrEqual(at.y + at.height)

    await block.getByRole('link', { name: 'Gia hạn hợp đồng Phòng 101' }).click()
    const form = page.getByRole('form', { name: 'Hợp đồng phòng Phòng 101' })
    await expect(form.getByLabel(/^Đến ngày/)).toBeFocused()
    await expect(form.getByLabel(/^Đến ngày/)).toBeInViewport()
    await form.getByRole('button', { name: 'Thêm 1 năm' }).click()
    const to = await form.getByLabel(/^Đến ngày/).inputValue()
    expect(Number(to.slice(0, 4))).toBe(Number(day(12).slice(0, 4)) + 1)
    await form.getByRole('button', { name: 'Lưu', exact: true }).click()
    await expect(page.getByText('Đã lưu hợp đồng phòng Phòng 101.')).toBeVisible()
    await expect(form).toBeHidden()
    await page
      .locator('#more-1')
      .getByRole('button', { name: /^Đổi ngày/ })
      .click()
    expect(sent).toEqual([['PUT', '/rooms/1/contract', { from: day(-300), to }]])
    for (const control of await form.locator('input, button').all()) {
      expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    }
    expect(await fits(page)).toBe(true)
  })

  test(`${width}px: repairs are listed, ticked, recorded, edited and deleted`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    const sent = await mock(page)
    await page.goto('/#/tong-quan')
    await page.getByRole('link', { name: 'Xem chỗ hỏng chưa sửa' }).click()
    // both rooms with something broken are open, the first one's heading has the focus
    const headings = page.getByRole('heading', { name: 'Sửa chữa' })
    await expect(headings).toHaveCount(2)
    await expect(headings.first()).toBeFocused()

    const items = page.locator('.care li').filter({ visible: true })
    const tap = items.filter({ hasText: 'Vòi nước' })
    await expect(tap).toContainText('chưa sửa')
    await tap.getByRole('checkbox').check()
    await expect(tap).toContainText('Đã sửa')
    const locked = items.filter({ hasText: 'Ổ khóa' })
    await expect(locked).toContainText('đã vào hóa đơn tháng')
    await locked.getByRole('button', { name: /^Sửa/ }).click()
    await expect(page.getByRole('form', { name: /^Sửa chỗ hỏng/ }).getByRole('button', { name: /^Xóa/ })).toHaveCount(0)
    await page.getByRole('button', { name: 'Hủy' }).click()

    const add = page.locator('#more-1')
    await add.getByRole('button', { name: /^Ghi chỗ hỏng/ }).click()
    await add.getByLabel('Hỏng gì').fill('Máy lạnh không mát')
    await add.getByLabel('Tiền sửa (đ)').fill('1200000')
    await add.getByRole('button', { name: 'Ghi lại' }).click()
    await expect(items.filter({ hasText: 'Máy lạnh' })).toContainText('1.200.000 đ')
    await expect(add.getByRole('button', { name: /^Ghi chỗ hỏng/ })).toBeFocused()

    await page.getByRole('button', { name: 'Sửa Máy lạnh không mát' }).click()
    const panel = page.getByRole('form', { name: /^Sửa chỗ hỏng/ })
    for (const control of await panel.locator('input:not([type=checkbox]), button').all()) {
      expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    }
    await panel.getByLabel('Hỏng gì').fill('Máy lạnh kêu to')
    expect(await panel.evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(true)
    await panel.getByRole('button', { name: 'Lưu', exact: true }).click()
    await expect(panel).toBeHidden()
    await expect(page.getByRole('button', { name: 'Sửa Máy lạnh kêu to' })).toBeFocused()

    await page.getByRole('button', { name: 'Sửa Máy lạnh kêu to' }).click()
    await panel.getByRole('button', { name: 'Xóa Máy lạnh kêu to' }).click()
    await page.getByRole('alertdialog').getByRole('button', { name: 'Xóa' }).click()
    await expect(panel).toBeHidden()
    await expect(items.filter({ hasText: 'Máy lạnh' })).toHaveCount(0)
    expect(sent.map(([m, p]) => `${m} ${p}`)).toEqual([
      'PUT /incidents/1',
      'POST /incidents',
      'PUT /incidents/9',
      'DELETE /incidents/9'
    ])
    for (const control of await add
      .locator('.care button, .care input:not([type=checkbox]), .care label.check')
      .all()) {
      expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    }
    expect(await fits(page)).toBe(true)
  })
}

test('turning the phone keeps what was typed', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await mock(page)
  await page.goto('/#/tong-quan')
  await page.getByRole('link', { name: 'Xem chỗ hỏng chưa sửa' }).click()
  await page
    .locator('#more-1')
    .getByRole('button', { name: /^Ghi chỗ hỏng/ })
    .click()
  const title = page.locator('#more-1').getByLabel('Hỏng gì')
  await title.fill('Cửa sổ kẹt')
  await page
    .locator('#more-1')
    .getByRole('button', { name: /^(Đổi|Ghi) ngày/ })
    .click()
  const to = page.locator('#more-1').getByLabel(/^Đến ngày/)
  await to.fill(day(200))
  for (const [width, height] of [
    [844, 390],
    [390, 844]
  ] as const) {
    await page.setViewportSize({ width, height })
    await expect(title).toHaveValue('Cửa sổ kẹt')
    await expect(to).toHaveValue(day(200))
  }
})
