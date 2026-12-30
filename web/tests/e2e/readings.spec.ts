/// <reference lib="dom" /> // page.evaluate callbacks run in the browser
import { expect, test, type Page } from '@playwright/test'

const HOUSE = [
  ['101', 1, 1240, 86, 118],
  ['102', 1, 980, 64, 95],
  ['103', 1, 2105, 120, 118],
  ['104', 1, 760, 41, 82],
  ['201', 2, 1512, 97, 130],
  ['202', 2, 640, 38, 76],
  ['203', 2, 1875, 102, 121],
  ['204', 2, 1130, 73, 99]
] as const

interface Saved {
  newElectric: number | null
  newWater: number | null
  fees: { name: string; amount: number }[]
  version: number
}

// A small stateful server: what is saved survives a reload, billed rooms leave the pending list.
// Every request to another site is blocked; an API call nobody mocked fails the test.
async function mockServer(page: Page) {
  const saved = new Map<number, Saved>()
  const billed = new Set<number>()
  const unknown: string[] = []
  await page.route(/^https?:\/\/(?!localhost)/, (r) => r.abort())
  await page.route('**/api/**', (r) => {
    const req = r.request()
    const path = new URL(req.url()).pathname.slice('/api'.length)
    if (path === '/auth/status') return r.fulfill({ json: { needsSetup: false, userId: 1, username: 'chu' } })
    if (path === '/branches') {
      return r.fulfill({
        json: [{ id: 1, name: 'Nhà 1', address: null, position: 0, rooms: 8, latitude: null, longitude: null }]
      })
    }
    if (path === '/settings') return r.fulfill({ json: { electricPrice: 3500, waterPrice: 15000 } })
    if (path === '/fees') return r.fulfill({ json: [] })
    if (path === '/rooms') {
      return r.fulfill({
        json: HOUSE.map(([name, floor]) => ({
          id: Number(name),
          name,
          floor,
          isActive: true,
          tenantName: `Khách thuê phòng ${name}`,
          phone: null,
          tenants: [],
          fees: []
        }))
      })
    }
    if (path === '/readings' && req.method() === 'PUT') {
      const { rows } = req.postDataJSON() as { rows: (Saved & { roomId: number })[] }
      return r.fulfill({
        json: {
          rows: rows.map(({ roomId, ...row }) => {
            if (billed.has(roomId)) return { roomId, status: 'billed', version: 0 }
            saved.set(roomId, { ...row, version: row.version + 1 })
            return { roomId, status: 'saved', version: row.version + 1 }
          })
        }
      })
    }
    if (path === '/invoices/import') {
      const { rows } = req.postDataJSON() as { rows: { roomId: number }[] }
      rows.forEach((x) => billed.add(x.roomId))
      return r.fulfill({ status: 201, json: { count: rows.length, total: 0 } })
    }
    if (path === '/invoices') {
      return r.fulfill({
        json: {
          invoices: [...billed].map((roomId) => ({
            id: roomId,
            roomId,
            paidAt: null,
            sentAt: null,
            total: 1,
            paid: 0
          })),
          pending: HOUSE.filter(([name]) => !billed.has(Number(name))).map(([name, , oldE, oldW, last]) => ({
            branchId: 1,
            electricPrice: 3500,
            waterPrice: 15000,
            roomId: Number(name),
            roomName: name,
            tenantName: `Khách thuê phòng ${name}`,
            tenantId: Number(name),
            monthlyRent: 2_500_000,
            oldElectric: oldE,
            oldWater: oldW,
            fees: [],
            days: 30,
            monthDays: 30,
            previous: { electric: last, water: 5, days: 30 },
            saved: saved.get(Number(name)) ?? null
          }))
        }
      })
    }
    unknown.push(path)
    return r.fulfill({ status: 404, json: {} })
  })
  return { unknown, billed }
}

