/// <reference lib="dom" /> // page.evaluate callbacks run in the browser
import { expect, test, type Page } from '@playwright/test'
import { lastMonth, mockServer, thisMonth } from './money-mock'

const n = (ym: string) => Number(ym.slice(5))
const toast = (page: Page, text: string) => page.locator('[data-sonner-toast]').filter({ hasText: text })
const debtCard = (page: Page) => page.locator('#tq-viec')

test('collect from the overview: part first, then the rest', async ({ page }) => {
  const server = await mockServer(page)
  await page.goto('/#/tong-quan')
  const card = debtCard(page)
  await expect(card.getByRole('heading', { name: 'Còn nợ, tính mọi tháng' })).toBeVisible()
  await expect(card).toContainText('4.840.000 đ')
  await expect(card).toContainText('Nợ 2 tháng: tháng')

  await card.getByRole('button', { name: /^Thu tiền/ }).click()
  const amount = card.getByLabel('Khách đưa (đ)')
  await expect(amount).toBeFocused()
  await amount.fill('5000000')
  await expect(card.getByText('Nhiều hơn số còn nợ (4.840.000 đ).')).toBeVisible()
  await expect(card.getByRole('button', { name: 'Thu', exact: true })).toBeDisabled()
  await amount.fill('3000000')
  await expect(card.getByRole('status')).toContainText(`Trừ tháng ${n(lastMonth)}`)
  await expect(card.getByRole('status')).toContainText('580.000 đ, còn 1.840.000 đ.')
  await card.getByRole('button', { name: 'Thu 3.000.000 đ' }).click()

  await expect(toast(page, 'Đã thu 3.000.000 đ')).toBeVisible()
  await expect(card).toContainText(`Nợ tháng ${n(thisMonth)}, đã trả một phần`)
  await expect(card).toContainText('1.840.000 đ')

  await card.getByRole('button', { name: /^Thu tiền/ }).click()
  await card.getByRole('button', { name: /^Thu đủ/ }).click()
  await expect(card.getByText('Không có việc nào cần làm.')).toBeVisible()
  expect(server.sent.map((s) => s.body?.amount)).toEqual([3_000_000, 1_840_000])
  expect(server.sent[0].body?.batchId).not.toBe(server.sent[1].body?.batchId)
})

test('invoice detail: delete a collection after a confirm that says the whole of it goes', async ({ page }) => {
  const server = await mockServer(page)
  server.invoices[1].payments.push({ batchId: 'b1', amount: 1_000_000, paidOn: '2026-12-09', method: 'cash' })
  await page.goto('/#/hoa-don')
  await page.locator('[data-tile="5"]').click()
  const panel = page.getByRole('complementary')
  await expect(panel.locator('.money-box')).toContainText('1.420.000 đ')
  await expect(panel.locator('.money-box')).toContainText('Phải thu cả nợ cũ3.840.000 đ')
  await panel.getByRole('button', { name: /^Xóa lần thu/ }).click()
  await expect(page.locator('#confirm')).toContainText('Xóa là xóa cả lần thu')
  await page.locator('#confirm').getByRole('button', { name: 'Xóa lần thu' }).click()
  await expect(panel.locator('.money-box')).toContainText('Đã trả0 đ')
  expect(server.sent).toEqual([{ method: 'DELETE', path: '/payments/b1', body: null }])
})

