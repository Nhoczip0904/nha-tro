/// <reference lib="dom" /> // page.evaluate callbacks run in the browser
import { readFile } from 'node:fs/promises'
import { expect, test, type Page } from '@playwright/test'
import { mockServer, thisMonth } from './money-mock'

// No share sheet (it would wait for a person), so saving downloads.
const noShare = (page: Page) =>
  page.addInitScript(() => Object.defineProperty(navigator, 'canShare', { value: undefined }))

async function openInvoice(page: Page) {
  await page.goto('/#/hoa-don')
  await page.locator('[data-tile="5"]').click()
  await expect(page.getByRole('group', { name: 'Gửi phiếu phòng 203' })).toBeVisible()
}
async function savePng(page: Page) {
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /^Lưu ảnh/ }).click()
  ])
  return { name: download.suggestedFilename(), bytes: await readFile(await download.path()) }
}
// The width and height a PNG states in its header.
const size = (png: Buffer) => [png.readUInt32BE(16), png.readUInt32BE(20)]

for (const scheme of ['light', 'dark'] as const) {
  test(`${scheme}: Lưu ảnh makes a 1080px white PNG named by room and month`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await noShare(page)
    await mockServer(page)
    await openInvoice(page)
    const { name, bytes } = await savePng(page)
    expect(name).toBe(`phieu-203-${thisMonth}.png`)
    expect(bytes.subarray(1, 4).toString()).toBe('PNG')
    const [width, height] = size(bytes)
    expect(width).toBe(1080)
    expect(height).toBeGreaterThan(1200) // rows, total and the QR
    // white paper and black ink whatever the theme, and the app's own font was there to draw with
    const corner = await page.evaluate(async (data) => {
      const img = new Image()
      img.src = `data:image/png;base64,${data}`
      await img.decode()
      const ctx = document.createElement('canvas').getContext('2d')!
      ctx.drawImage(img, 0, 0)
      return [...ctx.getImageData(0, 0, 1, 1).data]
    }, bytes.toString('base64'))
    expect(corner).toEqual([255, 255, 255, 255])
    expect(await page.evaluate(() => document.fonts.check('700 40px "Be Vietnam Pro"', 'Đ ữ'))).toBe(true)
  })
}

for (const width of [1360, 390]) {
  test(`${width}px: the send buttons stay small and Thu tiền stays the main action`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 })
    await mockServer(page)
    await openInvoice(page)
    const group = page.getByRole('group', { name: 'Gửi phiếu phòng 203' })
    await expect(group.getByRole('link', { name: /^Mở Zalo/ })).toHaveAttribute('href', 'https://zalo.me/0901234567')
    await expect(group.getByRole('button', { name: /^Sao chép ảnh/ })).toBeVisible()
    for (const control of await group.locator('button, a').all()) {
      expect((await control.boundingBox())!.height).toBeGreaterThanOrEqual(44)
      await expect(control).toHaveAttribute('data-variant', 'outline')
    }
    await expect(page.getByRole('button', { name: /^Thu tiền/ })).toHaveAttribute('data-variant', 'default')
    expect(await group.evaluate((g) => g.scrollWidth <= g.clientWidth)).toBe(true)
  })
}

test('a phone over plain http shows the slip as a picture to press and hold', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => Object.defineProperty(window, 'isSecureContext', { get: () => false }))
  await mockServer(page)
  await openInvoice(page)
  const picture = page.getByRole('img', { name: 'Ảnh phiếu phòng 203' })
  await expect(picture).toBeVisible()
  expect(await picture.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(1080)
  await expect(page.getByText('Nhấn giữ ảnh để chia sẻ qua Zalo')).toBeVisible()
  await expect(page.getByRole('button', { name: /^Sao chép ảnh/ })).toHaveCount(0)
})

test('a tenant who left still owing keeps the number; an invoice never downloads the tenant list', async ({ page }) => {
  const asked: string[] = []
  page.on('request', (r) => asked.push(new URL(r.url()).pathname))
  await mockServer(page, { movedOut: true })
  await page.goto('/#/tong-quan')
  await expect(page.getByRole('link', { name: /^Gọi/ })).toHaveAttribute('href', 'tel:0901234567')
  await expect(page.getByText('· 0901234567')).toBeVisible()
  await openInvoice(page)
  await expect(page.getByText(/, 0901234567$/)).toBeVisible()
  await expect(page.getByRole('link', { name: /^Mở Zalo/ })).toHaveAttribute('href', 'https://zalo.me/0901234567')
  expect(asked.filter((p) => p.startsWith('/api/tenants'))).toEqual([])
})
