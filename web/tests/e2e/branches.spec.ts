import { expect, test, type Locator, type Page } from '@playwright/test'
import { NO_CASH } from './no-cash'

const branches = [
  {
    id: 1,
    name: 'Nhà chính',
    address: '1 Lê Lợi',
    position: 0,
    rooms: 1,
    latitude: null,
    longitude: null,
    color: 'cyan'
  },
  {
    id: 2,
    name: 'Cơ sở Hai',
    address: '2 Hai Bà Trưng',
    position: 1,
    rooms: 1,
    latitude: null,
    longitude: null,
    color: 'mint'
  }
]
const room = (id: number, branchId: number, name: string) => ({
  id,
  branchId,
  name,
  floor: 1,
  monthlyRent: 2_500_000,
  initialElectric: 0,
  initialWater: 0,
  isActive: true,
  tenantName: null,
  hasInvoices: false,
  fees: [],
  tenants: []
})
const rooms = [room(5, 1, 'A101'), room(6, 2, 'B201')]
const seen: string[] = []

// Two branches; every list answers the branch it is asked for (no branchId = all).
async function mock(page: Page, list: object[] = branches) {
  seen.length = 0
  await page.route('**/api/**', (r) => {
    const url = new URL(r.request().url())
    const path = url.pathname.replace('/api', '')
    seen.push(path + url.search)
    const id = Number(url.searchParams.get('branchId')) || null
    const json =
      path === '/auth/status'
        ? { needsSetup: false, userId: 1, username: 'chu' }
        : path === '/branches'
          ? list
          : path === '/rooms'
            ? rooms.filter((x) => !id || x.branchId === id)
            : path === '/cashflow'
              ? NO_CASH
              : path === '/stats'
                ? { collected: 0, outstanding: 0, series: [] }
                : path === '/stats/branches'
                  ? []
                  : path === '/fees'
                    ? []
                    : path === '/settings'
                      ? { electricPrice: 3500, waterPrice: 15000 }
                      : path === '/settings/bank'
                        ? { bankBin: null, accountNo: null, accountName: null }
                        : path === '/invoices'
                          ? { invoices: [], pending: [] }
                          : []
    return r.fulfill({ json })
  })
}

const nav = (page: Page) => page.getByRole('navigation', { name: 'Chính' })
const enter = async (page: Page, card: RegExp | string) => {
  await page.goto('/#/phong') // not entered yet: the picker opens instead
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Chọn chi nhánh')
  await page.getByRole('button', { name: card }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Tổng quan')
}

test('opening any page first shows the picker; entering a branch opens Tổng quan with the full nav and the chip', async ({
  page
}) => {
  await mock(page)
  await enter(page, /^Cơ sở Hai/)
  await expect(nav(page).getByRole('link')).toHaveText([
    'Tổng quan',
    'Hóa đơn',
    'Thu chi',
    'Phòng',
    'Người thuê',
    'Cài đặt'
  ])
  await expect(page.getByRole('button', { name: 'Đổi chi nhánh, đang ở Cơ sở Hai' })).toHaveText('Cơ sở Hai')
  await nav(page).getByRole('link', { name: 'Phòng' }).click()
  await expect(page.getByRole('cell', { name: 'B201', exact: true })).toBeVisible()
  await expect(page.getByRole('cell', { name: 'A101', exact: true })).toHaveCount(0)
  expect(seen).toContain('/rooms?branchId=2')
  expect(seen).not.toContain('/rooms')
})

test('"Tất cả": only Tổng quan and Thu chi; Đổi goes back to the picker, which stays until a branch is chosen', async ({
  page
}) => {
  await mock(page)
  await enter(page, 'Tổng hợp tất cả chi nhánh')
  await expect(nav(page).getByRole('link')).toHaveText(['Tổng quan', 'Thu chi'])
  await page.getByRole('button', { name: /^Đổi chi nhánh/ }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Chọn chi nhánh')
  await expect(page.getByRole('navigation')).toHaveCount(0)
  await page.goto('/#/hoa-don')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Chọn chi nhánh')
})

test('Cài đặt: prices are per branch, no switcher and no branch list (managed on the picker)', async ({ page }) => {
  await mock(page)
  await enter(page, /^Nhà chính/)
  await nav(page).getByRole('link', { name: 'Cài đặt' }).click()
  await expect(page.getByLabel('Giá điện (đ mỗi kWh)')).toBeVisible()
  await expect(page.getByRole('button', { name: /^Chi nhánh:/ })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Thêm chi nhánh' })).toHaveCount(0)
  await page.getByRole('button', { name: /^Đổi chi nhánh/ }).click()
  await expect(page.getByRole('button', { name: 'Thêm chi nhánh' })).toBeVisible()
})

test('the chip fits a 375px header without overflow', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 })
  await mock(page)
  await enter(page, /^Cơ sở Hai/)
  await expect(page.getByRole('button', { name: /^Đổi chi nhánh/ })).toBeVisible()
  expect(await page.locator('html').evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true)
})

