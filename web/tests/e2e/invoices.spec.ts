/// <reference lib="dom" /> // page.evaluate callbacks run in the browser
import { mockServer } from './money-mock'
import { expect, test, type Page } from '@playwright/test'
import { watchMotion } from './motion'

const room = {
  branchId: 1,
  electricPrice: 3500,
  waterPrice: 15000,
  roomId: 1,
  roomName: 'P101',
  tenantName: 'An',
  monthlyRent: 3_000_000,
  oldElectric: 100,
  oldWater: 20,
  fees: [],
  days: 30,
  monthDays: 30
}
const saved = {
  id: 7,
  branchId: 1,
  roomId: 1,
  roomName: 'P101',
  month: '',
  tenantName: 'An',
  phone: null,
  rent: 3_000_000,
  oldElectric: 100,
  newElectric: 110,
  electricPrice: 3500,
  oldWater: 20,
  newWater: 25,
  waterPrice: 15000,
  fees: [],
  total: 3_110_000,
  paidAt: null as string | null,
  paid: 0,
  payments: [] as object[],
  oldDebt: [],
  isLatest: true,
  canDelete: true,
  closing: false,
  fromDate: null,
  toDate: null,
  days: 30,
  monthDays: 30
}

test('create an invoice, then mark it paid', async ({ page }) => {
  let invoices: (typeof saved)[] = []
  let pending = [room]
  await page.route('**/api/auth/status', (r) => r.fulfill({ json: { needsSetup: false, userId: 1, username: 'chu' } }))
  await page.route('**/api/branches', (r) =>
    r.fulfill({
      json: [{ id: 1, name: 'Nhà chính', address: null, position: 0, rooms: 1, latitude: null, longitude: null }]
    })
  )
  await page.route('**/api/settings*', (r) => r.fulfill({ json: { electricPrice: 3500, waterPrice: 15000 } }))
  await page.route('**/api/fees*', (r) => r.fulfill({ json: [] }))
  await page.route('**/api/rooms*', (r) =>
    r.fulfill({
      json: [
        {
          id: 1,
          name: 'P101',
          floor: 1,
          isActive: true,
          tenantName: 'An',
          phone: null,
          tenants: [{ id: 1, name: 'An', phone: null, isMain: true }],
          fees: []
        }
      ]
    })
  )
  await page.route('**/api/invoices?month=*', (r) => r.fulfill({ json: { invoices, pending } }))
  await page.route('**/api/invoices', async (r) => {
    invoices = [{ ...saved, month: r.request().postDataJSON().month }]
    pending = []
    await r.fulfill({ json: invoices[0] })
  })
  await page.route('**/api/debts*', (r) =>
    r.fulfill({
      json: [
        {
          roomId: 1,
          roomName: 'P101',
          branchId: 1,
          tenantName: 'An',
          phone: null,
          total: 3_110_000,
          months: [{ invoiceId: 7, month: invoices[0].month, owed: 3_110_000 }]
        }
      ]
    })
  )
  await page.route('**/api/rooms/1/payments', (r) => {
    const { batchId, amount, paidOn, method } = r.request().postDataJSON()
    Object.assign(invoices[0], { paid: amount, paidAt: '2026-12-18T03:00:00Z' })
    invoices[0].payments = [{ batchId, amount, paidOn, method }]
    return r.fulfill({ status: 201, json: { batchId, invoices } })
  })
  await page.route('**/api/payments/*', (r) => {
    Object.assign(invoices[0], { paid: 0, paidAt: null, payments: [] })
    return r.fulfill({ status: 204 })
  })

  await page.goto('/#/hoa-don')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Hóa đơn')
  await page.locator('[data-tile="1"]').click()
  await page.getByLabel('Số điện mới, phòng P101').fill('110')
  await page.getByLabel('Số nước mới, phòng P101').fill('25')
  await expect(page.locator('output.total')).toHaveText('3.110.000 đ')
  await page.getByRole('button', { name: /^Lập hóa đơn\s*phòng P101$/ }).click()
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'Đã lập hóa đơn phòng P101' })).toBeVisible()
  const tile = page.locator('[data-tile="1"]')
  await expect(tile).toHaveAttribute('data-state', 'owe')

  await page.getByRole('button', { name: /^Thu tiền/ }).click()
  await page.getByRole('button', { name: /^Thu đủ/ }).click()
  await expect(tile).toHaveAttribute('data-state', 'paid')
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: /^Đã thu/ })).toBeVisible()
  await page.getByRole('button', { name: 'Hoàn tác' }).click()
  await expect(tile).toHaveAttribute('data-state', 'owe')
})

