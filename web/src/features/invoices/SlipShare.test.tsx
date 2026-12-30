import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { toast as sonner } from 'sonner'
import { api } from '@/lib/api'
import { toast } from '@/components/Toast'
import { slipBlob, slipDataUrl } from './slip-image'
import { SlipShare } from './SlipShare'
import type { Invoice } from './types'

vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: vi.fn() }))
vi.mock('./slip-image', async (orig) => ({ ...(await orig<object>()), slipBlob: vi.fn(), slipDataUrl: vi.fn() }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))
vi.mock('@/components/Toast', () => ({ toast: vi.fn() }))

const inv = {
  id: 1,
  branchId: 1,
  roomName: 'P101',
  month: '2026-12',
  tenantId: 3,
  tenantName: 'Lan',
  phone: '090 123 4567',
  rent: 1,
  oldElectric: 0,
  newElectric: 0,
  electricPrice: 0,
  oldWater: 0,
  newWater: 0,
  waterPrice: 0,
  fees: [],
  total: 1,
  paid: 0,
  payments: [],
  oldDebt: [],
  days: 30,
  monthDays: 30
} as unknown as Invoice

let people: object[] = []
function env({ secure = true, phone = false, clipboard = true, share = false as boolean | Error } = {}) {
  vi.stubGlobal('isSecureContext', secure)
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (q) => ({ matches: phone, media: q, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
  )
  const write = vi.fn(async () => {})
  if (clipboard) {
    vi.stubGlobal(
      'ClipboardItem',
      class {
        items: object
        constructor(items: object) {
          this.items = items
        }
      }
    )
  }
  const shareFile = vi.fn(async () => {
    if (share instanceof Error) throw share
  })
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: clipboard ? { write } : undefined })
  Object.defineProperty(navigator, 'canShare', { configurable: true, value: share ? () => true : undefined })
  Object.defineProperty(navigator, 'share', { configurable: true, value: share ? shareFile : undefined })
  return { write, shareFile }
}
const show = (i: Invoice = inv, disabled = false) =>
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <SlipShare inv={i} bank={null} disabled={disabled} />
    </QueryClientProvider>
  )
const save = () => screen.getByRole('button', { name: /^Lưu ảnh/ })
let downloaded: string[] = []

beforeEach(() => {
  people = [{ id: 3, name: 'Lan', phone: '090 123 4567', idNumber: '079123456789' }]
  downloaded = []
  vi.mocked(api).mockReset()
  vi.mocked(api).mockImplementation(async () => people as never)
  vi.mocked(slipBlob)
    .mockReset()
    .mockResolvedValue(new Blob(['x'], { type: 'image/png' }))
  vi.mocked(slipDataUrl).mockReset().mockResolvedValue('data:image/png;base64,AA==')
  vi.mocked(sonner.error).mockReset()
  vi.mocked(toast).mockReset()
  URL.createObjectURL = vi.fn(() => 'blob:x')
  URL.revokeObjectURL = vi.fn()
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    downloaded.push(this.download)
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('SlipShare', () => {
  it('localhost on the computer: save, copy, Zalo; no picture in the panel', async () => {
    env()
    show()
    expect(save()).toBeVisible()
    expect(screen.getByRole('button', { name: /^Sao chép ảnh/ })).toBeVisible()
    const zalo = await screen.findByRole('link', { name: /^Mở Zalo/ })
    expect(zalo).toHaveAttribute('href', 'https://zalo.me/0901234567')
    expect(zalo).toHaveAttribute('target', '_blank')
    expect(zalo).toHaveAttribute('rel', 'noopener noreferrer')
    expect(screen.queryByRole('img')).not.toBeInTheDocument()
    expect(document.body.innerHTML).not.toContain('079123456789')
  })

  it('a phone over plain http: the picture to press and hold, and save; no copy', async () => {
    env({ secure: false, phone: true, clipboard: false })
    show()
    expect(await screen.findByRole('img', { name: 'Ảnh phiếu phòng P101' })).toHaveAttribute(
      'src',
      'data:image/png;base64,AA=='
    )
    expect(screen.getByText('Nhấn giữ ảnh để chia sẻ qua Zalo')).toBeVisible()
    expect(screen.queryByRole('button', { name: /^Sao chép/ })).not.toBeInTheDocument()
    await userEvent.click(save())
    expect(downloaded).toEqual(['phieu-P101-2026-12.png'])
  })

  it.each([
    ['no number', { ...inv, phone: null }],
    ['no mobile number', { ...inv, phone: '0281234567' }],
    ['no person on the invoice', { ...inv, tenantId: null }]
  ])('no Zalo link: %s', (_name, i) => {
    env()
    show(i as Invoice)
    expect(screen.queryByRole('link', { name: /Zalo/ })).not.toBeInTheDocument()
  })

  it('asks the server for nothing: the number is on the invoice, so no one else is downloaded', () => {
    env()
    show()
    expect(api).not.toHaveBeenCalled()
  })

  it('shares the file on a phone that accepts it, else downloads; a cancelled share does nothing', async () => {
    const abort = Object.assign(new Error('x'), { name: 'AbortError' })
    for (const [share, phone, shared, files] of [
      [true, true, 1, 0],
      [abort, true, 1, 0],
      [new Error('no'), true, 1, 1],
      [false, true, 0, 1],
      [true, false, 0, 1] // a computer always gets the file
    ] as const) {
      downloaded = []
      const { shareFile } = env({ share, phone })
      const view = show()
      await userEvent.click(save())
      await waitFor(() => expect(downloaded).toHaveLength(files))
      expect(shareFile).toHaveBeenCalledTimes(shared)
      view.unmount()
    }
  })

  it('copies the picture and says so', async () => {
    const { write } = env()
    const user = userEvent.setup()
    // userEvent.setup puts its own clipboard in place
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { write } })
    show()
    await user.click(screen.getByRole('button', { name: /^Sao chép ảnh/ }))
    expect(write).toHaveBeenCalled()
    await waitFor(() => expect(toast).toHaveBeenCalledWith('Đã sao chép ảnh phiếu.'))
  })

  it('reports a copy and a save that failed', async () => {
    const { write } = env()
    write.mockRejectedValue(new Error('denied'))
    const user = userEvent.setup()
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { write } })
    show()
    await user.click(screen.getByRole('button', { name: /^Sao chép ảnh/ }))
    await waitFor(() =>
      expect(sonner.error).toHaveBeenCalledWith(expect.stringContaining('Không sao chép được'), expect.anything())
    )
    vi.mocked(slipBlob).mockRejectedValue(new Error('canvas'))
    await user.click(save())
    await waitFor(() =>
      expect(sonner.error).toHaveBeenCalledWith(expect.stringContaining('Không tạo được ảnh'), expect.anything())
    )
  })

  it('waits for the bank account, or the picture would lack the QR', () => {
    env()
    show(inv, true)
    expect(save()).toBeDisabled()
    expect(screen.getByRole('button', { name: /^Sao chép ảnh/ })).toBeDisabled()
  })
})
