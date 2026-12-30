import { expect, test } from '@playwright/test'

const rooms = [
  {
    id: 11,
    branchId: 1,
    name: '101',
    floor: 1,
    isActive: true,
    tenantName: 'An',
    phone: null,
    tenants: [{ id: 1, name: 'An', phone: null, isMain: true }],
    fees: []
  },
  {
    id: 34,
    branchId: 1,
    name: '304',
    floor: 3,
    isActive: true,
    tenantName: 'Bình',
    phone: null,
    tenants: [{ id: 2, name: 'Bình', phone: null, isMain: true }],
    fees: []
  }
]

test('Ctrl K, 304, Enter opens the invoices page on that room; Esc closes', async ({ page }) => {
  await page.route('**/api/**', (r) => {
    const url = r.request().url()
    return r.fulfill({
      json: url.includes('/auth/status')
        ? { needsSetup: false, userId: 1, username: 'chu' }
        : url.includes('/branches')
          ? [{ id: 1, name: 'Nhà chính', address: null, position: 0, rooms: 1, latitude: null, longitude: null }]
          : url.includes('/rooms')
            ? rooms
            : url.includes('/invoices?')
              ? { invoices: [], pending: [] }
              : url.includes('/settings')
                ? { electricPrice: 3500, waterPrice: 15000 }
                : []
    })
  })
  await page.goto('/#/cai-dat')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Cài đặt')
  await page.keyboard.press('Control+k')
  const dialog = page.getByRole('dialog', { name: 'Bảng lệnh' })
  await expect(dialog).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toBeHidden()
  await page.keyboard.press('Control+k')
  await page.getByPlaceholder(/Tìm phòng/).fill('304')
  await expect(dialog.getByText('Phòng 304')).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/#\/hoa-don$/)
  await expect(dialog).toBeHidden()
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
})