for (const [name, open, send] of [
  [
    'the whole room',
    async (page: Page) => {
      await page.goto('/#/phong')
      await page.getByRole('button', { name: /^Trả cả phòng/ }).click()
    },
    { path: '/rooms/5/move-out', button: 'Trả cả phòng' }
  ],
  [
    'the last person',
    async (page: Page) => {
      await page.goto('/#/nguoi-thue')
      await page.getByRole('heading', { name: 'Minh' }).click()
      await page.getByRole('button', { name: /^Trả phòng/ }).click()
    },
    { path: '/tenants/1', button: 'Trả phòng' }
  ]
] as const) {
  test(`move-out with a deposit, ${name}: live figures, then the server's result`, async ({ page }) => {
    const server = await mockServer(page)
    await open(page)
    const dlg = page.locator('#modal')
    await dlg.getByRole('switch', { name: 'Lập hóa đơn trả phòng cùng lúc' }).click()
    const ticks = dlg.getByRole('checkbox')
    await expect(ticks).toHaveCount(2)
    await ticks.first().press('Space') // by keyboard: the older month is left out
    await expect(dlg).not.toContainText('Cọc không đủ')
    await ticks.first().press('Space')
    await expect(dlg).toContainText('Cọc không đủ, khách còn nợ 1.840.000 đ.')
    await dlg.getByLabel('Trừ hư hỏng (đ)').fill('500000')
    await expect(dlg).toContainText('Cọc không đủ, khách còn nợ 2.340.000 đ.')
    await dlg.getByLabel('Ghi chú hư hỏng').fill('Vỡ cửa')
    await dlg.getByRole('button', { name: send.button, exact: true }).click()
    const result = dlg.getByRole('region', { name: 'Kết quả tất toán cọc' })
    await expect(result).toContainText('Trừ nợ2.500.000 đ')
    await expect(result).toContainText('Khách còn nợ2.340.000 đ')
    expect(server.sent.find((s) => s.path === send.path)?.body).toMatchObject({
      deposit: { damage: 500_000, damageNote: 'Vỡ cửa', invoiceIds: [1, 2], includeClosing: false }
    })
    await dlg.getByRole('button', { name: 'Xong' }).click()
    await expect(dlg).toHaveCount(0)
  })
}

test('move-out with the closing bill ticked: it counts, and it is sent with the settlement', async ({ page }) => {
  const server = await mockServer(page, { pending: true })
  await page.goto('/#/phong')
  await page.getByRole('button', { name: /^Trả cả phòng/ }).click()
  const dlg = page.locator('#modal')
  await dlg.getByLabel('Số điện mới lúc trả phòng').fill('180')
  await dlg.getByLabel('Số nước mới lúc trả phòng').fill('20')
  const closing = dlg.getByRole('checkbox', { name: /^Hóa đơn chốt/ })
  await expect(closing).toBeChecked()
  await dlg.getByLabel('Trừ hư hỏng (đ)').fill('500000')
  // 2.420.000 + 220.000 against 2.500.000 left of the deposit
  await expect(dlg).toContainText('Cọc không đủ, khách còn nợ 140.000 đ.')
  await closing.press('Space')
  await expect(dlg).not.toContainText('Cọc không đủ')
  await closing.press('Space')
  await dlg.getByRole('button', { name: 'Trả cả phòng', exact: true }).click()
  const result = dlg.getByRole('region', { name: 'Kết quả tất toán cọc' })
  await expect(result).toContainText('Trừ nợ2.500.000 đ')
  await expect(result).toContainText('Khách còn nợ140.000 đ')
  expect(server.sent.find((s) => s.path === '/rooms/5/move-out')?.body).toMatchObject({
    bill: { newElectric: 180, newWater: 20 },
    deposit: { damage: 500_000, invoiceIds: [1], includeClosing: true }
  })
})

test('375px: the debt form, the invoice detail and the room deposit do not scroll sideways', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 })
  const server = await mockServer(page)
  server.invoices[1].payments.push({ batchId: 'b1', amount: 1_000_000, paidOn: '2026-12-09', method: 'cash' })
  const fits = () =>
    page.evaluate(
      () =>
        document.documentElement.scrollWidth <= window.innerWidth &&
        [...document.querySelectorAll('#modal *, [data-slot=drawer-content] *, main *')].every(
          (e) => e.getBoundingClientRect().right <= window.innerWidth + 1
        )
    )
  await page.goto('/#/tong-quan')
  await debtCard(page)
    .getByRole('button', { name: /^Thu tiền/ })
    .click()
  await page.getByLabel('Khách đưa (đ)').fill('3000000')
  for (const b of await debtCard(page).locator('form button').all()) {
    expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44)
  }
  expect(await fits()).toBe(true)

  await page.goto('/#/hoa-don')
  await page.locator('[data-tile="5"]').click()
  await expect(page.locator('.money-box')).toBeVisible()
  expect(await fits()).toBe(true)

  await page.goto('/#/phong')
  await page.getByRole('button', { name: /^Sửa\s*phòng 203/ }).click()
  await page.getByRole('button', { name: 'Tất toán cọc' }).click()
  await expect(page.getByRole('button', { name: 'Lưu tất toán' })).toBeVisible()
  expect(await fits()).toBe(true)
})
