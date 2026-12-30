import { useState } from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { api, ApiError } from '@/lib/api'
import { useBranch } from '@/lib/branch-store'
import { useMonth } from '@/lib/month-store'
import { drafts } from './drafts'
import { PendingForm } from './PendingForm'
import { ReadingsPage } from './ReadingsPage'
import { formatMoney, type Fee } from '@/lib/calc'
import type { PendingBill } from './types'

vi.mock('@/lib/api', async (orig) => ({ ...(await orig<typeof import('@/lib/api')>()), api: vi.fn() }))
vi.mock('@tanstack/react-router', async (orig) => ({
  ...(await orig<typeof import('@tanstack/react-router')>()),
  useRouterState: () => '/hoa-don/ghi-so'
}))
const mockApi = vi.mocked(api)

// [name, floor, old electric, old water, last month's kWh]
const HOUSE = [
  ['201', 2, 1512, 97, 130],
  ['101', 1, 1240, 86, 118],
  ['103', 1, 2105, 120, 118],
  ['102', 1, 980, 64, 95],
  ['204', 2, 1130, 73, 99]
] as const
const idOf = (name: string) => Number(name)
const rooms = HOUSE.map(([name, floor]) => ({
  id: idOf(name),
  name,
  floor,
  isActive: true,
  tenantName: `Khách ${name}`,
  phone: null,
  tenants: [],
  fees: []
}))
const pendingOf = ([name, , oldE, oldW, last]: (typeof HOUSE)[number]): PendingBill => ({
  branchId: 1,
  electricPrice: 3500,
  waterPrice: 15000,
  roomId: idOf(name),
  roomName: name,
  tenantName: `Khách ${name}`,
  tenantId: idOf(name),
  monthlyRent: 2_500_000,
  oldElectric: oldE,
  oldWater: oldW,
  fees: [],
  days: 31,
  monthDays: 31,
  previous: { electric: last, water: 5, days: 31 },
  saved: null
})

let pending: PendingBill[]
let prices: { electricPrice: number; waterPrice: number }
let invoices: object[]
let put: (body: PutBody) => unknown
let post: (body: PostBody) => unknown
let down = false // the month cannot be read either
interface PutBody {
  branchId: number
  month: string
  rows: {
    roomId: number
    tenantId: number
    newElectric: number | null
    newWater: number | null
    fees: object[]
    version: number
  }[]
}
interface PostBody {
  month: string
  rows: { roomId: number; total: number; fees: object[] }[]
  [key: string]: unknown
}
const offline = () => {
  throw new Error('Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.')
}
const sent = (method: string) => mockApi.mock.calls.filter(([m]) => m === method)

beforeEach(() => {
  useMonth.setState({ month: '2026-12', room: null })
  useBranch.setState({ branchId: 1 })
  drafts.clear()
  pending = HOUSE.map(pendingOf)
  invoices = []
  down = false
  prices = { electricPrice: 3500, waterPrice: 15000 }
  put = (b) => ({
    rows: b.rows.map(({ roomId, tenantId: _, version, ...r }) => {
      pending = pending.map((p) =>
        p.roomId === roomId ? { ...p, saved: { ...r, fees: r.fees as Fee[], version: version + 1 } } : p
      )
      return { roomId, status: 'saved', version: version + 1 }
    })
  })
  post = (b) => {
    pending = pending.filter((p) => !b.rows.some((r) => r.roomId === p.roomId))
    return { count: b.rows.length, total: 0 }
  }
  mockApi.mockReset()
  mockApi.mockImplementation(async (method, path, body) => {
    if (method === 'PUT') return put(body as PutBody)
    if (method === 'POST') return post(body as PostBody)
    if (path === '/branches') {
      return [
        { id: 1, name: 'Nhà 1', position: 0 },
        { id: 2, name: 'Nhà 2', position: 1 }
      ]
    }
    if (down) offline()
    if (path.startsWith('/settings')) return prices
    if (path.startsWith('/invoices?')) {
      return path.includes('month=2026-12') && path.includes('branchId=1')
        ? { invoices, pending: structuredClone(pending) }
        : {
            invoices: [],
            // room ids are unique across branches
            pending: HOUSE.map(pendingOf).map((p) =>
              path.includes('branchId=2') ? { ...p, roomId: p.roomId + 1000 } : p
            )
          }
    }
    if (path.startsWith('/rooms')) return rooms
    return []
  })
})

let client: QueryClient
const show = async () => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <ReadingsPage />
    </QueryClientProvider>
  )
  await electric('101')
  return userEvent.setup()
}
const electric = (room: string) => screen.findByRole('textbox', { name: `Số điện mới phòng ${room}` })
const water = (room: string) => screen.getByRole('textbox', { name: `Số nước mới phòng ${room}` })
const row = (room: string) => within(document.querySelector<HTMLElement>(`[data-room="${idOf(room)}"]`)!)
const type = async (user: ReturnType<typeof userEvent.setup>, room: string, e: number, w: number) => {
  await user.type(await electric(room), String(e))
  await user.type(water(room), String(w))
}
const btn = (name: string | RegExp) => screen.getByRole('button', { name })
// 101, 102 ordinary; 103 uses 366 kWh after 118
const typeThree = async (user: ReturnType<typeof userEvent.setup>) => {
  await type(user, '101', 1355, 91)
  await type(user, '102', 1078, 68)
  await type(user, '103', 2471, 126)
}