test('1280px: the room panel stays below the sticky top bar when the page is scrolled', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 })
  const rooms = Array.from({ length: 60 }, (_, i) => ({
    id: i + 1,
    name: `P${100 + i}`,
    floor: Math.floor(i / 4) + 1,
    isActive: true,
    tenantName: `Khách ${i + 1}`,
    phone: null,
    tenants: [{ id: i + 1, name: `Khách ${i + 1}`, phone: null, isMain: true }],
    fees: []
  }))
  const pending = rooms.map((r) => ({ ...room, roomId: r.id, roomName: r.name, tenantName: r.tenantName }))
  await page.route('**/api/auth/status', (r) => r.fulfill({ json: { needsSetup: false, userId: 1, username: 'chu' } }))
  await page.route('**/api/branches', (r) =>
    r.fulfill({
      json: [{ id: 1, name: 'Nhà chính', address: null, position: 0, rooms: 1, latitude: null, longitude: null }]
    })
  )
  await page.route('**/api/settings*', (r) => r.fulfill({ json: { electricPrice: 3500, waterPrice: 15000 } }))
  await page.route('**/api/fees*', (r) => r.fulfill({ json: [] }))
  await page.route('**/api/rooms*', (r) => r.fulfill({ json: rooms }))
  await page.route('**/api/invoices?month=*', (r) => r.fulfill({ json: { invoices: [], pending } }))
  await page.goto('/#/hoa-don')
  await page.locator('[data-tile="1"]').click()
  const panel = page.getByRole('complementary')
  await expect(panel).toBeVisible()
  await page.mouse.move(300, 400)
  await page.mouse.wheel(0, 5000)
  await page.waitForTimeout(200)
  const head = await page.getByRole('banner').boundingBox()
  const box = await panel.boundingBox()
  if (!head || !box) throw new Error('no box')
  expect(box.y).toBeGreaterThanOrEqual(head.y + head.height)
})

test('1280px: room tiles are large enough to read and tap, and never scroll sideways', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  const rooms = Array.from({ length: 20 }, (_, i) => i + 1).flatMap((f) =>
    Array.from({ length: f <= 5 ? 20 : 4 + ((f * 7) % 9) }, (_, i) => ({
      id: f * 100 + i + 1,
      name: `P${f}${String(i + 1).padStart(2, '0')}`,
      floor: f,
      isActive: true,
      tenantName: 'An',
      phone: null,
      fees: [],
      tenants: [{ id: f * 100 + i + 1, name: 'An', phone: null, isMain: true }]
    }))
  )
  const pending = rooms.map((r) => ({ ...room, roomId: r.id, roomName: r.name }))
  await page.route('**/api/auth/status', (r) => r.fulfill({ json: { needsSetup: false, userId: 1, username: 'chu' } }))
  await page.route('**/api/branches', (r) =>
    r.fulfill({
      json: [{ id: 1, name: 'Nhà chính', address: null, position: 0, rooms: 1, latitude: null, longitude: null }]
    })
  )
  await page.route('**/api/settings*', (r) => r.fulfill({ json: { electricPrice: 3500, waterPrice: 15000 } }))
  await page.route('**/api/fees*', (r) => r.fulfill({ json: [] }))
  await page.route('**/api/rooms*', (r) => r.fulfill({ json: rooms }))
  await page.route('**/api/invoices?month=*', (r) => r.fulfill({ json: { invoices: [], pending } }))

  await page.goto('/#/hoa-don')
  await page.locator(`[data-tile="${rooms[0].id}"]`).click()
  await expect(page.getByRole('complementary')).toBeVisible()
  // a long name widens the tile instead of being clipped
  const first = page.locator(`[data-tile="${rooms[0].id}"]`)
  await first.evaluate((e) => {
    e.firstChild!.textContent = 'P20001'
  })
  expect(await first.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true)
  await first.evaluate((e) => {
    e.firstChild!.textContent = 'P101'
  })
  const box = await page.locator(`[data-tile="${rooms[0].id}"]`).boundingBox()
  expect(box!.height).toBeGreaterThanOrEqual(40)
  expect(box!.width).toBeGreaterThanOrEqual(56)
  expect(await page.evaluate<number>('document.documentElement.scrollWidth')).toBeLessThanOrEqual(1280)
})

