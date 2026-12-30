import { expect, test, type Page } from '@playwright/test'
import { NO_CASH } from './no-cash'

const branches = [
  {
    id: 1,
    name: 'Nhà chính',
    address: '1 Lê Lợi',
    position: 0,
    rooms: 1,
    latitude: 10.78,
    longitude: 106.7,
    color: 'cyan'
  },
  {
    id: 2,
    name: 'Cơ sở Hai',
    address: '2 Hai Bà Trưng',
    position: 1,
    rooms: 1,
    latitude: 10.85,
    longitude: 106.77,
    color: 'mint'
  }
]
// 1x1 transparent PNG: the real OpenStreetMap is never called from tests.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64'
)

test('picker shows a pin per branch and the list; a card opens Tổng quan', async ({ page }) => {
  await page.route('**/tile.openstreetmap.org/**', (r) => r.fulfill({ body: PNG, contentType: 'image/png' }))
  await page.route('**/api/**', (r) => {
    const path = new URL(r.request().url()).pathname.replace('/api', '')
    return r.fulfill({
      json:
        path === '/auth/status'
          ? { needsSetup: false, userId: 1, username: 'chu' }
          : path === '/branches'
            ? branches
            : path === '/cashflow'
              ? NO_CASH
              : path === '/stats'
                ? { collected: 0, outstanding: 0, series: [] }
                : path === '/invoices'
                  ? { invoices: [], pending: [] }
                  : path === '/settings'
                    ? { electricPrice: 3500, waterPrice: 15000 }
                    : []
    })
  })
  const list = page.getByRole('region', { name: 'Danh mục chi nhánh' })
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto('/')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Chọn chi nhánh')
  await expect(page.locator('.pin-chip')).toHaveText(['Nhà chính', 'Cơ sở Hai'])
  await expect(page.getByText('Không tải được bản đồ')).toHaveCount(0)
  expect(await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth')).toBe(true)
  const zoomIn = await page.locator('.leaflet-control-zoom-in').boundingBox()
  expect(zoomIn!.width).toBeGreaterThanOrEqual(44)
  expect(zoomIn!.height).toBeGreaterThanOrEqual(44)
  // the map and the list share one solid card, so the scene behind never runs into the map
  const card = page.locator('.picker-card')
  await expect(card.locator('.leaflet-container')).toHaveCount(1)
  await expect(card).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  await expect(page.locator('.scene')).toHaveAttribute('src', /picker-day/)
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.evaluate("document.documentElement.classList.add('dark')")
  await expect(page.locator('.scene')).toHaveAttribute('src', /picker-night/)
  await page.evaluate("document.documentElement.classList.remove('dark')")
  await page.emulateMedia({ colorScheme: 'light' })
  for (const width of [375, 920, 1000]) {
    await page.setViewportSize({ width, height: 800 })
    expect(await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth')).toBe(true)
  }
  // a big screen gets a big card: most of the width and height, without scrolling the page
  await page.setViewportSize({ width: 1900, height: 950 })
  const big = (await card.boundingBox())!
  expect(big.width).toBeGreaterThan(1500)
  expect(big.height).toBeGreaterThan(640)
  expect(big.y + big.height).toBeLessThanOrEqual(950)
  // Leaflet's panes have z-index 400+: the map box must be its own stacking context or the tiles paint over dialogs.
  const isolated = await page.evaluate(
    "[...document.querySelectorAll('.leaflet-container')].map((m) => getComputedStyle(m.parentElement).isolation)"
  )
  expect(isolated).toEqual(['isolate'])
  await list.getByRole('button', { name: /^Cơ sở Hai/ }).hover()
  await expect(page.locator('.pin.hot .pin-chip')).toHaveText('Cơ sở Hai')
  await list.getByRole('button', { name: /^Cơ sở Hai/ }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Tổng quan')
})

test('on a phone no pin starts under the zoom buttons', async ({ page }) => {
  // the longest chip, on the pin furthest up and to the left
  const long = [{ ...branches[0], latitude: 10.9, name: 'Nhà trọ Cao Lãnh cơ sở số một' }, branches[1]]
  await page.route('**/tile.openstreetmap.org/**', (r) => r.fulfill({ body: PNG, contentType: 'image/png' }))
  await page.route('**/api/**', (r) => {
    const path = new URL(r.request().url()).pathname.replace('/api', '')
    const json =
      path === '/auth/status' ? { needsSetup: false, userId: 1, username: 'chu' } : path === '/branches' ? long : []
    return r.fulfill({ json })
  })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 375, height: 800 })
  await page.goto('/')
  await expect(page.locator('.pin-chip')).toHaveCount(2)
  const zoom = (await page.locator('.leaflet-control-zoom').boundingBox())!
  for (const chip of await page.locator('.pin-chip').all()) {
    expect((await chip.boundingBox())!.x).toBeGreaterThanOrEqual(zoom.x + zoom.width)
  }
})

// Saves are recorded and answered like the server would, so the list and the pins show the result.
async function manage(page: Page) {
  const list = branches.map((b) => ({ ...b }))
  const sent: Record<string, unknown>[] = []
  await page.route('**/tile.openstreetmap.org/**', (r) => r.fulfill({ body: PNG, contentType: 'image/png' }))
  await page.route('**/nominatim.openstreetmap.org/**', (r) => r.fulfill({ json: [{ lat: '10.9', lon: '106.82' }] }))
  await page.route('**/api/**', (r) => {
    const path = new URL(r.request().url()).pathname.replace('/api', '')
    const method = r.request().method()
    if (method === 'POST' || method === 'PUT') {
      const body = r.request().postDataJSON() as (typeof list)[number]
      sent.push(body)
      const old = list.find((b) => path === `/branches/${b.id}`)
      if (old) Object.assign(old, body)
      else list.push({ ...body, id: 3, position: 2, rooms: 0 })
      return r.fulfill({ json: {} })
    }
    const json =
      path === '/auth/status' ? { needsSetup: false, userId: 1, username: 'chu' } : path === '/branches' ? list : []
    return r.fulfill({ json })
  })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/')
  await expect(page.locator('.pin-chip')).toHaveCount(2)
  return sent
}

const draft = (page: Page) => page.locator('.leaflet-marker-draggable')
const coords = (page: Page) => page.getByText(/^Vị trí: /)
// A click on the map at a fraction of its box.
const tap = async (page: Page, fx: number, fy: number) => {
  const box = (await page.locator('.leaflet-container').boundingBox())!
  await page.mouse.click(box.x + box.width * fx, box.y + box.height * fy)
}

test('adding on the big map: click, drag, an old pin does not swallow the click, save', async ({ page }) => {
  const sent = await manage(page)
  const map = page.locator('.leaflet-container')
  const before = (await map.boundingBox())!
  // a mark on the node: the same map stays, Leaflet is not started again
  await map.evaluate((m) => m.setAttribute('data-same', '1'))
  await page.getByRole('button', { name: 'Thêm chi nhánh' }).click()
  await expect(page.getByLabel('Tên chi nhánh')).toBeFocused()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('searchbox')).toBeHidden()
  await expect(page.locator('.leaflet-container')).toHaveCount(1)
  await expect(map).toHaveAttribute('data-same', '1')
  expect(await map.boundingBox()).toEqual(before)
  await expect(page.getByText('Bấm lên bản đồ để đặt vị trí')).toBeVisible()

  await tap(page, 0.5, 0.75)
  await expect(draft(page).locator('.pin-chip')).toHaveText('Chi nhánh mới')
  await expect(page.getByText('Bấm chỗ khác hoặc kéo ghim để đổi')).toBeVisible()
  await page.getByLabel('Tên chi nhánh').fill('Kho')
  await expect(draft(page).locator('.pin-chip')).toHaveText('Kho')
  // both colours are taken, so the new branch starts on the third; picking another repaints the pin at once
  await expect(draft(page).locator('.pin-dot')).toHaveCSS('background-color', 'rgb(35, 70, 140)')
  await page.getByRole('radio', { name: 'Hồng nhạt' }).check({ force: true })
  await expect(draft(page).locator('.pin-dot')).toHaveCSS('background-color', 'rgb(138, 31, 90)')

  const first = await coords(page).textContent()
  const dot = (await draft(page).locator('.pin-dot').boundingBox())!
  await page.mouse.move(dot.x + dot.width / 2, dot.y + dot.height / 2)
  await page.mouse.down()
  await page.mouse.move(dot.x + 80, dot.y + 40, { steps: 8 })
  await page.mouse.up()
  await expect(coords(page)).not.toHaveText(first!)

  // the old pin neither opens its branch nor keeps the click from the map
  const dragged = await coords(page).textContent()
  const old = (await page
    .locator('.leaflet-marker-icon:not(.leaflet-marker-draggable) .pin-dot')
    .first()
    .boundingBox())!
  await page.mouse.click(old.x + old.width / 2, old.y + old.height / 2)
  await expect(coords(page)).not.toHaveText(dragged!)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Chọn chi nhánh')

  await page.getByRole('button', { name: 'Lưu chi nhánh' }).click()
  await expect(page.getByRole('button', { name: /^Kho/ })).toBeVisible()
  await expect(page.locator('.pin-chip')).toHaveText(['Nhà chính', 'Cơ sở Hai', 'Kho'])
  await expect(draft(page)).toHaveCount(0)
  await expect(map).toHaveAttribute('data-same', '1')
  expect(sent[0]).toMatchObject({ name: 'Kho' })
  expect(typeof sent[0]!.latitude).toBe('number')
})