test('rooms are listed lowest floor first', async () => {
  await show()
  expect([...document.querySelectorAll('[data-room] h2')].map((h) => h.textContent)).toEqual([
    '101',
    '102',
    '103',
    '201',
    '204'
  ])
})

test('Lưu số sends the changed rooms only and bills nothing', async () => {
  const user = await show()
  await typeThree(user)
  await user.type(await electric('201'), '1640')
  await user.click(btn('Lưu số'))
  expect(await screen.findByText('Đã lưu số 4 phòng, chưa lập hóa đơn nào.')).toBeInTheDocument()
  const body = sent('PUT')[0][2] as PutBody
  expect(body).toMatchObject({ branchId: 1, month: '2026-12' })
  expect(body.rows.map((r) => r.roomId)).toEqual([101, 102, 103, 201])
  expect(body.rows[3]).toEqual({ roomId: 201, tenantId: 201, newElectric: 1640, newWater: null, fees: [], version: 0 })
  expect(sent('POST')).toHaveLength(0)
  expect(drafts.size).toBe(0)
  expect(await electric('101')).toHaveValue('1355') // now from what is saved
  expect(btn('Lưu số')).toBeDisabled()
  // the next change goes with the version the server answered
  await user.type(water('201'), '102')
  await user.click(btn('Lưu số'))
  await waitFor(() => expect(sent('PUT')).toHaveLength(2))
  expect((sent('PUT')[1][2] as PutBody).rows).toEqual([
    { roomId: 201, tenantId: 201, newElectric: 1640, newWater: 102, fees: [], version: 1 }
  ])
})

test('a one-off fee is added to the sum and can be removed', async () => {
  const user = await show()
  await type(user, '102', 1078, 68)
  const sum = () => screen.getByTestId('sum').textContent
  expect(sum()).toBe('2.903.000 đ')
  await user.click(row('102').getByRole('button', { name: /Phí phụ/ }))
  await user.type(row('102').getByRole('textbox', { name: 'Tên phí phụ phòng 102' }), 'Gửi xe')
  await user.type(row('102').getByRole('textbox', { name: 'Số tiền phí phụ phòng 102' }), '100000')
  await user.click(row('102').getByRole('button', { name: 'Thêm' }))
  expect(sum()).toBe('3.003.000 đ')
  await user.click(row('102').getByRole('button', { name: 'Bỏ phí Gửi xe' }))
  expect(sum()).toBe('2.903.000 đ')
})

test('a fee still in its boxes is sent when whole, and stops the send when not', async () => {
  const user = await show()
  await type(user, '102', 1078, 68)
  await user.click(row('102').getByRole('button', { name: /Phí phụ/ }))
  await user.type(row('102').getByRole('textbox', { name: 'Tên phí phụ phòng 102' }), 'Gửi xe')
  await user.click(btn('Lưu số'))
  expect(row('102').getByRole('alert')).toHaveTextContent('đủ tên và số tiền')
  await user.click(btn('Lập 1 hóa đơn'))
  const amount = row('102').getByRole('textbox', { name: 'Số tiền phí phụ phòng 102' })
  await user.type(amount, '999')
  await user.click(btn('Lưu số'))
  expect(row('102').getByRole('alert')).toHaveTextContent('1.000 đ')
  expect(sent('PUT')).toHaveLength(0)
  expect(sent('POST')).toHaveLength(0)
  await user.type(amount, '00')
  await user.click(btn('Lưu số'))
  await waitFor(() => expect(sent('PUT')).toHaveLength(1))
  expect((sent('PUT')[0][2] as PutBody).rows[0].fees).toEqual([{ name: 'Gửi xe', amount: 99900 }])
})

test('Lập holds back a doubled room and asks; Sửa số and Đúng, vẫn lập', async () => {
  const user = await show()
  await typeThree(user)
  expect(screen.getByText('Điện gấp 3,1 lần tháng trước (118 → 366 kWh)')).toBeInTheDocument()
  expect(screen.getByText('3 phòng đủ số, 1 cần xem lại')).toBeInTheDocument()
  await user.click(btn('Lập 2 hóa đơn'))
  expect(await screen.findByText('Đã lập 2 hóa đơn.')).toBeInTheDocument()
  expect(sent('POST')[0][1]).toBe('/invoices/import?branchId=1')
  expect((sent('POST')[0][2] as PostBody).rows.map((r) => r.roomId)).toEqual([101, 102])
  await electric('103')
  expect(drafts.size).toBe(1)
  await user.click(btn('Sửa số'))
  await waitFor(async () => expect(await electric('103')).toHaveFocus())
  await user.click(btn('Đúng, vẫn lập'))
  await waitFor(() => expect(sent('POST')).toHaveLength(2))
  expect((sent('POST')[1][2] as PostBody).rows.map((r) => r.roomId)).toEqual([103])
})

test('after billing, with nothing left to bill, the footer offers to send', async () => {
  invoices = [{ id: 1, roomId: 900, paidAt: null, sentAt: null, total: 1, paid: 0 }]
  await show()
  expect(screen.getByRole('link', { name: 'Gửi lần lượt 1 hóa đơn' })).toHaveAttribute('href', '#/hoa-don/gui')
  expect(screen.getByText('Đã lập 1/6 phòng')).toBeInTheDocument()
})

