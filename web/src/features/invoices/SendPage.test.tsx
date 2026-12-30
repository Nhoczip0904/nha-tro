import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider
} from '@tanstack/react-router'
import { toast as sonner } from 'sonner'
import { api, ApiError } from '@/lib/api'
import { useBranch } from '@/lib/branch-store'
import { useMonth } from '@/lib/month-store'
import { SendPage } from './SendPage'
import { slipBlob, slipDataUrl } from './slip-image'
import { invoicesKey } from './useInvoicesView'
import type { Invoice, MonthData } from './types'

vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: vi.fn() }))
vi.mock('./slip-image', async (orig) => ({ ...(await orig<object>()), slipBlob: vi.fn(), slipDataUrl: vi.fn() }))
vi.mock('sonner', () => ({ toast: { error: vi.fn(), success: vi.fn() } }))

const SENT = '2026-12-20T03:00:00Z'
const EDITED = 'Số tiền vừa thay đổi. Hãy xem lại phiếu rồi gửi.'
const BLOCKED = 'Trình duyệt chặn mở Zalo. Bấm Mở Zalo.'
const CHANGED = 'Số tiền vừa thay đổi. Gửi lại phiếu mới.'
const inv = (id: number, roomName: string, o: object = {}) =>
  ({
    id,
    branchId: 1,
    roomId: id,
    roomName,
    month: '2026-12',
    tenantId: id,
    tenantName: `Người ${roomName}`,
    phone: '090 123 4567',
    rent: 1_000_000,
    oldElectric: 0,
    newElectric: 0,
    electricPrice: 0,
    oldWater: 0,
    newWater: 0,
    waterPrice: 0,
    fees: [],
    total: 1_000_000,
    paid: 0,
    payments: [],
    oldDebt: [],
    days: 31,
    monthDays: 31,
    sentAt: null,
    ...o
  }) as unknown as Invoice

let invoices: Invoice[]
let fail: Error | null
let bankGate: Promise<void> | null
let log: string[]
let client: QueryClient

function env({ phone = false, secure = true, copy = 'ok', popup = true, share = false } = {}) {
  vi.stubGlobal('isSecureContext', secure)
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (q) => ({ matches: phone, media: q, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
  )
  vi.stubGlobal(
    'ClipboardItem',
    class {
      items: object
      constructor(items: object) {
        this.items = items
      }
    }
  )
  const write = vi.fn(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5))
    if (copy !== 'ok') throw new Error('denied')
    log.push('copied')
  })
  const tab = { opener: window as Window | null }
  const open = vi.fn((url: string) => {
    log.push(`open ${url}`)
    return popup ? tab : null
  })
  vi.stubGlobal('open', open)
  const shareFile = vi.fn(async () => {})
  Object.defineProperty(navigator, 'canShare', { configurable: true, value: share ? () => true : undefined })
  Object.defineProperty(navigator, 'share', { configurable: true, value: share ? shareFile : undefined })
  return { write, open, tab, shareFile }
}

// userEvent.setup puts its own clipboard in place, so ours goes in after it.
async function show(o: Parameters<typeof env>[0] = {}) {
  const user = userEvent.setup()
  const e = env(o)
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: o.secure === false ? undefined : { write: e.write }
  })
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const root = createRootRoute({ component: Outlet })
  const page = createRoute({ getParentRoute: () => root, path: '/', component: SendPage })
  const router = createRouter({
    routeTree: root.addChildren([page]),
    history: createMemoryHistory({ initialEntries: ['/'] })
  })
  render(
    <QueryClientProvider client={client}>
      <RouterProvider router={router} />
    </QueryClientProvider>
  )
  await screen.findByRole('heading', { level: 1, name: /^Gửi hóa đơn tháng 12/ })
  return { user, ...e }
}

const title = (room: string) => screen.findByRole('heading', { level: 2, name: `Phòng ${room}` })
const button = (name: string | RegExp) => screen.getByRole('button', { name })
// phone: a chip named "Phòng 101, …"; computer: a row that starts with the room number
const chip = (room: string) => button(new RegExp(`^(Phòng )?${room}(?!\\d)`))
const picture = (room: string) => screen.findByRole('img', { name: `Ảnh phiếu phòng ${room}` })
const posts = () =>
  vi
    .mocked(api)
    .mock.calls.filter(([m]) => m === 'POST')
    .map(([, p, b]) => [p, b])
const marked = (id: number, due = 1_000_000) => [`/invoices/${id}/sent`, { sent: true, due }]