test('address search moves the big map and saves; editing and cancelling', async ({ page }) => {
  const sent = await manage(page)
  const menu = page.getByRole('button', { name: 'Thao tác chi nhánh Cơ sở Hai' })
  await menu.click()
  await page.getByRole('menuitem', { name: 'Sửa' }).click()
  await expect(page.getByLabel('Tên chi nhánh')).toBeFocused()
  // this branch's own pin is swapped for the draft one
  await expect(draft(page).locator('.pin-chip')).toHaveText('Cơ sở Hai')
  await expect(page.locator('.pin-chip:visible')).toHaveText(['Nhà chính', 'Cơ sở Hai'])
  await page.keyboard.press('Escape')
  await expect(page.getByLabel('Tên chi nhánh')).toHaveCount(0)
  await expect(menu).toBeFocused()
  await expect(page.locator('.pin.hot, .leaflet-marker-draggable')).toHaveCount(0)
  await expect(page.locator('.pin-chip:visible')).toHaveCount(2)

  await page.getByRole('button', { name: 'Thêm chi nhánh' }).click()
  await page.getByRole('button', { name: 'Hủy' }).click()
  await expect(page.getByRole('button', { name: 'Thêm chi nhánh' })).toBeFocused()

  await page.getByRole('button', { name: 'Thêm chi nhánh' }).click()
  await page.getByLabel('Tên chi nhánh').fill('Kho')
  await page.getByLabel(/Địa chỉ/).fill('1 Trần Phú')
  await page.getByRole('button', { name: 'Tìm trên bản đồ' }).click()
  await expect(coords(page)).toHaveText('Vị trí: 10.900000, 106.820000')
  // the map went there: the pin's tip is in the middle
  const map = (await page.locator('.leaflet-container').boundingBox())!
  await expect
    .poll(async () => {
      const dot = (await draft(page).locator('.pin-dot').boundingBox())!
      return Math.abs(dot.x + dot.width / 2 - (map.x + map.width / 2))
    })
    .toBeLessThan(3)
  await page.getByRole('button', { name: 'Lưu chi nhánh' }).click()
  await expect(page.getByRole('button', { name: /^Kho/ })).toBeVisible()
  expect(sent).toEqual([{ name: 'Kho', address: '1 Trần Phú', latitude: 10.9, longitude: 106.82, color: 'sky' }])
})