test('a repair nobody is sure of, and a room being edited in its own form', async () => {
  pending[1] = {
    ...pending[1], // 101
    heldIncidents: [{ id: 3, title: 'Khóa', cost: 50000, reportedOn: '2026-12-01', reason: 'x' }]
  }
  drafts.set('2026-12/102', { e: '1078', w: '68', fees: [], monthly: [], days: '10', base: 0 })
  const user = await show()
  await type(user, '101', 1355, 91)
  expect(row('101').getByText(/khoản sửa chữa chưa rõ/)).toBeInTheDocument()
  expect(row('102').getByText(/lập ở form của phòng/)).toBeInTheDocument()
  expect(btn('Lập 1 hóa đơn')).toBeInTheDocument()
  await user.click(row('101').getByRole('link', { name: 'Mở phòng' }))
  expect(useMonth.getState().room).toBe(101)
})

test('another device changed the room: the owner chooses', async () => {
  put = (b) => {
    pending[1] = { ...pending[1], saved: { newElectric: 1300, newWater: 90, fees: [], version: 7 } }
    return { rows: b.rows.map((r) => ({ roomId: r.roomId, status: 'conflict', version: 7 })) }
  }
  const user = await show()
  await type(user, '101', 1355, 91)
  await user.click(btn('Lưu số'))
  expect(await row('101').findByText(/Máy khác vừa đổi phòng này/)).toHaveTextContent('điện 1.300, nước 90')
  expect(await electric('101')).toHaveValue('1355')
  expect(screen.queryByRole('button', { name: /Lập \d+ hóa đơn/ })).not.toBeInTheDocument()
  await user.click(btn('Giữ số của mình'))
  put = (b) => ({ rows: b.rows.map((r) => ({ roomId: r.roomId, status: 'saved', version: 8 })) })
  await user.click(btn('Lưu số'))
  await waitFor(() => expect(sent('PUT')).toHaveLength(2))
  expect((sent('PUT')[1][2] as PutBody).rows[0]).toMatchObject({ newElectric: 1355, version: 7 })
})

test('Dùng số của máy kia drops what was typed over an older version', async () => {
  pending[1] = { ...pending[1], saved: { newElectric: 1300, newWater: 90, fees: [], version: 7 } }
  drafts.set('2026-12/101', { e: '1355', w: '91', fees: [], monthly: [], base: 2 })
  const user = await show()
  await user.click(btn('Dùng số của máy kia'))
  expect(await electric('101')).toHaveValue('1300')
  expect(drafts.size).toBe(0)
})

test.each([
  ['billed', 'vừa được lập hóa đơn'],
  ['gone', 'đã trả hoặc không còn cho thuê']
])('a %s room says so and only its typed values go', async (status, words) => {
  put = (b) => {
    pending = pending.filter((p) => p.roomId !== 101)
    return { rows: b.rows.map((r) => ({ roomId: r.roomId, status: r.roomId === 101 ? status : 'saved', version: 1 })) }
  }
  const user = await show()
  await type(user, '101', 1355, 91)
  await user.click(btn('Lưu số'))
  await waitFor(() => expect(row('101').getByRole('status')).toHaveTextContent(words))
  // the typed values stay on a card until the owner throws them away
  expect(row('101').getByText(/điện 1\.355, nước 91/)).toBeInTheDocument()
  expect(drafts.size).toBe(1)
  await user.click(row('101').getByRole('button', { name: 'Bỏ số đã gõ' }))
  expect(drafts.size).toBe(0)
  expect(document.querySelector('[data-room="101"]')).toBeNull()
})

test('a refused bill names its row, reloads and keeps the numbers', async () => {
  post = () => {
    throw new ApiError('Giá hoặc số liệu vừa thay đổi.', 409, 102) // the id, not the text, names the row
  }
  const user = await show()
  await type(user, '101', 1355, 91)
  await type(user, '102', 1078, 68)
  const reads = () => mockApi.mock.calls.filter(([, p]) => p.startsWith('/invoices?')).length
  const before = reads()
  await user.click(btn('Lập 2 hóa đơn'))
  expect(await row('102').findByRole('alert')).toHaveTextContent('vừa thay đổi')
  expect(row('101').getByRole('alert')).toBeEmptyDOMElement()
  expect(reads()).toBeGreaterThan(before)
  expect(await electric('102')).toHaveValue('1078')
})

test('with no network the numbers stay, and billing waits for a reload', async () => {
  const user = await show()
  await type(user, '101', 1355, 91)
  put = offline
  await user.click(btn('Lưu số'))
  expect(await screen.findByText(/Không kết nối/)).toBeInTheDocument()
  expect(btn('Lưu số')).toBeEnabled()
  put = (b) => ({ rows: b.rows.map((r) => ({ roomId: r.roomId, status: 'saved', version: 1 })) })
  post = offline
  down = true
  await user.click(btn('Lập 1 hóa đơn'))
  await waitFor(() => expect(sent('POST')).toHaveLength(1))
  expect(await electric('101')).toHaveValue('1355')
  await user.click(btn('Lập 1 hóa đơn')) // cannot reload yet: nothing is sent
  await waitFor(() => expect(btn('Lập 1 hóa đơn')).toBeEnabled())
  expect(sent('POST')).toHaveLength(1)
  down = false
  await user.click(btn('Lập 1 hóa đơn')) // reloads first
  expect(await screen.findByText(/Chưa lập hóa đơn nào, bạn có thể bấm Lập lại/)).toBeInTheDocument()
  expect(sent('POST')).toHaveLength(1)
})