const electric = (page: Page, room: string) => page.getByRole('textbox', { name: `Số điện mới phòng ${room}` })
const water = (page: Page, room: string) => page.getByRole('textbox', { name: `Số nước mới phòng ${room}` })
const noSidewaysScroll = async (page: Page) =>
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  ).toBeLessThanOrEqual(0)
// Every control of the page's own content is at least 44px high.
const tallEnough = async (page: Page) =>
  expect(
    await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('main :is(button, a[href], input)')]
        .filter((el) => el.offsetParent && !el.closest('.monthbar'))
        .filter((el) => el.getBoundingClientRect().height < 43.5)
        .map((el) => el.outerHTML.slice(0, 120))
    )
  ).toEqual([])
// The focused field is on screen and nothing (header, footer, menu) covers it.
const notCovered = async (page: Page) =>
  expect
    .poll(() =>
      page.evaluate(() => {
        const el = document.activeElement!
        const r = el.getBoundingClientRect()
        return (
          document.elementFromPoint(r.x + r.width / 2, r.y + 2) === el &&
          document.elementFromPoint(r.x + r.width / 2, r.bottom - 2) === el
        )
      })
    )
    .toBe(true)

for (const [width, height] of [
  [375, 667],
  [1280, 800]
]) {
  test(`note, save, reload, bill at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height })
    const { unknown } = await mockServer(page)
    await page.goto('/#/hoa-don/ghi-so') // a direct open
    await expect(page.getByRole('heading', { level: 1, name: /Ghi số tháng/ })).toBeVisible()
    await expect(
      page.getByRole('navigation', { name: 'Chính' }).getByRole('link', { name: 'Hóa đơn' })
    ).toHaveAttribute('aria-current', 'page')

    await electric(page, '101').click()
    for (const [e, w] of [
      ['1355', '91'],
      ['1078', '68'],
      ['2471', '126'],
      ['841', '45']
    ]) {
      await page.keyboard.type(e)
      await page.keyboard.press('Enter')
      await notCovered(page)
      await page.keyboard.type(w)
      await page.keyboard.press('Enter')
      await notCovered(page)
    }
    for (const room of ['201', '202', '203', '204']) {
      await electric(page, room).focus()
      await notCovered(page)
      await water(page, room).focus()
      await notCovered(page)
    }
    const fee = page.getByRole('group', { name: 'Phòng 102' })
    await fee.getByRole('button', { name: /Phí phụ/ }).click()
    await fee.getByRole('textbox', { name: 'Tên phí phụ phòng 102' }).fill('Gửi xe')
    await fee.getByRole('textbox', { name: 'Số tiền phí phụ phòng 102' }).fill('100000')
    await fee.getByRole('button', { name: 'Thêm', exact: true }).click()
    await noSidewaysScroll(page)
    await tallEnough(page)

    await page.getByRole('button', { name: 'Lưu số' }).click()
    await expect(page.getByText('Đã lưu số 4 phòng, chưa lập hóa đơn nào.')).toBeVisible()
    await page.reload()
    await expect(electric(page, '101')).toHaveValue('1355')
    await expect(water(page, '104')).toHaveValue('45')
    await expect(fee.getByText('Gửi xe')).toBeVisible()

    await page.getByRole('button', { name: 'Lập 3 hóa đơn' }).click()
    await expect(page.getByText('Đã lập 3 hóa đơn.')).toBeVisible()
    await expect(page.getByRole('button', { name: 'Đúng, vẫn lập' })).toBeVisible()
    await expect(page.getByRole('link', { name: 'Gửi lần lượt 3 hóa đơn' })).toBeVisible()
    // the footer is at its tallest here
    for (const room of ['103', '204']) {
      await water(page, room).focus()
      await notCovered(page)
    }
    await noSidewaysScroll(page)
    await tallEnough(page)
    expect(unknown).toEqual([])
  })
}

// Every visible text of the page against what is painted behind it, in whatever colour space the CSS uses.
const faint = (page: Page) =>
  page.evaluate(() => {
    const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!
    const paint = (colors: string[]) => {
      ctx.fillStyle = '#fff'
      ctx.fillRect(0, 0, 1, 1)
      for (const c of colors) {
        ctx.fillStyle = c
        ctx.fillRect(0, 0, 1, 1)
      }
      const [r, g, b] = [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)].map((v) => {
        const c = v / 255
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
      })
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
    }
    return [...document.querySelectorAll<HTMLElement>('main *')].flatMap((el) => {
      const text = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim())
      if (!(text || el.matches('input')) || !el.offsetParent || el.closest('.sr-only, :disabled')) return []
      const backs: string[] = []
      for (let e: Element | null = el; e; e = e.parentElement) backs.unshift(getComputedStyle(e).backgroundColor)
      const [hi, lo] = [paint(backs), paint([...backs, getComputedStyle(el).color])].sort((a, b) => b - a)
      const ratio = (hi! + 0.05) / (lo! + 0.05)
      return ratio < 4.5 ? [`${ratio.toFixed(2)} ${el.outerHTML.slice(0, 100)}`] : []
    })
  })

for (const scheme of ['light', 'dark'] as const) {
  test(`${scheme}: the card of a room billed elsewhere reads and fits`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 375, height: 667 })
    const { billed } = await mockServer(page)
    await page.goto('/#/hoa-don/ghi-so')
    await electric(page, '101').fill('1355')
    await water(page, '101').fill('91')
    billed.add(101) // another device made the invoice meanwhile
    await page.getByRole('button', { name: 'Lưu số' }).click()
    const dismiss = page.getByRole('button', { name: 'Bỏ số đã gõ' })
    await expect(dismiss).toBeVisible()
    await page.addStyleTag({ content: '* { transition: none !important }' })
    expect(await faint(page)).toEqual([])
    await noSidewaysScroll(page)
    await tallEnough(page)
  })

  test(`${scheme}: text reads at 4.5:1 and every control has a name`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
    await page.setViewportSize({ width: 375, height: 667 })
    await mockServer(page)
    await page.goto('/#/hoa-don/ghi-so')
    await electric(page, '103').fill('2471')
    await water(page, '103').fill('126')
    await electric(page, '101').fill('1200') // below the old reading
    const look = page.getByRole('button', { name: 'Xem phòng cần sửa' })
    // the words keep clear of the edges
    const room = await look.evaluate((el) => {
      const text = document.createRange()
      text.selectNodeContents(el)
      return el.clientWidth - text.getBoundingClientRect().width
    })
    expect(room).toBeGreaterThanOrEqual(16)
    await look.click()
    await page
      .getByRole('group', { name: 'Phòng 102' })
      .getByRole('button', { name: /Phí phụ/ })
      .click()
    await page.addStyleTag({ content: '* { transition: none !important }' })
    expect(await faint(page)).toEqual([])
    for (const control of await page.locator('main').locator('input, button, a[href]').all()) {
      await expect(control).toHaveAccessibleName(/\S/)
    }
  })
}

test('360px: a room whose water has no meter has no water box and Enter walks past it', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  const { unknown } = await mockServer(page)
  // Registered later, so it answers first: the house bills water per person.
  await page.route('**/api/invoices?*', (r) =>
    r.fulfill({
      json: {
        invoices: [],
        pending: HOUSE.slice(0, 2).map(([name, , oldE, oldW]) => ({
          branchId: 1,
          electricPrice: 3500,
          waterPrice: 60_000,
          waterMode: 'person',
          people: 2,
          roomId: Number(name),
          roomName: name,
          tenantName: `Khách thuê phòng ${name}`,
          tenantId: Number(name),
          monthlyRent: 2_500_000,
          oldElectric: oldE,
          oldWater: oldW,
          fees: [],
          days: 30,
          monthDays: 30,
          previous: null,
          saved: null
        }))
      }
    })
  )
  await page.goto('/#/hoa-don/ghi-so')
  await electric(page, '101').fill('1250')
  await expect(water(page, '101')).toHaveCount(0)
  await electric(page, '101').press('Enter')
  await expect(electric(page, '102')).toBeFocused()
  await expect(page.getByTestId('sum')).toHaveText('2.655.000 đ')
  await noSidewaysScroll(page)
  await tallEnough(page)
  expect(unknown).toEqual([])
})
