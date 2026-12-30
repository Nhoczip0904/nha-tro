/// <reference lib="dom" /> // page.evaluate callbacks run in the browser
import { expect, test, type Page } from '@playwright/test'

const now = new Date()
const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
const SHOTS = process.env.SHOTS // a folder for pictures of the page, when someone wants to look

async function mock(page: Page) {
  const people = [
    ['101', 'Nguyễn Văn Bảy', '0901234567'],
    ['102', 'Trần Thị Bình', '0912345678'],
    ['103', 'Phạm Minh Đức', '0987654321'],
    ['104', 'Đỗ Thị Mai', null],
    ['201', 'Lê Văn Hòa', '0933222111']
  ] as const
  const invoices = people.map(([roomName, tenantName, phone], i) => ({
    id: i + 1,
    branchId: 1,
    roomId: i + 1,
    roomName,
    month,
    tenantName,
    tenantId: i + 1,
    phone,
    rent: 2_800_000,
    oldElectric: 2105,
    newElectric: 2471,
    electricPrice: 3500,
    oldWater: 120,
    newWater: 126,
    waterPrice: 15000,
    fees: [{ name: 'Rác, wifi', amount: 100_000 }],
    total: 4_271_000,
    paid: 0,
    payments: [],
    oldDebt: [],
    days: 30,
    monthDays: 30,
    closing: false,
    sentAt: i < 2 ? '2026-01-01T00:00:00Z' : null
  }))
  const posted: unknown[] = []
  // Nothing leaves the machine: Zalo is refused, everything under /api is answered here.
  await page.context().route(/zalo\.me/, (r) => r.abort())
  await page.route('**/api/**', (r) => {
    const url = new URL(r.request().url())
    const path = url.pathname.replace('/api', '')
    const sent = /^\/invoices\/(\d+)\/sent$/.exec(path)
    if (sent) {
      const body = r.request().postDataJSON()
      posted.push(body)
      const i = invoices[Number(sent[1]) - 1]!
      i.sentAt = body.sent ? new Date().toISOString() : null
      return r.fulfill({ json: i })
    }
    const json =
      path === '/auth/status'
        ? { needsSetup: false, userId: 1, username: 'chu' }
        : path === '/branches'
          ? [{ id: 1, name: 'Nhà 1', address: null, position: 0, rooms: 5, color: 'cyan' }]
          : path === '/settings'
            ? { electricPrice: 3500, waterPrice: 15000 }
            : path === '/settings/bank'
              ? { bankBin: '970436', accountNo: '0123456789', accountName: 'CHU NHA' }
              : path === '/invoices'
                ? { invoices, pending: [] }
                : path === '/rooms'
                  ? people.map(([name], i) => ({ id: i + 1, name, floor: Number(name[0]), isActive: true, fees: [] }))
                  : []
    return r.fulfill({ json })
  })
  return posted
}

const picture = (page: Page, room: string) => page.getByRole('img', { name: `Ảnh phiếu phòng ${room}` })
const drawn = async (page: Page, room: string) => {
  await expect(picture(page, room)).toBeVisible()
  await expect.poll(() => picture(page, room).evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(1080)
}

// The lowest WCAG contrast of any text on the page against what is painted behind it.
const worstContrast = (page: Page) =>
  page.locator('main').evaluate((main) => {
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    const rgb = (color: string) => {
      ctx.clearRect(0, 0, 1, 1)
      ctx.fillStyle = color
      ctx.fillRect(0, 0, 1, 1)
      return [...ctx.getImageData(0, 0, 1, 1).data]
    }
    const lum = (c: number[]) => {
      const [r, g, b] = c.map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
    }
    let worst = { ratio: 21, text: '' }
    for (const el of main.querySelectorAll<HTMLElement>('*')) {
      const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())
      if (!own || el.closest('.sr-only, :disabled')) continue
      // paint the backgrounds from the page down to the element, so see-through ones mix as on screen
      const chain: Element[] = []
      for (let e: Element | null = el; e; e = e.parentElement) chain.unshift(e)
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, 1, 1)
      for (const e of chain) {
        ctx.fillStyle = getComputedStyle(e).backgroundColor
        ctx.fillRect(0, 0, 1, 1)
      }
      const bg = [...ctx.getImageData(0, 0, 1, 1).data]
      const [hi, lo] = [lum(rgb(getComputedStyle(el).color).slice(0, 3)), lum(bg.slice(0, 3))].sort((a, b) => b - a)
      const ratio = (hi! + 0.05) / (lo! + 0.05)
      if (ratio < worst.ratio) worst = { ratio, text: el.textContent!.trim() }
    }
    return worst
  })

async function checkPage(page: Page, name: string) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  for (const control of await page.locator('main').locator('button, a').all()) {
    const box = (await control.boundingBox())!
    expect(box.height, await control.innerText()).toBeGreaterThanOrEqual(44)
  }
  const worst = await worstContrast(page)
  expect(worst.ratio, worst.text).toBeGreaterThanOrEqual(4.5)
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true })
}