test('two quick presses send once', async () => {
  let release = () => {}
  post = () => new Promise((resolve) => (release = () => resolve({ count: 1, total: 0 })))
  const user = await show()
  await type(user, '101', 1355, 91)
  const make = btn('Lập 1 hóa đơn')
  fireEvent.click(make)
  fireEvent.click(make)
  await waitFor(() => expect(sent('POST')).toHaveLength(1))
  await act(async () => release())
  expect(sent('POST')).toHaveLength(1)
  expect(sent('PUT')).toHaveLength(1)
})

test('Lập saves first and bills exactly what was saved', async () => {
  const user = await show()
  await typeThree(user)
  await user.click(btn('Lập 2 hóa đơn'))
  await waitFor(() => expect(sent('POST')).toHaveLength(1))
  expect(mockApi.mock.calls.map(([m]) => m).filter((m) => m !== 'GET')).toEqual(['PUT', 'POST'])
  const saved = (sent('PUT')[0][2] as PutBody).rows
  const billed = (sent('POST')[0][2] as PostBody).rows
  expect(saved.map((r) => r.roomId)).toEqual([101, 102]) // the held room is neither saved nor billed
  // with the versions the save answered, not the ones it was sent with
  expect(billed).toMatchObject(saved.map(({ version, ...r }) => ({ ...r, readingVersion: version + 1 })))
})

test('a fee added on another device stops Lập, even for a room nobody typed in here', async () => {
  const mine = { newElectric: 1355, newWater: 91, fees: [], version: 3 }
  pending[1] = { ...pending[1], saved: mine }
  put = (b) => {
    pending[1] = { ...pending[1], saved: { ...mine, fees: [{ name: 'Gửi xe', amount: 100000 }], version: 4 } }
    return { rows: b.rows.map((r) => ({ roomId: r.roomId, status: 'conflict', version: 4 })) }
  }
  const user = await show()
  await user.click(btn('Lập 1 hóa đơn'))
  expect(await row('101').findByText(/Máy khác vừa đổi phòng này/)).toHaveTextContent('Gửi xe 100.000 đ')
  expect((sent('PUT')[0][2] as PutBody).rows[0]).toMatchObject({ roomId: 101, version: 3 })
  expect(sent('POST')).toHaveLength(0)
  expect(await electric('101')).toHaveValue('1355')
})

test('nothing is billed when the save before it fails', async () => {
  put = offline
  const user = await show()
  await type(user, '101', 1355, 91)
  await user.click(btn('Lập 1 hóa đơn'))
  expect(await screen.findByText(/Không kết nối/)).toBeInTheDocument()
  expect(sent('POST')).toHaveLength(0)
  expect(await electric('101')).toHaveValue('1355')
})

test('a bill refused after the save keeps the values, and the next press sends the new versions', async () => {
  const take = post
  post = () => {
    throw new ApiError('Giá hoặc số liệu vừa thay đổi.', 409, 101)
  }
  const user = await show()
  await type(user, '101', 1355, 91)
  await user.click(btn('Lập 1 hóa đơn'))
  expect(await row('101').findByText(/vừa thay đổi/)).toBeInTheDocument()
  expect(await electric('101')).toHaveValue('1355')
  post = take
  await user.click(btn('Lập 1 hóa đơn'))
  expect(await screen.findByText('Đã lập 1 hóa đơn.')).toBeInTheDocument()
  expect((sent('PUT')[1][2] as PutBody).rows[0]).toMatchObject({ newElectric: 1355, version: 1 })
})

test('warns when the branch has no prices yet', async () => {
  prices = { electricPrice: 0, waterPrice: 0 }
  await show()
  expect(screen.getByText(/chưa nhập giá điện nước/)).toBeInTheDocument()
})

test('the bar is as full as the text says', async () => {
  invoices = [{ id: 1, roomId: 900, paidAt: null, sentAt: null, total: 1, paid: 0 }]
  const user = await show()
  await type(user, '101', 1355, 91)
  expect(screen.getByText('Đã lập 1/6 phòng')).toBeInTheDocument()
  expect(parseFloat(screen.getByTestId('bar').style.width)).toBeCloseTo(100 / 6)
})

test('with only an unusual room left, sending leads and the other two stay', async () => {
  const take = post
  post = (b) => {
    invoices = b.rows.map((r) => ({ id: r.roomId, roomId: r.roomId, paidAt: null, sentAt: null, total: 1, paid: 0 }))
    return take(b)
  }
  const user = await show()
  await typeThree(user)
  await user.click(btn('Lập 2 hóa đơn'))
  const send = await screen.findByRole('link', { name: 'Gửi lần lượt 2 hóa đơn' })
  expect(send).toHaveAttribute('href', '#/hoa-don/gui')
  expect(send).toHaveAttribute('data-variant', 'default')
  expect(btn('Lưu số')).toHaveAttribute('data-variant', 'outline') // 103 is not saved yet
  expect(btn('Xem phòng cần sửa')).toBeInTheDocument()
})

