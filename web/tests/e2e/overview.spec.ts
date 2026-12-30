/// <reference lib="dom" /> // page.evaluate callbacks run in the browser
import { expect, test, type Page } from '@playwright/test'
import { watchMotion } from './motion'
import { NO_CASH } from './no-cash'

const month = new Date().toISOString().slice(0, 7)
const prev = new Date(new Date().getFullYear(), new Date().getMonth() - 1, 1)
const prevMonth = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`
const series = [
  { month: prevMonth, collected: 1_000_000, outstanding: 0, electricUsage: 80, waterUsage: 7 },
  { month, collected: 3_000_000, outstanding: 1_500_000, electricUsage: 100, waterUsage: 9 }
]
// GET /cashflow: what the profit card and the "Đã chi" lines read.
const cashflow = {
  month,
  collected: 3_000_000,
  depositKept: 0,
  outstanding: 1_500_000,
  spent: 1_200_000,
  profit: 1_800_000,
  powerMissing: false,
  powerMissingBefore: false,
  items: [],
  branches: null,
  series: [
    { month: prevMonth, collected: 1_000_000, spent: 100_000, profit: 900_000 },
    { month, collected: 3_000_000, spent: 1_200_000, profit: 1_800_000 }
  ]
}
const rooms = [
  { id: 1, name: 'Phòng 1', floor: 1, isActive: true, tenantName: 'An', phone: '0901' },
  { id: 2, name: 'Phòng 2', floor: 1, isActive: true, tenantName: 'Bình', phone: null },
  { id: 3, name: 'Phòng 3', floor: 0, isActive: true, tenantName: null, phone: null }
]
const invoices = [
  { id: 1, roomId: 1, roomName: 'Phòng 1', tenantName: 'An', phone: '0901', total: 1_500_000, paid: 0, paidAt: null },
  {
    id: 2,
    roomId: 2,
    roomName: 'Phòng 2',
    tenantName: 'Bình',
    phone: null,
    total: 3_000_000,
    paid: 3_000_000,
    paidAt: '2026-12-05'
  }
]
const debts = [
  {
    roomId: 1,
    roomName: 'Phòng 1',
    branchId: 1,
    tenantName: 'An',
    phone: '0901',
    total: 1_500_000,
    months: [{ invoiceId: 1, month, owed: 1_500_000 }]
  }
]

test('overview: monthly report with KPIs, to-dos, rooms and no room map', async ({ page }) => {
  await page.route('**/api/auth/status', (r) => r.fulfill({ json: { needsSetup: false, userId: 1, username: 'chu' } }))
  await page.route('**/api/branches', (r) =>
    r.fulfill({
      json: [{ id: 1, name: 'Nhà chính', address: null, position: 0, rooms: 1, latitude: null, longitude: null }]
    })
  )
  await page.route('**/api/stats*', (r) =>
    r.fulfill({ json: { collected: 3_000_000, outstanding: 1_500_000, series } })
  )
  await page.route('**/api/invoices*', (r) => r.fulfill({ json: { invoices, pending: [] } }))
  await page.route('**/api/incidents*', (r) => r.fulfill({ json: [] }))
  await page.route('**/api/rooms*', (r) => r.fulfill({ json: rooms }))
  await page.route('**/api/cashflow*', (r) => r.fulfill({ json: cashflow }))
  await page.route('**/api/debts*', (r) => r.fulfill({ json: debts }))
  await page.goto('/#/tong-quan')

  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Tổng quan')
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
  const kpis = page.locator('.kpi')
  await expect(kpis).toHaveCount(4)
  await expect(kpis.nth(0)).toContainText('3.000.000 đ')
  await expect(kpis.nth(1)).toContainText('1.800.000 đ')
  await expect(kpis.nth(1)).toContainText('↑ 100% so với tháng trước')
  await expect(kpis.nth(2)).toContainText('2 / 3 phòng')
  await expect(kpis.nth(3)).toContainText('↑ 350%')
  await expect(page.locator('.floor')).toHaveCount(0)
  await expect(page.getByRole('heading', { name: 'Còn nợ, tính mọi tháng' })).toBeVisible()
  await expect(page.locator('#tq-phong').getByRole('link', { name: 'Phòng 3' })).toBeVisible()

  await page.getByRole('link', { name: 'Phòng Phòng 1, An' }).click()
  await expect(page).toHaveURL(/#\/hoa-don$/)
})

test('overview: chart tooltip and click open that month', async ({ page }) => {
  await page.route('**/api/auth/status', (r) => r.fulfill({ json: { needsSetup: false, userId: 1, username: 'chu' } }))
  await page.route('**/api/branches', (r) =>
    r.fulfill({
      json: [{ id: 1, name: 'Nhà chính', address: null, position: 0, rooms: 1, latitude: null, longitude: null }]
    })
  )
  await page.route('**/api/stats*', (r) =>
    r.fulfill({ json: { collected: 3_000_000, outstanding: 1_500_000, series } })
  )
  await page.route('**/api/invoices*', (r) =>
    r.fulfill({
      json: { invoices, pending: [{ roomId: 3, roomName: 'Phòng 3', tenantName: 'Cường' }] }
    })
  )
  await page.route('**/api/incidents*', (r) => r.fulfill({ json: [] }))
  await page.route('**/api/rooms*', (r) => r.fulfill({ json: rooms }))
  await page.route('**/api/cashflow*', (r) => r.fulfill({ json: cashflow }))
  await page.route('**/api/debts*', (r) => r.fulfill({ json: debts }))
  await page.goto('/#/tong-quan')
  const chart = page.locator('figure', { hasText: 'Doanh thu và chi 12 tháng' })
  const bar = chart.getByRole('button').first()
  await bar.focus()
  await expect(chart.getByRole('status')).toContainText('Đã thu: 1.000.000 đ')
  await bar.click()
  await expect(page).toHaveURL(/#\/hoa-don$/)
  await expect(page.locator('.month-label')).toHaveText(`${prevMonth.slice(5)}/${prevMonth.slice(0, 4)}`)
})

test('overview at phone width: a KPI tooltip never widens the page', async ({ page }) => {
  const many = Array.from({ length: 9 }, (_, i) => ({
    id: i + 1,
    name: `Phòng ${101 + i}`,
    floor: 1,
    isActive: true,
    tenantName: `Khách ${i}`,
    phone: null
  }))
  await page.route('**/api/auth/status', (r) => r.fulfill({ json: { needsSetup: false, userId: 1, username: 'chu' } }))
  await page.route('**/api/branches', (r) =>
    r.fulfill({
      json: [{ id: 1, name: 'Nhà chính', address: null, position: 0, rooms: 9, latitude: null, longitude: null }]
    })
  )
  await page.route('**/api/stats*', (r) =>
    r.fulfill({ json: { collected: 3_000_000, outstanding: 1_500_000, series } })
  )
  await page.route('**/api/invoices*', (r) =>
    r.fulfill({
      json: {
        invoices: many.map((m) => ({
          id: m.id,
          roomId: m.id,
          roomName: m.name,
          tenantName: m.tenantName,
          phone: null,
          total: 500_000,
          paid: 0,
          paidAt: null
        })),
        pending: []
      }
    })
  )
  await page.route('**/api/incidents*', (r) => r.fulfill({ json: [] }))
  await page.route('**/api/rooms*', (r) => r.fulfill({ json: many }))
  await page.route('**/api/cashflow*', (r) => r.fulfill({ json: cashflow }))
  await page.route('**/api/debts*', (r) => r.fulfill({ json: [] }))
  await page.setViewportSize({ width: 375, height: 800 })
  await page.goto('/#/tong-quan')
  // the room grid: four equal tiles a row, finger sized
  await expect(page.locator('#tq-phong li a')).toHaveCount(9)
  await settled(page) // the page rises in: measure once it is still
  const boxes = await Promise.all(
    (await page.locator('#tq-phong li a').all()).slice(0, 5).map(async (a) => (await a.boundingBox())!)
  )
  expect(new Set(boxes.slice(0, 4).map((b) => Math.round(b.y))).size).toBe(1)
  expect(new Set(boxes.map((b) => Math.round(b.width))).size).toBe(1)
  expect(boxes[4].y).toBeGreaterThan(boxes[0].y)
  expect(boxes[0].height).toBeGreaterThanOrEqual(44)
  for (const name of [/^Đã thu/, /^Lãi tháng/, /^Phòng đang thuê/, /^Cần thu so tháng trước/]) {
    const card = page.getByRole('button', { name })
    await card.focus()
    await card.hover()
    const tip = page.locator('[role=tooltip]:visible')
    await expect(tip).toHaveCount(1)
    const box = (await tip.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(375)
    expect(await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth')).toBe(true)
  }
})

test('overview of every branch: the open button sits at the bottom of each card, on one line', async ({ page }) => {
  const sizes = [8, 1, 3]
  const list = sizes.map((_, i) => ({
    id: i + 1,
    name: `Nhà ${i + 1}`,
    address: null,
    position: i,
    rooms: sizes[i],
    latitude: null,
    longitude: null
  }))
  const all = sizes.flatMap((n, b) =>
    Array.from({ length: n }, (_, i) => ({
      id: b * 100 + i + 1,
      branchId: b + 1,
      name: `${101 + i}`,
      floor: 1,
      isActive: true,
      tenantName: 'An',
      phone: null
    }))
  )
  await page.route('**/api/**', (r) => {
    const path = new URL(r.request().url()).pathname.replace('/api', '')
    const json =
      path === '/auth/status'
        ? { needsSetup: false, userId: 1, username: 'chu' }
        : path === '/branches'
          ? list
          : path === '/cashflow'
            ? NO_CASH
            : path === '/stats'
              ? { collected: 0, outstanding: 0, series: [] }
              : path === '/stats/branches'
                ? list.map((b) => ({ id: b.id, name: b.name, rooms: b.rooms, vacant: 0, paid: 0, owed: 0, pending: 0 }))
                : path === '/invoices'
                  ? { invoices: [], pending: [] }
                  : path === '/rooms'
                    ? all
                    : []
    return r.fulfill({ json })
  })
  await page.setViewportSize({ width: 1360, height: 900 })
  await page.goto('/')
  await page.getByRole('button', { name: 'Tổng hợp tất cả chi nhánh' }).click()
  const cards = page.locator('.branch-card')
  await expect(cards).toHaveCount(3)
  for (const card of await cards.all()) {
    const button = (await card.getByRole('button', { name: /^Mở Nhà/ }).boundingBox())!
    const box = (await card.boundingBox())!
    expect(box.y + box.height - (button.y + button.height)).toBeLessThanOrEqual(20)
  }
  const [a, b] = await Promise.all(
    ['Mở Nhà 1', 'Mở Nhà 2'].map(async (name) => (await page.getByRole('button', { name }).boundingBox())!)
  )
  expect(Math.abs(a.y - b.y)).toBeLessThanOrEqual(1)
})

// Waits for whatever is moving (fold, bars, page fade) to finish.
const settled = (page: Page) => page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)))

// "Tất cả" with a branch per size, every room rented and paid except the first of each branch.
async function openAll(page: Page, sizes: number[], months: object[] = []) {
  const list = sizes.map((n, i) => ({
    id: i + 1,
    name: `Nhà ${i + 1}`,
    address: null,
    position: i,
    rooms: n,
    latitude: null,
    longitude: null
  }))
  const all = sizes.flatMap((n, b) =>
    Array.from({ length: n }, (_, i) => ({
      id: (b + 1) * 100 + i + 1,
      branchId: b + 1,
      name: `${101 + i}`,
      floor: 1,
      isActive: true,
      tenantName: 'An',
      phone: null
    }))
  )
  const bills = all.map((r) => ({
    id: r.id,
    roomId: r.id,
    roomName: r.name,
    tenantName: 'An',
    phone: null,
    total: 1_500_000,
    paid: r.id % 100 === 1 ? 0 : 1_500_000,
    paidAt: r.id % 100 === 1 ? null : '2026-12-05'
  }))
  await page.route('**/api/**', (r) => {
    const path = new URL(r.request().url()).pathname.replace('/api', '')
    const json =
      path === '/auth/status'
        ? { needsSetup: false, userId: 1, username: 'chu' }
        : path === '/branches'
          ? list
          : path === '/cashflow'
            ? NO_CASH
            : path === '/stats'
              ? { collected: 0, outstanding: 0, series: months }
              : path === '/stats/branches'
                ? list.map((b) => ({
                    id: b.id,
                    name: b.name,
                    rooms: b.rooms,
                    vacant: 0,
                    paid: (b.rooms - 1) * 1_500_000,
                    owed: 1_500_000,
                    pending: 0
                  }))
                : path === '/invoices'
                  ? { invoices: bills, pending: [] }
                  : path === '/rooms'
                    ? all
                    : []
    return r.fulfill({ json })
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Tổng hợp tất cả chi nhánh' }).click()
  await expect(page.locator('.branch-card')).toHaveCount(sizes.length)
}

for (const [width, branches, columns, perRow] of [
  [375, 3, 1, 4],
  [1024, 3, 2, 5],
  [1280, 3, 3, 4],
  [1360, 3, 3, 4],
  [1360, 2, 2, 5]
]) {
  test(`overview of every branch: ${branches} branches at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await openAll(page, [30, 12, 8].slice(0, branches))
    const cards = page.locator('.branch-card')
    const lefts = await Promise.all((await cards.all()).map(async (c) => Math.round((await c.boundingBox())!.x)))
    expect(new Set(lefts).size).toBe(columns)

    const fold = cards.first().locator('details')
    await fold.locator('summary').click()
    await settled(page)
    const tiles = await Promise.all((await fold.locator('li a').all()).map(async (a) => (await a.boundingBox())!))
    expect(tiles.filter((t) => Math.abs(t.y - tiles[0].y) < 1)).toHaveLength(perRow)
    expect(Math.min(...tiles.map((t) => t.height))).toBeGreaterThanOrEqual(44)
    expect(await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth')).toBe(true)
    // the open fold stretches its row; every button stays inside and at the bottom of its own card
    for (const card of await cards.all()) {
      const button = (await card.getByRole('button', { name: /^Mở Nhà/ }).boundingBox())!
      const box = (await card.boundingBox())!
      const gap = box.y + box.height - (button.y + button.height)
      expect(gap).toBeGreaterThanOrEqual(0)
      expect(gap).toBeLessThanOrEqual(20)
    }
    // no tile text spills out of its tile
    expect(
      await page
        .locator('.branch-card li a')
        .evaluateAll((list) => list.filter((a) => a.scrollWidth > a.clientWidth).length)
    ).toBe(0)
  })
}