test('on a phone the map is above the form and tall enough to place a pin, with no sideways scroll', async ({
  page
}) => {
  await page.setViewportSize({ width: 375, height: 800 })
  await manage(page)
  await page.getByRole('button', { name: 'Thêm chi nhánh' }).click()
  const map = (await page.locator('.leaflet-container').boundingBox())!
  const name = (await page.getByLabel('Tên chi nhánh').boundingBox())!
  expect(map.height).toBeGreaterThanOrEqual(236) // 240px box, minus its border
  expect(map.y + map.height).toBeLessThan(name.y)
  const hint = (await page.getByText('Bấm lên bản đồ để đặt vị trí').boundingBox())!
  const zoom = (await page.locator('.leaflet-control-zoom').boundingBox())!
  expect(hint.x).toBeGreaterThanOrEqual(zoom.x + zoom.width)
  await tap(page, 0.6, 0.6)
  await expect(draft(page)).toHaveCount(1)
  expect(await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth')).toBe(true)
})

test('choosing Sửa by mouse does not move the map; closing the form shows all branches again', async ({ page }) => {
  await manage(page)
  const at = () => page.locator('.pin-chip', { hasText: 'Nhà chính' }).boundingBox()
  const before = await at()
  await page.getByRole('button', { name: 'Thao tác chi nhánh Cơ sở Hai' }).click()
  await page.getByRole('menuitem', { name: 'Sửa' }).click()
  await expect(draft(page)).toHaveCount(1)
  expect(await at()).toEqual(before)
  // zoom in on one street, then leave the form
  await page.locator('.leaflet-control-zoom-in').click()
  await expect.poll(at).not.toEqual(before)
  await page.getByRole('button', { name: 'Hủy' }).click()
  await expect.poll(at).toEqual(before)
})

test('the first branch ever can be added through the page', async ({ page }) => {
  const list: object[] = []
  await page.route('**/tile.openstreetmap.org/**', (r) => r.fulfill({ body: PNG, contentType: 'image/png' }))
  await page.route('**/api/**', (r) => {
    const path = new URL(r.request().url()).pathname.replace('/api', '')
    if (r.request().method() === 'POST') {
      list.push({ ...(r.request().postDataJSON() as object), id: 1, position: 0, rooms: 0 })
      return r.fulfill({ json: {} })
    }
    const json =
      path === '/auth/status'
        ? { needsSetup: false, userId: 1, username: 'chu' }
        : path === '/branches'
          ? list
          : path === '/cashflow'
            ? NO_CASH
            : path === '/stats'
              ? { collected: 0, outstanding: 0, series: [] }
              : path === '/settings'
                ? { electricPrice: 3500, waterPrice: 15000 }
                : path === '/invoices'
                  ? { invoices: [], pending: [] }
                  : []
    return r.fulfill({ json })
  })
  // with no branch the picker is only reached by browsing to it
  await page.goto('/')
  await page.getByRole('button', { name: /^Đổi chi nhánh/ }).click()
  await page.getByRole('button', { name: 'Thêm chi nhánh' }).click()
  await page.getByLabel('Tên chi nhánh').fill('Nhà đầu tiên')
  await tap(page, 0.5, 0.6)
  await page.getByRole('button', { name: 'Lưu chi nhánh' }).click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Chọn chi nhánh')
  await expect(page.getByRole('button', { name: /^Nhà đầu tiên/ })).toBeVisible()
  await expect(page.locator('.pin-chip')).toHaveText(['Nhà đầu tiên'])
})

test('leaving the picker while the map is zooming raises no error, 10 times in a row', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route('**/tile.openstreetmap.org/**', (r) => r.fulfill({ body: PNG, contentType: 'image/png' }))
  await page.route('**/api/**', (r) => {
    const path = new URL(r.request().url()).pathname.replace('/api', '')
    return r.fulfill({
      json:
        path === '/auth/status'
          ? { needsSetup: false, userId: 1, username: 'chu' }
          : path === '/branches'
            ? branches
            : path === '/cashflow'
              ? NO_CASH
              : path === '/stats'
                ? { collected: 0, outstanding: 0, series: [] }
                : path === '/invoices'
                  ? { invoices: [], pending: [] }
                  : []
    })
  })
  await page.setViewportSize({ width: 1280, height: 800 })
  const list = page.getByRole('region', { name: 'Danh mục chi nhánh' })
  for (let i = 0; i < 10; i++) {
    await page.goto(`/?n=${i}`)
    await expect(page.locator('.pin-chip')).toHaveCount(2)
    await page.locator('.leaflet-control-zoom-in').click()
    await expect(page.locator('.leaflet-zoom-anim')).toHaveCount(1) // mid-zoom
    await list.getByRole('button', { name: /^Cơ sở Hai/ }).click()
    await expect(page.locator('.leaflet-container')).toHaveCount(0)
    await page.waitForTimeout(350) // Leaflet ends a zoom on a 250ms timer
  }
  expect(errors).toEqual([])
})