test('every room billed: only sending is left', async () => {
  pending = []
  invoices = [
    { id: 1, roomId: 101, paidAt: null, sentAt: null, total: 1, paid: 0 },
    { id: 2, roomId: 102, paidAt: null, sentAt: '2026-12-02', total: 1, paid: 0 },
    { id: 3, roomId: 103, paidAt: '2026-12-02', sentAt: null, total: 1, paid: 1 }
  ]
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ReadingsPage />
    </QueryClientProvider>
  )
  expect(await screen.findByRole('link', { name: 'Gửi lần lượt 1 hóa đơn' })).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /Lưu số|Lập/ })).not.toBeInTheDocument()
})

test('a fee in its boxes over a save whose reply was lost: the next press saves it', async () => {
  const keep = put
  put = (b) => {
    keep(b) // the server saved, the reply never came
    return offline()
  }
  const user = await show()
  await type(user, '101', 1355, 91)
  await user.click(btn('Lưu số'))
  await screen.findByText(/Không kết nối/)
  // a server that compares versions, as the real one does
  put = (b) =>
    b.rows[0].version === 1
      ? keep(b)
      : { rows: b.rows.map((r) => ({ roomId: r.roomId, status: 'conflict', version: 1 })) }
  await user.click(row('101').getByRole('button', { name: /Phí phụ/ }))
  await user.type(row('101').getByRole('textbox', { name: 'Tên phí phụ phòng 101' }), 'Gửi xe')
  await user.type(row('101').getByRole('textbox', { name: 'Số tiền phí phụ phòng 101' }), '100000')
  await user.click(btn('Lưu số')) // version 0: refused, the reload shows the same readings
  expect(await row('101').findByText(/Đã tải lại số mới nhất/)).toBeInTheDocument()
  await user.click(btn('Lưu số'))
  expect(await screen.findByText(/Đã lưu số 1 phòng/)).toBeInTheDocument()
  expect((sent('PUT')[2][2] as PutBody).rows[0]).toMatchObject({ version: 1, fees: [{ name: 'Gửi xe' }] })
})

test.each([
  ['the owner types in another room', false],
  ['nobody is typing', true]
])('after a refusal the focus moves only when %s', async (_, moves) => {
  let release = () => {}
  put = (b) =>
    new Promise((resolve) => {
      release = () => resolve({ rows: b.rows.map((r) => ({ roomId: r.roomId, status: 'billed', version: 0 })) })
    })
  const user = await show()
  await type(user, '101', 1355, 91)
  await user.click(btn('Lưu số'))
  if (!moves) await user.click(await electric('201'))
  await act(async () => release())
  await row('101').findByText(/vừa được lập hóa đơn/)
  await act(() => new Promise((resolve) => setTimeout(resolve, 20)))
  if (moves) expect(await electric('101')).toHaveFocus()
  else expect(await electric('201')).toHaveFocus()
})

test('the rows cannot be typed in while Lập runs', async () => {
  let release = () => {}
  const take = post
  post = (b) => new Promise((resolve) => (release = () => resolve(take(b))))
  const user = await show()
  await type(user, '101', 1355, 91)
  await user.click(btn('Lập 1 hóa đơn'))
  await waitFor(() => expect(sent('POST')).toHaveLength(1))
  expect(await electric('101')).toBeDisabled()
  expect(await electric('201')).toBeDisabled()
  expect(row('201').getByRole('button', { name: /Phí phụ/ })).toBeDisabled()
  await act(async () => release())
  await screen.findByText('Đã lập 1 hóa đơn.')
  expect(await electric('201')).toBeEnabled()
  await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus())
})

test('typing goes on while Lưu số runs', async () => {
  put = () => new Promise(() => {})
  const user = await show()
  await type(user, '101', 1355, 91)
  await user.click(btn('Lưu số'))
  expect(await electric('201')).toBeEnabled()
})

test('a room that left the list keeps what was typed until dismissed', async () => {
  pending = pending.filter((p) => p.roomId !== 101)
  drafts.set('2026-12/101', { e: '1355', w: '91', fees: [{ name: 'Gửi xe', amount: '100000' }], monthly: [], base: 0 })
  const user = userEvent.setup()
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ReadingsPage />
    </QueryClientProvider>
  )
  await electric('102')
  expect(row('101').getByText('101')).toBeInTheDocument()
  expect(row('101').getByText(/điện 1\.355, nước 91, Gửi xe 100\.000 đ/)).toBeInTheDocument()
  await user.click(row('101').getByRole('button', { name: 'Bỏ số đã gõ' }))
  expect(drafts.size).toBe(0)
  expect(document.querySelector('[data-room="101"]')).toBeNull()
})

test.each([
  ['the save is refused', 'put'],
  ['the import is refused', 'post'],
  ['the save gets no reply', 'offline']
])('says nothing was billed when %s', async (_, what) => {
  if (what === 'put') put = (b) => ({ rows: b.rows.map((r) => ({ roomId: r.roomId, status: 'billed', version: 0 })) })
  if (what === 'offline') put = offline
  post = () => {
    throw new ApiError('Có lỗi.', 409)
  }
  const user = await show()
  await type(user, '101', 1355, 91)
  await user.click(btn('Lập 1 hóa đơn'))
  expect(await screen.findByText('Chưa lập hóa đơn nào.')).toBeInTheDocument()
})

test.each([
  [true, /Không nhận được trả lời.*1 hóa đơn đã được lập/],
  [false, /Không nhận được trả lời.*Chưa lập hóa đơn nào, bạn có thể bấm Lập lại/]
])('after a lost import reply it says what the reload found (billed: %s)', async (billed, words) => {
  const take = post
  post = (b) => {
    if (billed) take(b)
    return offline()
  }
  const user = await show()
  await type(user, '101', 1355, 91)
  await user.click(btn('Lập 1 hóa đơn'))
  expect(await screen.findByText(words)).toBeInTheDocument()
})