for (const width of [375, 1280]) {
  test(`${width}px: "Lập & phòng kế" slides the next room in, focused at once and never scrolling sideways`, async ({
    page
  }) => {
    await page.setViewportSize({ width, height: 800 })
    const rooms = [1, 2, 3, 4].map((id) => ({
      id,
      name: `P10${id}`,
      floor: 1,
      isActive: true,
      tenantName: 'An',
      phone: null,
      tenants: [{ id, name: 'An', phone: null, isMain: true }],
      fees: []
    }))
    let pending = rooms.map((r) => ({ ...room, roomId: r.id, roomName: r.name }))
    await page.route('**/api/auth/status', (r) =>
      r.fulfill({ json: { needsSetup: false, userId: 1, username: 'chu' } })
    )
    await page.route('**/api/branches', (r) =>
      r.fulfill({
        json: [{ id: 1, name: 'Nhà chính', address: null, position: 0, rooms: 3, latitude: null, longitude: null }]
      })
    )
    await page.route('**/api/settings/bank*', (r) =>
      r.fulfill({ json: { bankBin: null, accountNo: null, accountName: null } })
    )
    await page.route('**/api/settings*', (r) => r.fulfill({ json: { electricPrice: 3500, waterPrice: 15000 } }))
    await page.route('**/api/fees*', (r) => r.fulfill({ json: [] }))
    await page.route('**/api/rooms*', (r) => r.fulfill({ json: rooms }))
    await page.route('**/api/invoices?month=*', (r) => r.fulfill({ json: { invoices: [], pending } }))
    await page.route('**/api/invoices', (r) => {
      const { roomId } = r.request().postDataJSON()
      pending = pending.filter((p) => p.roomId !== roomId)
      return r.fulfill({ json: { ...saved, id: roomId, roomId } })
    })
    const bill = async (name: string) => {
      await page.getByLabel(`Số điện mới, phòng ${name}`).fill('110')
      await page.getByLabel(`Số nước mới, phòng ${name}`).fill('25')
      await page.getByRole('button', { name: /^Lập & phòng kế/ }).click()
    }

    await page.goto('/#/hoa-don')
    await page.locator('[data-tile="1"]').click()
    await expect(page.locator('[data-enter]')).toHaveCount(0) // picked by hand
    await bill('P101')
    const panel = page.locator('[data-enter]')
    const field = page.getByLabel('Số điện mới, phòng P102')
    await expect(field).toBeFocused()
    await page.keyboard.type('12')
    await expect(field).toHaveValue('12')
    await expect(panel).toHaveCount(0) // the motion ended and was put away

    await bill('P102')
    await expect(page.getByLabel('Số điện mới, phòng P103')).toBeFocused()
    // hold the motion at its first frame (28px to the right) and look for a sideways scrollbar
    const overflow = await panel.evaluate((el) => {
      const [motion] = el.getAnimations()
      motion.pause()
      motion.currentTime = 0
      const wider: string[] = []
      for (let n: Element | null = el.parentElement!.parentElement; n; n = n.parentElement) {
        if (n.scrollWidth > n.clientWidth && getComputedStyle(n).overflowX !== 'visible') wider.push(n.className)
      }
      return { wider, page: document.documentElement.scrollWidth - window.innerWidth }
    })
    expect(overflow.wider).toEqual([])
    expect(overflow.page).toBeLessThanOrEqual(0)

    await page.emulateMedia({ reducedMotion: 'reduce' })
    await panel.evaluate((el) => el.getAnimations().forEach((a) => a.finish()))
    const longest = await watchMotion(page)
    await bill('P103')
    await expect(page.getByLabel('Số điện mới, phòng P104')).toBeFocused()
    expect(await longest()).toBeLessThanOrEqual(1)
  })
}