test('Ctrl K finds a room of another branch and enters that branch', async ({ page }) => {
  await mock(page)
  await enter(page, /^Nhà chính/)
  await page.keyboard.press('Control+k')
  await page.getByPlaceholder(/Tìm phòng/).fill('B201')
  await page.getByRole('dialog', { name: 'Bảng lệnh' }).getByText('Cơ sở Hai').first().click()
  await expect(page.getByRole('button', { name: 'Đổi chi nhánh, đang ở Cơ sở Hai' })).toBeVisible()
})

// Background and text of the 7 colours, light then dark.
const TONES = {
  light: {
    cyan: ['#bdeef5', '#0b5563'],
    mint: ['#c8efcf', '#1f5a2e'],
    sky: ['#cddfff', '#23468c'],
    lavender: ['#e0d4fb', '#54309a'],
    pink: ['#fbd3e6', '#8a1f5a'],
    sand: ['#e9ddc9', '#5f4522'],
    gray: ['#dbe1e8', '#374352']
  },
  dark: {
    cyan: ['#113f48', '#a9e6ef'],
    mint: ['#1c4327', '#b5e6bf'],
    sky: ['#233a66', '#bfd3ff'],
    lavender: ['#3b2c66', '#d6c7fb'],
    pink: ['#572343', '#f8c3dc'],
    sand: ['#4a3a22', '#e8d6b8'],
    gray: ['#333d49', '#d3dbe4']
  }
}
const rgb = (hex: string) => `rgb(${[1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)).join(', ')})`

// Text colour, the background painted behind it, and their WCAG contrast ratio.
const paint = (target: Locator) =>
  target.evaluate((el) => {
    let bg = ''
    for (let e: Element | null = el; e; e = e.parentElement) {
      bg = getComputedStyle(e).backgroundColor
      if (bg !== 'rgba(0, 0, 0, 0)') break
    }
    const fg = getComputedStyle(el).color
    const lum = (c: string) => {
      const [r, g, b] = c
        .match(/[\d.]+/g)!
        .map(Number)
        .map((v) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4))
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
    }
    const [hi, lo] = [lum(fg), lum(bg)].sort((a, b) => b - a)
    return { fg, bg, ratio: (hi! + 0.05) / (lo! + 0.05) }
  })
const wear = (target: Locator, key: string) =>
  target.evaluate((el, k) => {
    el.classList.remove(...[...el.classList].filter((c) => c.startsWith('tone-')))
    el.classList.add(`tone-${k}`)
  }, key)

const placed = () => branches.map((b, i) => ({ ...b, latitude: 10.78 + i * 0.07, longitude: 106.7 + i * 0.07 }))
// 1x1 transparent PNG: the real OpenStreetMap is never called from tests.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64'
)
const quiet = async (page: Page) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.route('**/tile.openstreetmap.org/**', (r) => r.fulfill({ body: PNG, contentType: 'image/png' }))
}
const header = (page: Page) => page.locator('header')
const chipButton = (page: Page) => page.getByRole('button', { name: /^Đổi chi nhánh/ })