test('a half-filled fee from the room form opens in the fee boxes', async () => {
  drafts.set('2026-12/101', { e: '1355', w: '91', fees: [{ name: 'Gửi xe', amount: '' }], monthly: [], base: 0 })
  const user = await show()
  expect(row('101').getByRole('textbox', { name: 'Tên phí phụ phòng 101' })).toHaveValue('Gửi xe')
  await user.type(row('101').getByRole('textbox', { name: 'Số tiền phí phụ phòng 101' }), '50000')
  await user.click(btn('Lưu số'))
  await waitFor(() => expect(sent('PUT')).toHaveLength(1))
  expect((sent('PUT')[0][2] as PutBody).rows[0].fees).toEqual([{ name: 'Gửi xe', amount: 50000 }])
})

const oldCard = () => within(screen.getByRole('group', { name: 'Số đã gõ cho người thuê trước, phòng 101' }))
const moveIn = () => {
  pending = pending.map((p) => (p.roomId === 101 ? { ...p, tenantId: 999, tenantName: 'Người mới', saved: null } : p))
}

test('what was typed for the former tenant never reaches the new one', async () => {
  const keep = put
  put = (b) => {
    moveIn()
    return { rows: b.rows.map((r) => ({ roomId: r.roomId, status: 'gone', version: 0 })) }
  }
  const user = await show()
  await type(user, '101', 1355, 91)
  await user.click(btn('Lưu số'))
  expect(await screen.findByText('Người mới')).toBeInTheDocument()
  expect(row('101').getByText(/Người thuê của phòng này vừa đổi/)).toBeInTheDocument()
  expect(await electric('101')).toHaveValue('')
  expect(water('101')).toHaveValue('')
  expect(oldCard().getByText(/điện 1\.355, nước 91/)).toBeInTheDocument()
  put = keep
  await type(user, '102', 1078, 68)
  await user.click(btn('Lập 1 hóa đơn'))
  await screen.findByText('Đã lập 1 hóa đơn.')
  expect((sent('POST')[0][2] as PostBody).rows.map((r) => r.roomId)).toEqual([102])
  // the new tenant's own numbers live beside the old ones
  await type(user, '101', 1300, 90)
  expect(oldCard().getByText(/điện 1\.355, nước 91/)).toBeInTheDocument()
  expect(drafts.size).toBe(2)
  await user.click(btn('Lập 1 hóa đơn'))
  await waitFor(() => expect(sent('POST')).toHaveLength(2))
  expect((sent('POST')[1][2] as PostBody).rows).toMatchObject([{ roomId: 101, newElectric: 1300 }])
  await user.click(oldCard().getByRole('button', { name: 'Bỏ số đã gõ' }))
  expect(drafts.size).toBe(0)
})

test('the room form does not offer the former tenant’s numbers either', async () => {
  const user = userEvent.setup()
  const form = (p: PendingBill) => <PendingForm p={p} prices={p} month='2026-12' onSaved={async () => {}} />
  const first = render(form(pendingOf(HOUSE[1])))
  const field = () => screen.getByRole('textbox', { name: 'Số điện mới, phòng 101' })
  await user.type(field(), '1355')
  first.unmount()
  // the same name, another person
  pending[1] = { ...pending[1], tenantId: 999 }
  const second = render(form(pending[1]))
  expect(field()).toHaveValue('')
  await user.type(field(), '1300')
  expect(drafts.size).toBe(2)
  second.unmount()
  await show()
  expect(await electric('101')).toHaveValue('1300')
  expect(oldCard().getByText(/điện 1\.355/)).toBeInTheDocument()
})

test('a refused import leaves no draft for rooms nobody typed in', async () => {
  pending[1] = { ...pending[1], saved: { newElectric: 1355, newWater: 91, fees: [], version: 3 } }
  post = () => {
    throw new ApiError('Có lỗi.', 409)
  }
  const user = await show()
  await user.click(btn('Lập 1 hóa đơn'))
  await screen.findByText('Chưa lập hóa đơn nào.')
  await screen.findByText('Có lỗi.')
  expect(drafts.size).toBe(0)
})

const STALE = 'Số phòng 101 vừa được sửa ở máy khác. Hãy xem lại rồi lập.'
const theirs = { newElectric: 1355, newWater: 91, fees: [{ name: 'Gửi xe', amount: 100000 }], version: 5 }

test('a correction saved elsewhere between the save and the bill: nothing billed, the owner chooses', async () => {
  const take = post
  post = () => {
    pending[1] = { ...pending[1], saved: theirs }
    throw new ApiError(STALE, 409, 101)
  }
  const user = await show()
  await type(user, '101', 1355, 91)
  await user.click(btn('Lập 1 hóa đơn'))
  expect(await row('101').findByText(/Máy khác vừa đổi phòng này/)).toHaveTextContent('Gửi xe 100.000 đ')
  expect(row('101').getByText(STALE)).toBeInTheDocument()
  expect(screen.getByText('Chưa lập hóa đơn nào.')).toBeInTheDocument()
  expect(await electric('101')).toHaveValue('1355')
  expect(screen.queryByRole('button', { name: /^Lập \d/ })).not.toBeInTheDocument()
  post = take
  await user.click(btn('Giữ số của mình'))
  await user.click(btn('Lập 1 hóa đơn'))
  await screen.findByText('Đã lập 1 hóa đơn.')
  expect((sent('PUT')[1][2] as PutBody).rows[0]).toMatchObject({ version: 5, fees: [] })
  expect((sent('POST')[1][2] as PostBody).rows[0]).toMatchObject({ readingVersion: 6, tenantId: 101 })
})

