/// <reference lib="dom" /> // page.evaluate callbacks run in the browser
import { execSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { extname, join, normalize } from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { mockServer } from './money-mock'

// The header the server sends. The built app must run under exactly this.
const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://tile.openstreetmap.org",
  "font-src 'self' data:",
  "connect-src 'self' https://nominatim.openstreetmap.org",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'"
].join('; ')
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2'
}
// 1x1 transparent PNG: the real OpenStreetMap is never called from tests.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64'
)

let dir: string
let server: Server
let origin: string

test.describe.configure({ mode: 'serial' })
test.beforeAll(async () => {
  test.setTimeout(180_000)
  // a build of its own, so the served wwwroot is never touched
  dir = mkdtempSync(join(tmpdir(), 'nhatro-csp-'))
  execSync(`npx vite build --outDir "${dir}" --emptyOutDir --logLevel error`, { stdio: 'pipe' })
  server = createServer((req, res) => {
    const path = normalize(new URL(req.url!, 'http://x').pathname)
    const file = join(dir, path === '\\' || path === '/' ? 'index.html' : path)
    try {
      const body = readFileSync(file)
      res.writeHead(200, {
        'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
        'Content-Security-Policy': CSP
      })
      res.end(body)
    } catch {
      res.writeHead(404).end()
    }
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
test.afterAll(() => {
  server?.close()
  if (dir) rmSync(dir, { recursive: true, force: true })
})

async function setup(page: Page) {
  const violations: string[] = []
  await page.exposeFunction('cspViolation', (v: string) => violations.push(v))
  await page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) =>
      (window as unknown as { cspViolation: (v: string) => void }).cspViolation(
        `${e.violatedDirective} ${e.blockedURI} ${e.sourceFile}:${e.lineNumber}`
      )
    )
    window.print = () => {}
  })
  page.on('console', (m) => {
    if (m.text().includes('Content Security Policy')) violations.push(m.text())
  })
  page.on('pageerror', (e) => violations.push(e.message))
  await page.route('**/tile.openstreetmap.org/**', (r) => r.fulfill({ body: PNG, contentType: 'image/png' }))
  await page.route('**/nominatim.openstreetmap.org/**', (r) => r.fulfill({ json: [{ lat: '10.9', lon: '106.82' }] }))
  await mockServer(page)
  const branch = (id: number, name: string, latitude: number) =>
    ({ id, name, address: null, position: id - 1, rooms: 1, latitude, longitude: 106.7 }) as const
  await page.route('**/api/branches', (r) =>
    r.fulfill({ json: [branch(1, 'Nhà chính', 10.78), branch(2, 'Cơ sở Hai', 10.85)] })
  )
  return violations
}
const heading = (page: Page) => page.getByRole('heading', { level: 1 })

test('the map, every page, the QR, the printed slip and the saved picture break no rule', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, 'canShare', { value: undefined }))
  const violations = await setup(page)
  await page.goto(origin)
  await expect(page.locator('.pin-chip')).toHaveCount(2)
  await page.getByRole('button', { name: 'Thêm chi nhánh' }).click()
  await page.getByLabel(/Địa chỉ/).fill('1 Trần Phú')
  await page.getByRole('button', { name: 'Tìm trên bản đồ' }).click()
  await expect(page.getByText('Vị trí: 10.900000, 106.820000')).toBeVisible()
  await page.getByRole('button', { name: 'Hủy' }).click()

  await page
    .getByRole('button', { name: /^Nhà chính/ })
    .first()
    .click()
  await expect(heading(page)).toHaveText('Tổng quan')
  for (const [hash, name] of [
    ['phong', 'Phòng'],
    ['nguoi-thue', 'Người thuê'],
    ['cai-dat', 'Cài đặt'],
    ['tai-khoan', 'Tài khoản'],
    ['hoa-don', 'Hóa đơn']
  ]) {
    await page.goto(`${origin}/#/${hash}`)
    await expect(heading(page)).toContainText(name!)
  }

  await page.locator('[data-tile="5"]').click()
  await page.getByRole('button', { name: /^Hiện QR/ }).click()
  await expect(page.getByRole('img', { name: /^Mã QR/ })).toBeVisible()
  await page.getByRole('button', { name: /^In phiếu/ }).click()
  await expect(page.locator('#slip .slip-qr')).toBeAttached()
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.getByRole('button', { name: /^Lưu ảnh/ }).click()
  ])
  expect(download.suggestedFilename()).toContain('.png')
  expect(await page.evaluate(() => document.fonts.check('700 40px "Be Vietnam Pro"', 'Đ ữ'))).toBe(true)
  expect(violations).toEqual([])
})

test('the slip picture to press and hold on a phone breaks no rule', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript(() => Object.defineProperty(window, 'isSecureContext', { get: () => false }))
  const violations = await setup(page)
  await page.goto(origin)
  await page
    .getByRole('button', { name: /^Nhà chính/ })
    .first()
    .click()
  await expect(heading(page)).toHaveText('Tổng quan')
  await page.goto(`${origin}/#/hoa-don`)
  await page.locator('[data-tile="5"]').click()
  const picture = page.getByRole('img', { name: 'Ảnh phiếu phòng 203' })
  await expect(picture).toBeVisible()
  expect(await picture.evaluate((i: HTMLImageElement) => i.naturalWidth)).toBe(1080)
  expect(violations).toEqual([])
})

test('the saved theme is on the page before the app runs', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('theme', 'dark'))
  const violations = await setup(page)
  // without the app's own scripts, only theme.js can set it
  await page.route('**/assets/*.js', (r) => r.abort())
  await page.goto(origin)
  await expect(page.locator('html')).toHaveClass(/dark/)
  await expect(page.locator('link[rel=preload][as=image]')).toHaveAttribute('href', /picker-night/)
  expect(violations).toEqual([])
})

test('the signed-out screens break no rule', async ({ page }) => {
  const violations = await setup(page)
  await page.route('**/api/auth/status', (r) =>
    r.fulfill({ json: { needsSetup: false, canMail: true, userId: null, username: null } })
  )
  await page.goto(origin)
  await page.getByRole('button', { name: 'Đăng ký' }).click()
  await expect(heading(page)).toHaveText('Đăng ký')
  expect(violations).toEqual([])
})
