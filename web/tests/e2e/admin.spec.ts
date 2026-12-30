import { expect, test, type Page } from '@playwright/test'

const person = (id: number, name: string, status: string, more: object = {}) => ({
  id,
  name,
  username: null,
  email: `nguoi.dung.co.dia.chi.rat.dai.${id}@example.com`,
  phone: `090000000${id}`,
  status,
  isAdmin: false,
  createdAt: '2026-12-25T03:00:00Z',
  branches: 1,
  rooms: 8,
  ...more
})

async function server(page: Page, isAdmin = true) {
  let users = [
    person(1, 'Chủ Trọ', 'active', { isAdmin: true, branches: 4, rooms: 11 }),
    person(2, 'Trần Thị Ví Dụ', 'pending'),
    person(3, 'Nguyễn Văn Mẫu', 'active'),
    person(4, 'Phạm Thử Nghiệm', 'locked')
  ]
  const asked: string[] = []
  await page.route('**/api/**', (r) => {
    const path = new URL(r.request().url()).pathname.replace('/api', '')
    const method = r.request().method()
    if (path.startsWith('/admin')) asked.push(`${method} ${path}`)
    if (path === '/admin/users/2/approve') {
      users = users.map((u) => (u.id === 2 ? { ...u, status: 'active' } : u))
      return r.fulfill({ json: { mailed: false } })
    }
    const json =
      path === '/auth/status'
        ? { needsSetup: false, canMail: true, userId: 1, username: 'chu', isAdmin, pending: isAdmin ? 1 : 0 }
        : path === '/invoices'
          ? { invoices: [], pending: [] }
          : path === '/branches'
            ? [{ id: 1, name: 'Nhà chính', address: null, position: 0, rooms: 1, latitude: null, longitude: null }]
            : path === '/admin/users'
              ? users
              : []
    return r.fulfill({ json })
  })
  return asked
}

test('from the avatar menu: the waiting number, approve, and the unsent mail is said', async ({ page }) => {
  const asked = await server(page)
  await page.goto('/#/tai-khoan')
  await page.getByRole('button', { name: 'Tài khoản' }).click()
  await page.getByRole('menuitem', { name: 'Quản trị 1 chờ duyệt' }).click()
  await expect(page).toHaveURL(/#\/quan-tri$/)
  await expect(page).toHaveTitle('Quản trị · Nhà trọ')
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
  await page.getByRole('button', { name: 'Duyệt Trần Thị Ví Dụ' }).click()
  await expect(page.getByText(/không gửi được thư/)).toBeVisible()
  await expect(page.getByRole('region', { name: 'Đang dùng' }).getByText('Trần Thị Ví Dụ')).toBeVisible()
  expect(asked).toContain('POST /admin/users/2/approve')
  await page.getByRole('button', { name: 'Tài khoản' }).click()
  await expect(page.getByRole('menuitem', { name: 'Quản trị', exact: true })).toBeVisible()
})

test('375px: rows stack, 44px targets, no sideways scroll; reject and lock ask first', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await page.emulateMedia({ reducedMotion: 'reduce' }) // the rows slide in: measure them at rest
  const asked = await server(page)
  await page.goto('/#/quan-tri')
  const reject = page.getByRole('button', { name: 'Từ chối Trần Thị Ví Dụ' })
  const approve = page.getByRole('button', { name: 'Duyệt Trần Thị Ví Dụ' })
  await expect(approve).toBeVisible()
  const [a, b] = [(await reject.boundingBox())!, (await approve.boundingBox())!]
  expect(a.height).toBeGreaterThanOrEqual(44)
  expect(a.width).toBeGreaterThan(120) // the two share the row
  expect(b.y).toBe(a.y)
  expect(a.y).toBeGreaterThan((await page.getByText('Trần Thị Ví Dụ').boundingBox())!.y + 30)
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(375)
  for (const [button, ok] of [
    [reject, 'Từ chối'],
    [page.getByRole('button', { name: 'Khóa Nguyễn Văn Mẫu' }), 'Khóa']
  ] as const) {
    await button.click()
    await expect(page.getByRole('alertdialog').getByRole('button', { name: ok })).toBeVisible()
    await page.getByRole('button', { name: 'Giữ lại' }).click()
  }
  expect(asked.filter((c) => !c.startsWith('GET'))).toEqual([])
})

test('not an admin: the address sends you away and nothing is asked of /api/admin', async ({ page }) => {
  const asked = await server(page, false)
  await page.goto('/#/quan-tri')
  await expect(page).toHaveURL(/#\/(tong-quan)?$/)
  await expect(page.getByRole('heading', { level: 1 })).not.toHaveText('Quản trị')
  expect(asked).toEqual([])
})