// RoomPanel redraws the form when the reload changed the room.
function Form({ first }: { first: PendingBill }) {
  const [p, setP] = useState(first)
  return (
    <PendingForm
      key={JSON.stringify(p)}
      p={p}
      prices={p}
      month='2026-12'
      onSaved={async () => {}}
      reload={async () => setP(structuredClone(pending[1]))}
    />
  )
}
const make = () => btn(/^Lập hóa đơn/)
const mine = { newElectric: 1355, newWater: 91, fees: [], version: 3 }

test.each(['Giữ số của mình', 'Dùng số của máy kia'])('the room form, changed elsewhere: %s', async (choice) => {
  pending[1] = { ...pending[1], saved: mine }
  post = () => {
    pending[1] = { ...pending[1], saved: theirs }
    throw new ApiError(STALE, 409, 101)
  }
  const user = userEvent.setup()
  render(<Form first={pending[1]} />)
  await user.click(make())
  expect(await screen.findByText(/Máy khác vừa đổi phòng này/)).toHaveTextContent('Gửi xe 100.000 đ')
  expect(sent('POST')[0][2] as PostBody).toMatchObject({ readingVersion: 3, tenantId: 101 })
  expect(screen.getByRole('textbox', { name: 'Số điện mới, phòng 101' })).toHaveValue('1355')
  expect(make()).toBeDisabled()
  post = () => ({ total: 1 })
  await user.click(btn(choice))
  expect(screen.queryByText(/Máy khác vừa đổi/)).not.toBeInTheDocument()
  const fee = screen.queryByRole('textbox', { name: 'Tên khoản phí 1, phòng 101' })
  if (choice === 'Giữ số của mình') expect(fee).toBeNull()
  else expect(fee).toHaveValue('Gửi xe')
  await user.click(make())
  await waitFor(() => expect(sent('POST')).toHaveLength(2))
  expect(sent('POST')[1][2] as PostBody).toMatchObject({
    readingVersion: 5,
    fees: choice === 'Giữ số của mình' ? [] : theirs.fees
  })
})

// What another page had read before: it must be read again when that page opens.
const overview = ['overview', '2026-12', 1]
const stale = (key: unknown[]) => client.getQueryState(key)?.isInvalidated
const monthReads = () => mockApi.mock.calls.filter(([, p]) => p.startsWith('/invoices?')).length

test('Lưu số leaves the invoices page and the overview to be read again', async () => {
  const user = await show()
  client.setQueryData(overview, {})
  await type(user, '101', 1355, 91)
  await user.click(btn('Lưu số'))
  await screen.findByText(/Đã lưu số 1 phòng/)
  expect(stale(overview)).toBe(true)
  expect(stale(['invoices-page', '2026-12', 1])).toBe(true)
  expect(monthReads()).toBe(1) // marked only: this page already shows what was saved
})

test('Lập leaves the overview to be read again and reads the month anew', async () => {
  const user = await show()
  await type(user, '101', 1355, 91)
  client.setQueryData(overview, {})
  const before = monthReads()
  await user.click(btn('Lập 1 hóa đơn'))
  await screen.findByText('Đã lập 1 hóa đơn.')
  expect(stale(overview)).toBe(true)
  await waitFor(() => expect(monthReads()).toBeGreaterThan(before))
})

test('another month or branch starts from its own numbers', async () => {
  const user = await show()
  await type(user, '101', 1355, 91)
  act(() => useMonth.setState({ month: '2026-11' }))
  await waitFor(async () => expect(await electric('101')).toHaveValue(''))
  act(() => useMonth.setState({ month: '2026-12' }))
  await waitFor(async () => expect(await electric('101')).toHaveValue('1355'))
  act(() => useBranch.setState({ branchId: 2 }))
  await waitFor(async () => expect(await electric('101')).toHaveValue(''))
})

test('Enter goes from electric to water to the next room', async () => {
  const user = await show()
  await user.click(await electric('101'))
  await user.keyboard('{Enter}')
  expect(water('101')).toHaveFocus()
  await user.keyboard('{Enter}')
  expect(await electric('102')).toHaveFocus()
})

test('the room form starts from what is saved', () => {
  const p = {
    ...pendingOf(HOUSE[1]),
    saved: { newElectric: 1355, newWater: 91, fees: [{ name: 'Gửi xe', amount: 100000 }], version: 3 }
  }
  render(<PendingForm p={p} prices={p} month='2026-12' onSaved={async () => {}} />)
  expect(screen.getByRole('textbox', { name: 'Số điện mới, phòng 101' })).toHaveValue('1355')
  expect(screen.getByRole('textbox', { name: 'Tên khoản phí 1, phòng 101' })).toHaveValue('Gửi xe')
  expect(drafts.size).toBe(0)
})