test.beforeEach(({ page }) => page.emulateMedia({ reducedMotion: 'reduce' }))

for (const scheme of ['light', 'dark'] as const) {
  for (const width of [375, 1280]) {
    test(`${width}px ${scheme}: fits, reads, and a room marked sent stays sent`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
      await page.setViewportSize({ width, height: width < 768 ? 812 : 800 })
      const posted = await mock(page)
      await page.goto('/#/hoa-don/gui')
      await expect(page.getByText('Đã gửi 2/5 phòng')).toBeVisible()
      await drawn(page, '103')
      await checkPage(page, `send-${width}-${scheme}`)

      if (width < 768) {
        await page.getByRole('button', { name: 'Đã gửi, sang 104' }).click()
      } else {
        await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
        const [zalo] = await Promise.all([
          page.context().waitForEvent('request', (r) => r.url().includes('zalo.me')),
          page.getByRole('button', { name: 'Sao chép ảnh, mở Zalo' }).click()
        ])
        expect(zalo.url()).toBe('https://zalo.me/0987654321')
        await expect(page.getByText('Ctrl + V')).toBeVisible()
        expect(await page.evaluate(async () => (await navigator.clipboard.read())[0]!.types)).toContain('image/png')
        await checkPage(page, `send-${width}-${scheme}-copied`)
        await page.getByRole('button', { name: 'Đã gửi, sang 104' }).click()
      }
      await expect(page.getByText('Đã gửi 3/5 phòng')).toBeVisible()
      await drawn(page, '104')
      await expect(page.getByText('Chưa có số điện thoại nên không mở được Zalo của người này.')).toBeVisible()
      expect(posted).toEqual([{ sent: true, due: 4_271_000 }])

      await page.reload()
      await expect(page.getByText('Đã gửi 3/5 phòng')).toBeVisible()
      await drawn(page, '104')
    })
  }
}

test('a phone over plain http: the picture to press and hold, and nothing is marked by itself', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.addInitScript(() => Object.defineProperty(window, 'isSecureContext', { get: () => false }))
  const posted = await mock(page)
  await page.goto('/#/hoa-don/gui')
  await drawn(page, '103')
  await expect(page.getByText('Nhấn giữ ảnh')).toBeVisible()
  await expect(page.getByRole('link', { name: 'Mở Zalo 0987 654 321' })).toBeVisible()
  await expect(page.getByRole('button', { name: /^(Sao chép|Chia sẻ|Lưu ảnh)/ })).toHaveCount(0)
  await checkPage(page, 'send-375-http')
  for (let i = 0; i < 3; i++) await page.getByRole('button', { name: 'Để sau' }).click()
  await expect(page.getByText('Còn 3 phòng chưa gửi')).toBeVisible()
  await checkPage(page, 'send-375-end')
  await page.getByRole('link', { name: 'Đóng' }).click()
  await expect(page).toHaveURL(/#\/hoa-don$/)
  expect(posted).toEqual([])
})

for (const secure of [false, true]) {
  const what = secure ? 'https' : 'plain http'
  test(`375x812 ${what}: what to do is in view without scrolling, also for the next room`, async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 })
    if (!secure) await page.addInitScript(() => Object.defineProperty(window, 'isSecureContext', { get: () => false }))
    await mock(page)
    await page.goto('/#/hoa-don/gui')
    await drawn(page, '103')
    const main = page.locator('main')
    const action = secure ? main.getByRole('button', { name: /^(Chia sẻ|Lưu ảnh)$/ }) : main.getByText('Nhấn giữ ảnh')
    // above the fixed bars at the bottom, not just inside the window
    const inView = async (room: string) => {
      const bar = (await page.getByRole('button', { name: 'Để sau' }).boundingBox())!
      for (const el of [action, main.getByRole('link', { name: /^Mở Zalo/ })]) {
        const box = (await el.boundingBox())!
        expect(box.y, `${room} top`).toBeGreaterThanOrEqual(56)
        expect(box.y + box.height, `${room} bottom`).toBeLessThanOrEqual(bar.y)
      }
    }
    await inView('103')
    if (SHOTS) await page.screenshot({ path: `${SHOTS}/view-375-${secure ? 'https' : 'http'}.png` })
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
    await page.getByRole('button', { name: 'Đã gửi, sang 104' }).click()
    await drawn(page, '104')
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
    await page.getByRole('button', { name: 'Để sau' }).click()
    await drawn(page, '201')
    await inView('201')
  })
}

test('1280px: a blocked Zalo tab says so and keeps the link', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.addInitScript(() => (window.open = () => null))
  await mock(page)
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.goto('/#/hoa-don/gui')
  await drawn(page, '103')
  await page.getByRole('button', { name: 'Sao chép ảnh, mở Zalo' }).click()
  await expect(page.getByText('Trình duyệt chặn mở Zalo. Bấm Mở Zalo.')).toBeVisible()
  await checkPage(page, 'send-1280-blocked')
})
