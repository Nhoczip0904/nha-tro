import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { formatMoney } from '@/lib/calc'
import { InvoiceList, useListView } from './InvoiceList'
import { PrintTools } from './slip'
import type { Invoice, MonthData, PendingBill } from './types'

const inv = (o: Partial<Invoice>): Invoice => ({
  id: 1,
  version: 1,
  branchId: 1,
  roomId: 1,
  roomName: 'P2',
  month: '2026-12',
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
  total: 3_000_000,
  paidAt: null,
  paid: 0,
  payments: [],
  oldDebt: [],
  isLatest: true,
  canDelete: true,
  closing: false,
  fromDate: null,
  toDate: null,
  days: 30,
  monthDays: 30,
  ...o
})
const todo = (roomId: number, roomName: string, tenantName: string): PendingBill => ({
  branchId: 1,
  electricPrice: 3500,
  waterPrice: 15000,
  roomId,
  roomName,
  tenantName,
  tenantId: roomId,
  monthlyRent: 2_000_000,
  oldElectric: 0,
  oldWater: 0,
  fees: [],
  days: 30,
  monthDays: 30
})

const data: MonthData = {
  settings: { electricPrice: 3500, waterPrice: 15000 },
  types: [],
  rooms: [],
  invoices: [
    inv({ id: 1, roomId: 2, roomName: 'P2', tenantName: 'An', total: 3_000_000 }),
    inv({
      id: 2,
      roomId: 10,
      roomName: 'P10',
      tenantName: 'Bình Đặng',
      total: 4_500_000,
      paidAt: '2026-12-05T03:00:00Z',
      paid: 4_500_000
    }),
    inv({
      id: 3,
      roomId: 11,
      roomName: 'P11',
      tenantName: 'Chi',
      total: 1_000_000,
      closing: true,
      toDate: '2026-12-15'
    }),
    inv({
      id: 4,
      roomId: 11,
      roomName: 'P11',
      tenantName: 'Dũng',
      total: 2_000_000,
      paid: 2_000_000,
      paidAt: '2026-12-20T03:00:00Z'
    })
  ],
  pending: [todo(3, 'P3', 'Em')]
} as MonthData

const onPick = vi.fn()
const setPhone = (phone: boolean) =>
  vi.stubGlobal(
    'matchMedia',
    (q: string) =>
      ({
        matches: phone && q.includes('767px'),
        media: q,
        addEventListener: () => {},
        removeEventListener: () => {}
      }) as unknown as MediaQueryList
  )
function Harness({ shown }: { shown: MonthData }) {
  return <InvoiceList data={shown} view={useListView()} onPick={onPick} />
}
const renderList = (shown = data) => render(<Harness shown={shown} />)
const rooms = () => screen.getAllByTestId('list-room').map((e) => e.textContent)

beforeEach(() => {
  onPick.mockClear()
  setPhone(false)
  localStorage.clear()
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('lọc', () => {
  it('has the five filters with counts and filters the rows', async () => {
    renderList()
    const user = userEvent.setup()
    for (const [name, n] of [
      ['Tất cả', 5],
      ['Chưa thu', 2],
      ['Đã thu', 2],
      ['Chưa lập', 1],
      ['Trả phòng', 1]
    ] as const) {
      expect(screen.getByRole('button', { name: new RegExp(`^${name}\\s*${n}$`) })).toBeInTheDocument()
    }
    await user.click(screen.getByRole('button', { name: /^Chưa thu/ }))
    expect(rooms()).toEqual(['P2', 'P11'])
    await user.click(screen.getByRole('button', { name: /^Đã thu/ }))
    expect(rooms()).toEqual(['P10', 'P11'])
    await user.click(screen.getByRole('button', { name: /^Chưa lập/ }))
    expect(rooms()).toEqual(['P3'])
    await user.click(screen.getByRole('button', { name: /^Trả phòng/ }))
    expect(rooms()).toEqual(['P11'])
  })
})

describe('phòng đã ghi số', () => {
  const read = (newWater: number | null) => ({ newElectric: 110, newWater, fees: [], version: 1 })
  const pending = [
    { ...todo(3, 'P3', 'Em'), saved: read(25) },
    { ...todo(4, 'P4', 'Giang'), saved: read(null) }
  ]
  it.each([false, true])('says "Đã ghi số" only with both readings saved (phone %s)', (phone) => {
    setPhone(phone)
    renderList({ ...data, invoices: [], pending })
    const row = (name: string) => screen.getByText(name).closest('li, tr') as HTMLElement
    expect(within(row('P3')).getByText('Đã ghi số')).toBeInTheDocument()
    expect(within(row('P4')).getByText('Chưa nhập số')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /^Chưa lập\s*2$/ })).toBeInTheDocument()
  })
})