describe('a month that has not come', () => {
  const why = 'Chưa đến tháng 01/2999 nên chưa ghi số hay lập hóa đơn được.'
  it('keeps both buttons of the readings page shut and says why', async () => {
    useMonth.setState({ month: '2999-01' })
    await show()
    await userEvent.type(screen.getByRole('textbox', { name: 'Số điện mới phòng 101' }), '1355')
    await userEvent.type(screen.getByRole('textbox', { name: 'Số nước mới phòng 101' }), '90')
    expect(screen.getByText(why)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Lưu số' })).toBeDisabled()
    expect(screen.getByRole('button', { name: /^Lập/ })).toBeDisabled()
  })
  it('keeps the room form shut and says why', async () => {
    const p = pendingOf(HOUSE[1])
    render(<PendingForm p={p} prices={p} month='2999-01' onSaved={async () => {}} />)
    await userEvent.type(screen.getByRole('textbox', { name: 'Số điện mới, phòng 101' }), '1355')
    await userEvent.type(screen.getByRole('textbox', { name: 'Số nước mới, phòng 101' }), '90')
    expect(screen.getByText(why)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Lập hóa đơn/ })).toBeDisabled()
    expect(screen.getByRole('button', { name: /phòng kế/ })).toBeDisabled()
  })
})

test('the room form shows the rounding line and the rounded total', async () => {
  const p = { ...pendingOf(HOUSE[1]), monthlyRent: 2_500_000, fees: [{ name: 'Phí', amount: 100_000 }] }
  render(
    <PendingForm p={p} prices={{ electricPrice: 3500, waterPrice: 20000 }} month='2026-12' onSaved={async () => {}} />
  )
  fireEvent.change(screen.getByRole('spinbutton'), { target: { value: '7' } })
  await userEvent.type(screen.getByRole('textbox', { name: 'Số điện mới, phòng 101' }), String(p.oldElectric + 40))
  await userEvent.type(screen.getByRole('textbox', { name: 'Số nước mới, phòng 101' }), String(p.oldWater + 8))
  expect(screen.getByText('Làm tròn').parentElement).toHaveTextContent('-97 đ')
  expect(document.querySelector('output.total')).toHaveTextContent('887.000 đ')
})

test('a room whose water has no meter has no water box, and the electric reading is enough', async () => {
  pending[1] = { ...pending[1], waterMode: 'person', waterPrice: 60_000, people: 2, previous: null }
  pending[2] = { ...pending[2], waterMode: 'none', waterPrice: 0 }
  prices = { electricPrice: 0, waterPrice: 0, waterMode: 'none' } as typeof prices
  const user = await show()
  expect(screen.queryByRole('textbox', { name: 'Số nước mới phòng 101' })).toBeNull()
  expect(screen.queryByRole('textbox', { name: 'Số nước mới phòng 103' })).toBeNull()
  expect(row('101').getByText('2 người')).toBeInTheDocument()
  expect(row('103').queryByText(/Nước/)).toBeNull()
  expect(screen.getByText(/chưa nhập giá điện, nên tiền điện sẽ bằng 0/)).toBeInTheDocument()
  await user.type(await electric('101'), '1250{Enter}')
  expect(await electric('102')).toHaveFocus()
  // 2.500.000 + 10 x 3.500 + 2 x 60.000
  expect(screen.getByTestId('sum')).toHaveTextContent(formatMoney(2_655_000))
  await user.click(btn('Lập 1 hóa đơn'))
  await waitFor(() => expect(sent('POST')).toHaveLength(1))
  expect((sent('POST')[0][2] as PostBody).rows[0]).toMatchObject({ roomId: 101, newWater: null, total: 2_655_000 })
  expect((sent('PUT')[0][2] as PutBody).rows[0]).toMatchObject({ newElectric: 1250, newWater: null })
})

// As the room form leaves it: 3 people typed where 2 live.
const threePeople = () => {
  pending[1] = { ...pending[1], waterMode: 'person', waterPrice: 60_000, people: 2, previous: null }
  drafts.set('2026-12/101', { e: '', w: '', fees: [], monthly: [], people: '3' })
}
const ownPeople = 'Đang sửa số người, lập ở form của phòng.'

test('Lưu số keeps a changed number of people, so the bulk Lập leaves that room out', async () => {
  threePeople()
  const user = await show()
  await user.type(await electric('101'), '1250')
  await user.click(btn('Lưu số'))
  expect(await screen.findByText('Đã lưu số 1 phòng, chưa lập hóa đơn nào.')).toBeInTheDocument()
  expect(drafts.get('2026-12/101')?.people).toBe('3')
  expect(row('101').getByText(ownPeople)).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /^Lập \d+ hóa đơn/ })).toBeNull()
})

test('taking the other device’s numbers keeps a changed number of people', async () => {
  threePeople()
  pending[1] = { ...pending[1], saved: { newElectric: 1300, newWater: null, fees: [], version: 7 } }
  drafts.set('2026-12/101', { e: '1250', w: '', fees: [], monthly: [], people: '3', base: 0 })
  const user = await show()
  await user.click(row('101').getByRole('button', { name: 'Dùng số của máy kia' }))
  expect(await electric('101')).toHaveValue('1300')
  expect(row('101').getByText(ownPeople)).toBeInTheDocument()
})

test('an emptied number of people reads as not known, never as null', async () => {
  threePeople()
  drafts.set('2026-12/101', { e: '', w: '', fees: [], monthly: [], people: '' })
  await show()
  expect(row('101').getByText('? người')).toBeInTheDocument()
})