// Some rooms billed (one paid), some still to enter: every control of the toolbar shows.
async function openToolbar(page: Page, bankFails = false, billed = [1, 2, 3]) {
  const rooms = [1, 2, 3, 4].map((id) => ({
    id,
    name: `P10${id}`,
    floor: 1,
    isActive: true,
    tenantName: 'An',
    phone: null,
    tenants: [{ id, name: 'An', phone: null, isMain: true }],
    fees: []
  }))
  const invoices = billed.map((id) => ({
    ...saved,
    id,
    roomId: id,
    roomName: `P10${id}`,
    paidAt: id === 1 ? '2026-12-05T03:00:00Z' : null,
    paid: id === 1 ? saved.total : 0 // as the server has it: a paid bill owes nothing
  }))
  await page.route('**/api/auth/status', (r) => r.fulfill({ json: { needsSetup: false, userId: 1, username: 'chu' } }))
  await page.route('**/api/branches', (r) =>
    r.fulfill({
      json: [{ id: 1, name: 'Nhà chính', address: null, position: 0, rooms: 4, latitude: null, longitude: null }]
    })
  )
  await page.route('**/api/settings/bank*', (r) =>
    r.fulfill(bankFails ? { status: 500 } : { json: { bankBin: null, accountNo: null, accountName: null } })
  )
  await page.route('**/api/settings*', (r) => r.fulfill({ json: { electricPrice: 3500, waterPrice: 15000 } }))
  await page.route('**/api/fees*', (r) => r.fulfill({ json: [] }))
  await page.route('**/api/rooms*', (r) => r.fulfill({ json: rooms }))
  await page.route('**/api/invoices?month=*', (r) =>
    r.fulfill({ json: { invoices, pending: [{ ...room, roomId: 4, roomName: 'P104' }] } })
  )
  await page.goto('/#/hoa-don')
  await expect(page.getByRole('button', { name: 'Excel' })).toBeVisible()
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished)))
}

for (const width of [375, 1360]) {
  test(`${width}px: the toolbar holds Excel and printing, the print and paper pair on one line`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await openToolbar(page)
    const box = async (name: string | RegExp) => (await page.getByRole('button', { name }).boundingBox())!
    const all = await box('In cả 3 phiếu')
    const paper = await box(/^Khổ giấy/)
    const others = [await box('Excel'), await box('In 2 phiếu chưa thu')]
    expect(Math.abs(all.y - paper.y)).toBeLessThanOrEqual(1)
    expect(Math.abs(all.x + all.width - paper.x)).toBeLessThanOrEqual(2)
    for (const b of [all, paper, ...others]) expect(b.height).toBe(44)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
    const tabs = (await page.getByRole('tablist').first().boundingBox())!
    expect(tabs.height).toBe(44)
    if (width === 1360) for (const b of [all, ...others]) expect(Math.abs(b.y - tabs.y)).toBeLessThanOrEqual(1)
    else for (const b of [all, ...others]) expect(b.y).toBeGreaterThanOrEqual(tabs.y + tabs.height)
    // keyboard: from print-all to the paper button, which opens its menu
    await page.getByRole('button', { name: 'In cả 3 phiếu' }).focus()
    await page.keyboard.press('Tab')
    await expect(page.getByRole('button', { name: /^Khổ giấy/ })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('menuitemradio', { name: 'Giấy A5' })).toBeVisible()
  })
}

test('1360px: the bank message takes its own line and leaves the toolbar aligned', async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 800 })
  await openToolbar(page, true)
  const message = page.getByText('Không tải được tài khoản')
  await expect(message).toBeVisible()
  const all = (await page.getByRole('button', { name: 'In cả 3 phiếu' }).boundingBox())!
  const tabs = (await page.getByRole('tablist').first().boundingBox())!
  expect(Math.abs(all.y - tabs.y)).toBeLessThanOrEqual(1)
  expect((await message.boundingBox())!.y).toBeGreaterThanOrEqual(all.y + all.height)
})

test('1360px: an Excel error reads in whole lines while the month has no invoice yet', async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 800 })
  await openToolbar(page, false, [])
  await page.locator('input[type=file]').setInputFiles({ name: 'a.xlsx', mimeType: '', buffer: Buffer.alloc(3 << 20) })
  const error = page.getByRole('alert').filter({ hasText: /./ })
  await expect(error).toBeVisible()
  expect((await error.boundingBox())!.height).toBeLessThanOrEqual(44) // two lines at most
})