test('overview: the paid rooms fold opens and closes with motion, and its tiles are reachable', async ({ page }) => {
  await openAll(page, [8, 8])
  const fold = page.locator('.branch-card').first().locator('details')
  const tile = fold.locator('li a').first()
  await expect(tile).toBeHidden()
  const transitions = await fold.evaluate((d) => getComputedStyle(d, '::details-content').transitionProperty)
  expect(transitions).toBe('block-size, opacity, content-visibility')
  await fold.locator('summary').click()
  await settled(page)
  await tile.click({ trial: true })
  await fold.locator('summary').click()
  await expect(tile).toBeHidden()
})

// both branches have money, so the revenue bars are stacked
const stacked = [
  {
    ...series[1],
    branches: [1, 2].map((id) => ({ id, collected: 2_000_000, outstanding: 0, electricUsage: 50, waterUsage: 4 }))
  }
]

test('overview: stacked bars grow from the axis together, and the tooltip works meanwhile', async ({ page }) => {
  await openAll(page, [8, 8], stacked)
  const chart = page.locator('#tq-doanh-thu')
  const bars = chart.locator('.bar-grow rect')
  await expect(bars).toHaveCount(2)
  // hold the growth at half way
  await chart.locator('.bar-grow').evaluate((g) => {
    const [a] = g.getAnimations()
    a.pause()
    a.currentTime = 100
  })
  const axis = (await chart.locator('line.axis').boundingBox())!
  const [low, high] = await Promise.all((await bars.all()).map(async (b) => (await b.boundingBox())!))
  expect(Math.abs(low.y + low.height - axis.y)).toBeLessThanOrEqual(1.5)
  expect(high.y + high.height).toBeLessThanOrEqual(low.y)
  expect(low.y - (high.y + high.height)).toBeLessThanOrEqual(3)
  await chart.getByRole('button').first().hover()
  await expect(chart.getByRole('status')).toContainText('Nhà 1: 2.000.000 đ')
  await expect(page.locator('.bar-grow')).toHaveCount(0) // once only
})

test('overview with reduced motion: the fold and the charts do not move', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const longest = await watchMotion(page)
  await openAll(page, [8, 8], stacked)
  await expect(page.locator('#tq-doanh-thu rect.hit')).toHaveCount(1) // the chart is drawn
  const fold = page.locator('.branch-card').first().locator('details')
  await fold.locator('summary').click()
  await expect(fold.locator('li a').first()).toBeVisible()
  expect(await longest()).toBeLessThanOrEqual(1)
})