describe('sắp xếp', () => {
  it('sorts rooms in natural order (P2 before P10), a second click reverses', async () => {
    renderList()
    const user = userEvent.setup()
    const head = screen.getByRole('columnheader', { name: /Phòng/ })
    expect(head).toHaveAttribute('aria-sort', 'ascending')
    expect(rooms()).toEqual(['P2', 'P3', 'P10', 'P11', 'P11'])
    await user.click(within(head).getByRole('button'))
    expect(head).toHaveAttribute('aria-sort', 'descending')
    expect(rooms()).toEqual(['P11', 'P11', 'P10', 'P3', 'P2'])
  })

  it('sorts by amount and by status', async () => {
    renderList()
    const user = userEvent.setup()
    await user.click(within(screen.getByRole('columnheader', { name: /Số tiền/ })).getByRole('button'))
    expect(screen.getByRole('columnheader', { name: /Số tiền/ })).toHaveAttribute('aria-sort', 'ascending')
    expect(screen.getByRole('columnheader', { name: /Phòng/ })).toHaveAttribute('aria-sort', 'none')
    expect(rooms()).toEqual(['P3', 'P11', 'P11', 'P2', 'P10'])
    await user.click(within(screen.getByRole('columnheader', { name: /Trạng thái/ })).getByRole('button'))
    // unpaid first, then still to bill, then paid
    expect(rooms().slice(0, 2).sort()).toEqual(['P11', 'P2'])
    expect(rooms()[2]).toBe('P3')
  })
})

describe('tìm', () => {
  it('searches by room or tenant name without accents', async () => {
    renderList()
    const user = userEvent.setup()
    await user.type(screen.getByRole('searchbox', { name: /Tìm/ }), 'binh dang')
    expect(rooms()).toEqual(['P10'])
    await user.clear(screen.getByRole('searchbox', { name: /Tìm/ }))
    await user.type(screen.getByRole('searchbox', { name: /Tìm/ }), 'p11')
    expect(rooms()).toEqual(['P11', 'P11'])
  })

  it('/ focuses the search box, but not while typing in it', async () => {
    renderList()
    await act(async () => fireEvent.keyDown(document.body, { key: '/' }))
    const box = screen.getByRole('searchbox', { name: /Tìm/ })
    expect(box).toHaveFocus()
    const user = userEvent.setup()
    await user.type(box, 'a/b')
    expect(box).toHaveValue('a/b')
  })

  it('says so when nothing matches', async () => {
    renderList()
    await userEvent.setup().type(screen.getByRole('searchbox', { name: /Tìm/ }), 'zzz')
    expect(screen.getByText(/Không có phòng nào khớp/)).toBeInTheDocument()
  })
})

describe('điện thoại', () => {
  it('shows cards instead of a table, same rows, a tap opens the room', async () => {
    setPhone(true)
    renderList()
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(rooms()).toEqual(['P2', 'P3', 'P10', 'P11', 'P11'])
    await userEvent.setup().click(screen.getByRole('button', { name: /^P10\b/ }))
    expect(onPick).toHaveBeenCalledWith(10)
  })

  it('desktop has the table and a row click opens the room', async () => {
    renderList()
    expect(screen.getByRole('table')).toBeInTheDocument()
    await userEvent.setup().click(screen.getByRole('button', { name: /^P2\b/ }))
    expect(onPick).toHaveBeenCalledWith(2)
  })
})

describe('in', () => {
  let print: ReturnType<typeof vi.fn>
  beforeEach(() => {
    print = vi.fn()
    vi.stubGlobal('print', print)
    document.body.insertAdjacentHTML('beforeend', '<div id="slip"></div>')
  })
  afterEach(() => document.getElementById('slip')?.remove())

  const renderPrint = (bank?: { bankBin: string; accountNo: string; accountName: string }) =>
    render(<PrintTools invoices={data.invoices} bank={bank} />)

  it('prints all invoices or only the unpaid ones (pending rooms have no slip)', async () => {
    renderPrint()
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: /In cả 4 phiếu/ }))
    expect(print).toHaveBeenCalledTimes(1)
    expect(document.querySelectorAll('#slip .slip')).toHaveLength(4)
    await user.click(screen.getByRole('button', { name: /In 2 phiếu chưa thu/ }))
    expect(document.querySelectorAll('#slip .slip')).toHaveLength(2)
  })

  it('"chưa thu" also prints a paid bill that still asks for an earlier month', async () => {
    const [first, ...rest] = data.invoices
    const paid = data.invoices.find((i) => i.paidAt)!
    const withOld = [first, ...rest].map((i) =>
      i === paid ? { ...i, oldDebt: [{ month: '2026-11', owed: 100_000 }] } : i
    )
    render(<PrintTools invoices={withOld} />)
    await userEvent.click(screen.getByRole('button', { name: /In 3 phiếu chưa thu/ }))
    expect(document.querySelectorAll('#slip .slip')).toHaveLength(3)
  })

  it('puts a QR only on the slips still owed, none without an account', async () => {
    const user = userEvent.setup()
    renderPrint({ bankBin: '970436', accountNo: '0123456789', accountName: 'NGUYEN VAN A' })
    await user.click(screen.getByRole('button', { name: /In cả 4 phiếu/ }))
    expect(document.querySelectorAll('#slip .slip')).toHaveLength(4)
    expect(document.querySelectorAll('#slip .slip-qr')).toHaveLength(2)
    cleanup()
    renderPrint()
    await userEvent.setup().click(screen.getByRole('button', { name: /In cả 4 phiếu/ }))
    expect(document.querySelectorAll('#slip .slip-qr')).toHaveLength(0)
  })

  it('shows the amount of each invoice', () => {
    renderList()
    expect(screen.getByText(formatMoney(4_500_000))).toBeInTheDocument()
  })
})