for (const [width, panel] of [
  [1912, 500],
  [1366, 440],
  [1024, 420]
] as const) {
  test(`${width}px: the page uses the screen and the collect form shows the whole date`, async ({ page }) => {
    await page.setViewportSize({ width, height: 950 })
    await mockServer(page)
    await page.goto('/#/hoa-don')
    await page.locator('[data-tile="5"]').click()
    const side = page.getByRole('complementary', { name: /^Phòng/ })
    expect((await side.boundingBox())!.width).toBeGreaterThanOrEqual(panel)
    expect((await page.locator('main').boundingBox())!.width).toBeGreaterThanOrEqual(Math.min(width, 1600) - 20)
    await side.getByRole('button', { name: /^Thu tiền/ }).click()
    const [cash, date] = [side.getByLabel('Khách đưa (đ)'), side.getByLabel('Ngày thu')]
    const [a, b] = [(await cash.boundingBox())!, (await date.boundingBox())!]
    expect(Math.abs(a.y - b.y)).toBeLessThanOrEqual(1)
    expect(b.width).toBeGreaterThanOrEqual(160)
    expect(await side.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true)
  })
}

for (const width of [375, 1280]) {
  test(`${width}px: the line of what is left opens the readings and send pages`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 })
    await openToolbar(page)
    const fill = page.getByRole('link', { name: 'Ghi số và lập' })
    const send = page.getByRole('link', { name: 'Gửi lần lượt 2' })
    for (const link of [fill, send]) expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44)
    expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
    await fill.click()
    await expect(page).toHaveURL(/#\/hoa-don\/ghi-so$/)
    await page.goBack()
    await send.click()
    await expect(page).toHaveURL(/#\/hoa-don\/gui$/)
  })
}

test('360px: water per person has a stepper instead of the reading, and Enter bills', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  let sent: Record<string, unknown> | null = null
  const pending = [{ ...room, waterMode: 'person', waterPrice: 60_000, people: 2 }]
  await page.route('**/api/**', (r) => {
    const path = new URL(r.request().url()).pathname.slice('/api'.length)
    if (path === '/auth/status') return r.fulfill({ json: { needsSetup: false, userId: 1, username: 'chu' } })
    if (path === '/branches') {
      return r.fulfill({
        json: [{ id: 1, name: 'Nhà chính', address: null, position: 0, rooms: 1, latitude: null, longitude: null }]
      })
    }
    if (path === '/settings') return r.fulfill({ json: { electricPrice: 3500, waterPrice: 60_000 } })
    if (path === '/rooms') {
      return r.fulfill({
        json: [{ id: 1, name: 'P101', floor: 1, isActive: true, tenantName: 'An', phone: null, tenants: [], fees: [] }]
      })
    }
    if (path === '/invoices' && r.request().method() === 'POST') {
      sent = r.request().postDataJSON()
      return r.fulfill({ json: { ...saved, month: sent!.month } })
    }
    if (path === '/invoices') return r.fulfill({ json: { invoices: [], pending } })
    return r.fulfill({ json: [] })
  })

  await page.goto('/#/hoa-don')
  await page.locator('[data-tile="1"]').click()
  const electric = page.getByLabel('Số điện mới, phòng P101')
  await electric.fill('110')
  await expect(page.getByLabel(/Số nước mới/)).toHaveCount(0)
  const more = page.getByRole('button', { name: 'Thêm một người' })
  expect((await more.boundingBox())!.height).toBeGreaterThanOrEqual(43.5)
  await more.click()
  await expect(page.getByText('3 người × 60.000 đ')).toBeVisible()
  // 3.000.000 + 10 x 3.500 + 3 x 60.000
  await expect(page.locator('output.total')).toHaveText('3.215.000 đ')
  const side = page.locator('form[data-room="1"]')
  expect(await side.evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true)
  await electric.press('Enter')
  await expect.poll(() => sent).toMatchObject({ newElectric: 110, newWater: null, waterPeople: 3 })
})