beforeEach(() => {
  useMonth.setState({ month: '2026-12' })
  useBranch.setState({ branchId: 1 })
  // 101 and 102 sent; 201 is upstairs, 105 is paid in full and not in the list.
  invoices = [
    inv(5, '201'),
    inv(4, '104', { phone: null }),
    inv(3, '103'),
    inv(2, '102', { sentAt: SENT }),
    inv(1, '101', { sentAt: SENT }),
    inv(6, '105', { paid: 1_000_000 })
  ]
  fail = null
  bankGate = null
  log = []
  vi.mocked(slipBlob)
    .mockReset()
    .mockImplementation(async (c) => new Blob([`${c.room} ${c.total}`], { type: 'image/png' }))
  vi.mocked(slipDataUrl)
    .mockReset()
    .mockImplementation(async (c) => `data:image/png;base64,${c.room}-${c.total}`)
  vi.mocked(sonner.error).mockReset()
  vi.mocked(api).mockReset()
  vi.mocked(api).mockImplementation((async (method: string, path: string, body?: { sent: boolean }) => {
    if (path === '/branches') return [{ id: 1, name: 'Nhà 1', address: null, position: 0, rooms: 6 }]
    if (path === '/settings/bank?branchId=1') {
      await bankGate
      return { bankBin: null, accountNo: null, accountName: null }
    }
    if (path.startsWith('/invoices?month=')) return structuredClone({ invoices, pending: [] })
    if (path === '/rooms?branchId=1') {
      return invoices.map((i) => ({ id: i.roomId, name: i.roomName, floor: Number(i.roomName[0]) }))
    }
    const sent = /^\/invoices\/(\d+)\/sent$/.exec(path)
    if (method === 'POST' && sent) {
      if (fail) throw fail
      const i = invoices.find((x) => x.id === Number(sent[1]))!
      i.sentAt = body!.sent ? SENT : null
      return structuredClone(i)
    }
    return path.startsWith('/settings') ? { electricPrice: 0, waterPrice: 0 } : []
  }) as typeof api)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const cached = (id: number) =>
  client.getQueryData<MonthData>(invoicesKey('2026-12', 1))!.invoices.find((i) => i.id === id)!.sentAt
// The blob the n-th clipboard write was given.
const copied = async (write: ReturnType<typeof env>['write'], n: number) => {
  const [[item]] = write.mock.calls[n] as unknown as [[{ items: { 'image/png': Blob } }]]
  return item.items['image/png'].text()
}

describe('SendPage', () => {
  it('a failed refetch keeps the page', async () => {
    await show({ phone: true })
    await picture('103')
    vi.mocked(api).mockRejectedValue(new Error('mất mạng'))
    await act(() => client.refetchQueries({ queryKey: invoicesKey('2026-12', 1) }))
    expect(client.getQueryState(invoicesKey('2026-12', 1))!.status).toBe('error')
    expect(await title('103')).toBeVisible()
    expect(screen.queryByText(/mất mạng/)).toBeNull()
  })

  it('starts at the first unsent room, lowest floor first, and counts the unpaid ones', async () => {
    await show({ phone: true })
    expect(await title('103')).toBeVisible()
    expect(screen.getByText('Đã gửi 2/5 phòng')).toBeVisible()
    expect(screen.getAllByRole('button', { name: /^Phòng \d+,/ }).map((b) => b.getAttribute('aria-label'))).toEqual([
      'Phòng 101, đã gửi',
      'Phòng 102, đã gửi',
      'Phòng 103, chưa gửi',
      'Phòng 104, chưa gửi',
      'Phòng 201, chưa gửi'
    ])
    expect(screen.getByRole('link', { name: 'Đóng' })).toHaveAttribute('href', '#/hoa-don')
    expect(posts()).toEqual([])
  })

  it('on the computer: copies the picture, then opens Zalo, then offers "Đã gửi"', async () => {
    const { user, tab, write } = await show()
    await picture('103')
    expect(screen.queryByRole('button', { name: /^Đã gửi,/ })).not.toBeInTheDocument()
    await waitFor(() => expect(button('Sao chép ảnh, mở Zalo')).toBeEnabled())
    await user.click(button('Sao chép ảnh, mở Zalo'))
    expect(await screen.findByText('Ctrl + V')).toBeVisible()
    expect(log).toEqual(['copied', 'open https://zalo.me/0901234567'])
    expect(tab.opener).toBeNull()
    expect(screen.getByRole('link', { name: /^Mở Zalo/ })).toHaveAttribute('href', 'https://zalo.me/0901234567')
    expect(screen.queryByText(BLOCKED)).not.toBeInTheDocument()
    expect(await copied(write, 0)).toBe('103 1000000')
    expect(posts()).toEqual([])
    await user.click(button('Đã gửi, sang 104'))
    expect(await title('104')).toBeVisible()
    expect(posts()).toEqual([marked(3)])
    expect(screen.getByText('Đã gửi 3/5 phòng')).toBeVisible()
    expect(cached(3)).toBe(SENT)
    expect(screen.queryByText('Ctrl + V')).not.toBeInTheDocument()
  })

  it('a refused copy is reported, opens nothing, and the slip can still be saved and marked', async () => {
    const { user, open } = await show({ copy: 'no' })
    await waitFor(() => expect(button('Sao chép ảnh, mở Zalo')).toBeEnabled())
    await user.click(button('Sao chép ảnh, mở Zalo'))
    await waitFor(() =>
      expect(sonner.error).toHaveBeenCalledWith(expect.stringContaining('Không sao chép được'), expect.anything())
    )
    expect(open).not.toHaveBeenCalled()
    expect(screen.queryByText('Ctrl + V')).not.toBeInTheDocument()
    expect(button('Lưu ảnh')).toBeEnabled()
    expect(screen.getByRole('link', { name: /^Mở Zalo/ })).toHaveAttribute('href', 'https://zalo.me/0901234567')
    expect(button('Đã gửi, sang 104')).toBeEnabled()
    expect(posts()).toEqual([])
  })

  it('a blocked Zalo tab leaves a "Mở Zalo" link', async () => {
    const { user } = await show({ popup: false })
    await waitFor(() => expect(button('Sao chép ảnh, mở Zalo')).toBeEnabled())
    await user.click(button('Sao chép ảnh, mở Zalo'))
    const link = await screen.findByRole('link', { name: /^Mở Zalo/ })
    expect(link).toHaveAttribute('href', 'https://zalo.me/0901234567')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
    expect(screen.getByText(BLOCKED)).toBeVisible()
    expect(screen.getByText('Ctrl + V')).toBeVisible()
  })

  it('no mobile number: says so, still copies and marks', async () => {
    const { user, open } = await show()
    await title('103')
    await user.click(chip('104'))
    expect(screen.getByText('Chưa có số điện thoại nên không mở được Zalo của người này.')).toBeVisible()
    await waitFor(() => expect(button('Sao chép ảnh')).toBeEnabled())
    await user.click(button('Sao chép ảnh'))
    await screen.findByText('Ctrl + V')
    expect(open).not.toHaveBeenCalled()
    await user.click(button('Đã gửi, sang 201'))
    expect(await title('201')).toBeVisible()
    expect(posts()).toEqual([marked(4)])
  })

  it('"Để sau" goes on without the API; the end says who is left', async () => {
    const { user } = await show()
    await title('103')
    for (let i = 0; i < 3; i++) await user.click(button('Để sau'))
    expect(screen.getByText('Còn 3 phòng chưa gửi')).toBeVisible()
    expect(screen.getByText('Phòng 103, 104, 201. Bấm số phòng ở trên để gửi tiếp.')).toBeVisible()
    expect(posts()).toEqual([])
    await user.click(button('Xem lại danh sách'))
    expect(await title('103')).toBeVisible()
  })

  it('the last one marked ends with all sent', async () => {
    invoices = [inv(3, '103'), inv(1, '101', { sentAt: SENT })]
    const { user } = await show({ phone: true })
    await title('103')
    await user.click(button('Đã gửi, xong'))
    expect(await screen.findByText('Đã gửi hết 2 phòng')).toBeVisible()
    expect(screen.getByText('Bấm số phòng để gửi lại khi cần.')).toBeVisible()
  })

  it('after the last room it goes back to the ones put off', async () => {
    const { user } = await show({ phone: true })
    await title('103')
    await user.click(chip('201'))
    await user.click(button('Đã gửi, sang 103'))
    expect(await title('103')).toBeVisible()
  })

  it('a sent room can be marked unsent again, without an amount', async () => {
    const { user } = await show()
    await title('103')
    expect(screen.queryByRole('button', { name: 'Đánh dấu chưa gửi' })).not.toBeInTheDocument()
    await user.click(chip('101'))
    await user.click(button('Đánh dấu chưa gửi'))
    await waitFor(() => expect(screen.getByText('Đã gửi 1/5 phòng')).toBeVisible())
    expect(posts()).toStrictEqual([['/invoices/1/sent', { sent: false }]])
    expect(await title('101')).toBeVisible()
    expect(cached(1)).toBeNull()
  })

  it('a failed mark stays on the room and says why', async () => {
    fail = new Error('Không kết nối được máy chủ.')
    const { user } = await show({ phone: true })
    await title('103')
    await user.click(button('Đã gửi, sang 104'))
    await waitFor(() => expect(sonner.error).toHaveBeenCalledWith(fail!.message, expect.anything()))
    expect(await title('103')).toBeVisible()
    expect(screen.getByText('Đã gửi 2/5 phòng')).toBeVisible()
  })

  it('edited elsewhere (409): says so, reloads and redraws the slip, stays, and sends the new total next', async () => {
    const { user, write } = await show()
    await waitFor(() => expect(button('Sao chép ảnh, mở Zalo')).toBeEnabled())
    await user.click(button('Sao chép ảnh, mở Zalo'))
    await screen.findByText('Ctrl + V')
    invoices.find((i) => i.id === 3)!.total = 1_200_000
    fail = new ApiError(EDITED, 409)
    await user.click(button('Đã gửi, sang 104'))
    await waitFor(() => expect(sonner.error).toHaveBeenCalledWith(EDITED, expect.anything()))
    await waitFor(async () => expect(await picture('103')).toHaveAttribute('src', 'data:image/png;base64,103-1200000'))
    expect(await title('103')).toBeVisible()
    expect(screen.getByText('Đã gửi 2/5 phòng')).toBeVisible()
    // the picture on the clipboard is the old one: it has to be copied again
    expect(screen.queryByText('Ctrl + V')).not.toBeInTheDocument()
    fail = null
    await waitFor(() => expect(button('Sao chép ảnh, mở Zalo')).toBeEnabled())
    await user.click(button('Sao chép ảnh, mở Zalo'))
    await screen.findByText('Ctrl + V')
    expect(await copied(write, 1)).toBe('103 1200000')
    await user.click(button('Đã gửi, sang 104'))
    expect(await title('104')).toBeVisible()
    expect(posts()).toEqual([marked(3), marked(3, 1_200_000)])
  })

  it('"Sao chép lại" only copies; the "Mở Zalo" link is there to reopen it', async () => {
    const { user, open, write } = await show()
    await waitFor(() => expect(button('Sao chép ảnh, mở Zalo')).toBeEnabled())
    await user.click(button('Sao chép ảnh, mở Zalo'))
    await screen.findByText('Ctrl + V')
    await user.click(button('Sao chép lại'))
    await waitFor(() => expect(write).toHaveBeenCalledTimes(2))
    await new Promise((resolve) => setTimeout(resolve, 20)) // past the write
    expect(open).toHaveBeenCalledTimes(1)
    expect(screen.getByRole('link', { name: /^Mở Zalo/ })).toBeVisible()
  })

  it('gone elsewhere (404): says so and reloads', async () => {
    const { user } = await show({ phone: true })
    await title('103')
    invoices = invoices.filter((i) => i.id !== 3)
    fail = new ApiError('Không tìm thấy hóa đơn.', 404)
    await user.click(button('Đã gửi, sang 104'))
    await waitFor(() => expect(screen.getByText('Đã gửi 2/4 phòng')).toBeVisible())
    expect(sonner.error).toHaveBeenCalledWith('Không tìm thấy hóa đơn.', expect.anything())
    expect(await title('104')).toBeVisible()
  })

  it('keeps the whole invoice the server returns', async () => {
    const { user } = await show({ phone: true })
    await title('103')
    invoices.find((i) => i.id === 3)!.tenantName = 'Tên mới'
    await user.click(button('Đã gửi, sang 104'))
    await title('104')
    expect(client.getQueryData<MonthData>(invoicesKey('2026-12', 1))!.invoices.find((i) => i.id === 3)).toEqual(
      invoices.find((i) => i.id === 3)
    )
  })

  it('after undoing, the room heading has the focus', async () => {
    const { user } = await show({ phone: true })
    await title('103')
    await user.click(chip('101'))
    await user.click(button('Đánh dấu chưa gửi'))
    await waitFor(() => expect(screen.getByText('Đã gửi 1/5 phòng')).toBeVisible())
    expect(screen.getByRole('heading', { level: 2, name: 'Phòng 101' })).toHaveFocus()
  })

  it('after the last one, the end card title has the focus', async () => {
    invoices = [inv(3, '103')]
    const { user } = await show({ phone: true })
    await title('103')
    await user.click(button('Đã gửi, xong'))
    expect(await screen.findByText('Đã gửi hết 1 phòng')).toHaveFocus()
  })

  it('on the computer, a copy does not drop the focus', async () => {
    const { user } = await show()
    await waitFor(() => expect(button('Sao chép ảnh, mở Zalo')).toBeEnabled())
    await user.click(button('Sao chép ảnh, mở Zalo'))
    await screen.findByText('Ctrl + V')
    expect(document.body).not.toHaveFocus()
  })

  it.each([
    ['computer', {}],
    ['phone over plain http', { phone: true, secure: false }],
    ['phone over https', { phone: true }]
  ])('a picture that cannot be drawn: one message and "Lưu ảnh" (%s)', async (_name, device) => {
    vi.mocked(slipDataUrl).mockRejectedValue(new Error('canvas'))
    vi.mocked(slipBlob).mockRejectedValueOnce(new Error('canvas'))
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {})
    URL.createObjectURL = vi.fn(() => 'blob:x')
    URL.revokeObjectURL = vi.fn()
    const { user } = await show(device)
    await title('103')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Lưu ảnh' })).toBeEnabled())
    expect(sonner.error).toHaveBeenCalledTimes(1)
    expect(screen.queryByRole('button', { name: /^(Sao chép|Chia sẻ)/ })).not.toBeInTheDocument()
    await user.click(button('Lưu ảnh'))
    await waitFor(() => expect(click).toHaveBeenCalled())
  })

  it.each([
    ['plain http', false, 'Nhấn giữ ảnh'],
    ['https', true, 'Chia sẻ']
  ])('a phone over %s: the action and "Mở Zalo" come before the tall picture', async (_name, secure, first) => {
    await show({ phone: true, secure, share: true })
    const img = await picture('103')
    for (const el of [screen.getByText(first), screen.getByRole('link', { name: /^Mở Zalo/ })]) {
      expect(el.compareDocumentPosition(img) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    }
  })

  it('phone over http: a picture that is there can still be held when only the file failed', async () => {
    vi.mocked(slipBlob).mockRejectedValue(new Error('canvas'))
    await show({ phone: true, secure: false })
    await picture('103')
    expect(screen.getByText('Nhấn giữ ảnh')).toBeVisible()
  })

  // toBlob can take seconds in a tab that is behind the Zalo one
  it('shows the picture without waiting for the file to copy', async () => {
    vi.mocked(slipBlob).mockImplementation(() => new Promise(() => {}))
    await show()
    expect(await picture('103')).toBeVisible()
    expect(button('Sao chép ảnh, mở Zalo')).toBeDisabled()
  })

  // a reconnect, a 409 reload or an undo can bring a new total after the slip was already shared
  const edited = async (total: number) => {
    invoices.find((i) => i.id === 3)!.total = total
    await client.refetchQueries({ queryKey: invoicesKey('2026-12', 1) })
    await waitFor(() =>
      expect(screen.getByRole('img', { name: 'Ảnh phiếu phòng 103' })).toHaveAttribute(
        'src',
        `data:image/png;base64,103-${total}`
      )
    )
  }

  it('phone: a new total holds "Đã gửi" back until the new slip is seen', async () => {
    const { user } = await show({ phone: true })
    await picture('103')
    await edited(1_200_000)
    expect(screen.getByText(CHANGED)).toBeVisible()
    // two buttons, not one that changes its meaning: a double tap must not mark the invoice
    expect(button('Đã gửi, sang 104')).toBeDisabled()
    await user.dblClick(button('Đã xem phiếu mới'))
    expect(screen.queryByText(CHANGED)).not.toBeInTheDocument()
    expect(document.body).not.toHaveFocus()
    expect(posts()).toEqual([])
    await user.click(button('Đã gửi, sang 104'))
    await title('104')
    expect(posts()).toEqual([marked(3, 1_200_000)])
  })

  it.each([
    ['a payment recorded elsewhere', { paid: 200_000 }, 800_000],
    ['an older month owed as well', { oldDebt: [{ month: '2026-11', owed: 300_000 }] }, 1_300_000]
  ])('%s: the new slip has to be seen, and its amount is sent', async (_name, change, due) => {
    const { user } = await show({ phone: true })
    await picture('103')
    Object.assign(
      invoices.find((i) => i.id === 3)!,
      change
    )
    await client.refetchQueries({ queryKey: invoicesKey('2026-12', 1) })
    expect(await screen.findByText(CHANGED)).toBeVisible()
    expect(button('Đã gửi, sang 104')).toBeDisabled()
    await user.click(button('Đã xem phiếu mới'))
    await user.click(button('Đã gửi, sang 104'))
    await title('104')
    expect(posts()).toEqual([marked(3, due)])
  })

  it('computer without a clipboard: accepting is the last button, so none moves into its place', async () => {
    const { user } = await show({ secure: false })
    await picture('103')
    await edited(1_200_000)
    expect(button('Đã gửi, sang 104')).toBeDisabled()
    const accept = button('Đã xem phiếu mới')
    expect(button('Để sau').compareDocumentPosition(accept) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await user.click(accept)
    expect(button('Đã gửi, sang 104')).toBeEnabled()
    expect(posts()).toEqual([])
  })

  it('computer: the line stays until the new slip is copied, with no extra press', async () => {
    const { user } = await show()
    await waitFor(() => expect(button('Sao chép ảnh, mở Zalo')).toBeEnabled())
    await user.click(button('Sao chép ảnh, mở Zalo'))
    await screen.findByText('Ctrl + V')
    await edited(1_200_000)
    expect(screen.getByText(CHANGED)).toBeVisible()
    expect(screen.queryByRole('button', { name: /^(Đã gửi,|Đã xem)/ })).not.toBeInTheDocument()
    await waitFor(() => expect(button('Sao chép ảnh, mở Zalo')).toBeEnabled())
    await user.click(button('Sao chép ảnh, mở Zalo'))
    await screen.findByText('Ctrl + V')
    expect(screen.queryByText(CHANGED)).not.toBeInTheDocument()
    expect(button('Đã gửi, sang 104')).toBeEnabled()
  })

  it('no note when the total is as it was, or goes back to it', async () => {
    await show({ phone: true })
    await picture('103')
    await edited(1_000_000)
    expect(screen.queryByText(CHANGED)).not.toBeInTheDocument()
    await edited(1_200_000)
    await edited(1_000_000)
    expect(screen.queryByText(CHANGED)).not.toBeInTheDocument()
    expect(button('Đã gửi, sang 104')).toBeEnabled()
  })

  it('another room starts clean', async () => {
    const { user } = await show({ phone: true })
    await picture('103')
    await edited(1_200_000)
    await user.click(chip('104'))
    expect(screen.queryByText(CHANGED)).not.toBeInTheDocument()
    await user.click(chip('103'))
    expect(screen.queryByText(CHANGED)).not.toBeInTheDocument()
    expect(button('Đã gửi, sang 104')).toBeEnabled()
  })

  it('a phone over plain http: a real picture to press and hold, and the Zalo link', async () => {
    const { open } = await show({ phone: true, secure: false })
    expect(await picture('103')).toHaveAttribute('src', 'data:image/png;base64,103-1000000')
    expect(screen.getByText('Nhấn giữ ảnh')).toBeVisible()
    expect(screen.getByRole('link', { name: 'Mở Zalo 0901 234 567' })).toHaveAttribute(
      'href',
      'https://zalo.me/0901234567'
    )
    expect(screen.queryByRole('button', { name: /^(Sao chép|Chia sẻ|Lưu ảnh)/ })).not.toBeInTheDocument()
    expect(open).not.toHaveBeenCalled()
  })

  it('a phone over https shares the file, and sharing marks nothing', async () => {
    const { user, shareFile } = await show({ phone: true, share: true })
    await picture('103')
    await user.click(button('Chia sẻ'))
    await waitFor(() => expect(shareFile).toHaveBeenCalled())
    expect(screen.queryByText('Nhấn giữ ảnh')).not.toBeInTheDocument()
    expect(posts()).toEqual([])
  })

  it('no copy while the bank account is loading, or the picture would lack the QR', async () => {
    bankGate = new Promise(() => {})
    await show()
    await title('103')
    expect(button('Sao chép ảnh, mở Zalo')).toBeDisabled()
    expect(slipBlob).not.toHaveBeenCalled()
    expect(slipDataUrl).not.toHaveBeenCalled()
  })

  it('nothing left to collect: says so', async () => {
    invoices = [inv(6, '105', { paid: 1_000_000 })]
    await show()
    expect(await screen.findByText('Không còn hóa đơn nào chưa thu để gửi.')).toBeVisible()
  })
})