for (const theme of ['light', 'dark'] as const) {
  test(`${theme}: all 7 colours read at 4.5:1 on the bar, the branch button, the current item and the pins`, async ({
    page
  }) => {
    await quiet(page)
    await mock(page, placed())
    await page.addInitScript((t) => localStorage.setItem('theme', t), theme)
    await enter(page, /^Nhà chính/)
    await page.addStyleTag({ content: '* { transition: none !important }' })
    const ratios: Record<string, string> = {}
    const check = async (what: string, target: Locator, fg: string, bg: string) => {
      const got = await paint(target)
      expect(got, what).toMatchObject({ fg: rgb(fg), bg: rgb(bg) })
      expect(got.ratio, what).toBeGreaterThanOrEqual(4.5)
      ratios[what] = got.ratio.toFixed(2)
    }
    const page_ = theme === 'light' ? { bg: '#ffffff', text: '#18181b' } : { bg: '#0c1718', text: '#e8f5f1' }
    for (const [key, [tone, ink]] of Object.entries(TONES[theme])) {
      await wear(header(page), key)
      await expect(header(page)).toHaveCSS('background-color', rgb(tone!))
      await check(`${key} bar`, nav(page).getByRole('link', { name: 'Phòng' }), page_.text, tone!)
      await check(`${key} branch button`, chipButton(page), ink!, page_.bg)
      await check(`${key} current item`, nav(page).getByRole('link', { name: 'Tổng quan' }), ink!, page_.bg)
    }
    await page.setViewportSize({ width: 375, height: 800 })
    for (const [key, [, ink]] of Object.entries(TONES[theme])) {
      await wear(header(page), key)
      await check(`${key} phone current item`, nav(page).getByRole('link', { name: 'Tổng quan' }), ink!, page_.bg)
    }
    await page.setViewportSize({ width: 1280, height: 800 })
    await chipButton(page).click()
    const pin = page.locator('.pin').first()
    for (const [key, [tone, ink]] of Object.entries(TONES[theme])) {
      await wear(pin, key)
      await check(`${key} pin chip`, pin.locator('.pin-chip'), ink!, tone!)
      await expect(pin.locator('.pin-dot')).toHaveCSS('background-color', rgb(ink!))
    }
    await pin.evaluate((el) => el.classList.add('hot'))
    for (const [key, [tone, ink]] of Object.entries(TONES[theme])) {
      await wear(pin, key)
      await check(`${key} hot pin chip`, pin.locator('.pin-chip'), tone!, ink!)
    }
    console.log(theme, JSON.stringify(ratios))
  })
}

test('375px: the 7 swatches fit, 44px each; arrow keys choose; the new colour shows on entering', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 800 })
  await quiet(page)
  const list = placed()
  await mock(page, list)
  await page.route('**/api/branches/1', (r) => {
    Object.assign(list[0]!, r.request().postDataJSON() as object)
    return r.fulfill({ json: {} })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Thao tác chi nhánh Nhà chính' }).click()
  await page.getByRole('menuitem', { name: 'Sửa' }).click()
  const group = page.getByRole('group', { name: 'Màu chi nhánh' })
  await expect(group.getByRole('radio')).toHaveCount(7)
  for (const swatch of await group.locator('label').all()) {
    const box = (await swatch.boundingBox())!
    expect(box.width).toBeGreaterThanOrEqual(44)
    expect(box.height).toBeGreaterThanOrEqual(44)
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(375)
  }
  const rows = await group
    .locator('label')
    .evaluateAll((all) => new Set(all.map((l) => (l as HTMLElement).offsetTop)).size)
  expect(rows).toBe(1)
  expect(await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth')).toBe(true)
  await group.getByRole('radio', { name: 'Xanh cyan' }).focus()
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowRight')
  await expect(group.getByRole('radio', { name: 'Hồng nhạt' })).toBeChecked()
  await page.getByRole('button', { name: 'Lưu chi nhánh' }).click()
  await page.getByRole('button', { name: /^Nhà chính/ }).click()
  await expect(header(page)).toHaveClass(/tone-pink/)
  await expect(header(page)).toHaveCSS('background-color', 'rgb(251, 211, 230)')
})
