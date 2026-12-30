import { QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Dialogs } from '@/components/Dialogs'
import { Toast } from '@/components/Toast'
import { useSession } from '@/app/session'
import { api, ApiError } from '@/lib/api'
import { useBranch } from '@/lib/branch-store'
import { queryClient } from '@/lib/query-client'
import { openRoomMoveOut } from './RoomMoveOut'
import { today } from '@/lib/calc'

vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: vi.fn() }))

const mockApi = vi.mocked(api)
const room = {
  id: 5,
  version: 1,
  name: 'P201',
  isActive: true,
  tenants: [
    { id: 1, name: 'Nguyễn Văn An', isMain: true },
    { id: 2, name: 'Trần Thị Bình' },
    { id: 3, name: 'Lê Văn Cường' }
  ]
}
const pending = {
  pending: [
    {
      roomId: 5,
      roomName: 'P201',
      tenantName: 'Nguyễn Văn An',
      monthlyRent: 3100000,
      oldElectric: 100,
      oldWater: 10,
      branchId: 1,
      electricPrice: 3500,
      waterPrice: 15000,
      fees: [],
      days: 31,
      monthDays: 31
    }
  ]
}
const calls: { method: string; path: string; body?: unknown }[] = []
let postError: Error | null = null
let roomNow: { id: number }[] = room.tenants
let deposits: object[] = []
let incidents: object[] = []
let heldIncidents: object[] = []
let debts: object[] = []
const owes = (roomId: number, tenantName: string, total: number, ...months: string[]) => ({
  roomId,
  tenantName,
  tenantId: null,
  total,
  months: months.map((month) => ({ month, owed: total / months.length }))
})
const post = () => calls.filter((c) => c.method === 'POST').at(-1)

let debtsGate = Promise.resolve()
const asLoaded = { ...pending.pending[0] } // a test may change the shared row
beforeEach(() => {
  pending.pending[0] = { ...asLoaded }
  useSession.setState({ session: { kind: 'login' } })
  useSession.setState({
    session: { kind: 'in', user: { id: 1, isAdmin: false, pending: 0, email: null, canMail: false } }
  })
  queryClient.clear()
  useBranch.setState({ branchId: null }) // all branches: the list paths carry no filter
  calls.length = 0
  postError = null
  roomNow = room.tenants
  deposits = []
  incidents = []
  heldIncidents = []
  debts = [owes(5, 'Nguyễn Văn An', 1_000_000, '2026-11')]
  debtsGate = Promise.resolve()
  mockApi.mockImplementation((async (method: string, path: string, body?: unknown) => {
    calls.push({ method, path, body })
    if (method === 'GET' && path === '/rooms/5/deposits') return deposits
    if (method === 'GET' && path === '/rooms/5/deposit/debts') {
      return [
        { invoiceId: 3, month: '2026-11', tenantName: 'Nguyễn Văn An', tenantId: 1, owed: 1_000_000, own: true },
        { invoiceId: 4, month: '2026-10', tenantName: 'Người trước', tenantId: null, owed: 700_000, own: false }
      ]
    }
    if (method === 'GET' && path === '/debts') return debtsGate.then(() => debts)
    if (method === 'GET' && path === '/settings') return { electricPrice: 3500, waterPrice: 15000 }
    if (method === 'GET' && path.startsWith('/invoices')) {
      return {
        pending: [
          {
            ...pending.pending[0],
            ...(incidents.length > 0 && { incidents }),
            ...(heldIncidents.length > 0 && { heldIncidents })
          }
        ]
      }
    }
    if (method === 'GET' && path === '/rooms') return [{ id: 5, tenants: roomNow }]
    if (method === 'POST' && path === '/rooms/5/move-out') {
      if (postError) throw postError
      const b = body as { bill: unknown; deposit?: { damage: number } }
      const settled = { ...(deposits[0] as object), settledOn: '2026-12-22', debtPart: 2_000_000, refunded: 900_000 }
      return { tenants: [], closingInvoiceId: b.bill ? 77 : null, deposit: b.deposit ? settled : null }
    }
    throw new Error(`unexpected ${method} ${path}`)
  }) as never)
})

const held = {
  id: 1,
  tenantId: 1,
  tenantName: 'Nguyễn Văn An',
  amount: 3_000_000,
  receivedOn: '2026-01-01',
  settledOn: null,
  debtPart: 0,
  damagePart: 100_000,
  damageNote: null,
  refunded: 0
}

const setup = async (r = room, focus?: string[]) => {
  const done = vi.fn()
  render(
    <QueryClientProvider client={queryClient}>
      <button>opener</button>
      <button id='fallback'>fallback</button>
      <Dialogs />
      <Toast />
    </QueryClientProvider>
  )
  const opener = screen.getByRole('button', { name: 'opener' })
  opener.focus()
  act(() => openRoomMoveOut(r, done, focus))
  const dlg = within(await waitFor(() => document.querySelector<HTMLElement>('#modal')!))
  return { dlg, done, opener }
}

describe('room move-out form', () => {
  it('says how much the room still owes, who and for which months, without blocking', async () => {
    debts = [owes(5, 'Nguyễn Văn An', 942_500, '2026-12'), owes(6, 'Phòng khác', 1, '2026-12')]
    const { dlg } = await setup()
    const box = await dlg.findByRole('group', { name: 'Phòng còn nợ' })
    expect(box).toHaveTextContent('Còn nợ 942.500 đ')
    expect(box).toHaveTextContent('Nguyễn Văn An: tháng 12/2026, 942.500 đ')
    expect(box).toHaveTextContent('Nợ được giữ lại sau khi trả phòng.')
    expect(box).not.toHaveTextContent('Phòng khác')
    expect(dlg.getByRole('button', { name: 'Trả cả phòng' })).toBeEnabled()
  })

  it('says it is still checking until the debts arrive', async () => {
    let arrive = () => {}
    debtsGate = new Promise<void>((resolve) => (arrive = resolve))
    const { dlg } = await setup()
    expect(await dlg.findByText('Đang kiểm tra nợ của phòng…')).toBeInTheDocument()
    await act(async () => arrive())
    await dlg.findByRole('group', { name: 'Phòng còn nợ' })
    expect(dlg.queryByText('Đang kiểm tra nợ của phòng…')).not.toBeInTheDocument()
  })

  it('says nothing when the room owes nothing', async () => {
    debts = [owes(6, 'Phòng khác', 1, '2026-12')]
    const { dlg } = await setup()
    await waitFor(() => expect(calls.some((c) => c.path === '/debts')).toBe(true))
    await dlg.findByText(/^Số cũ 100/)
    expect(dlg.queryByRole('group', { name: 'Phòng còn nợ' })).not.toBeInTheDocument()
  })

  it.each(['2999-01-01', '1999-01-01', ''])('shows no provisional amounts for the date "%s"', async (value) => {
    deposits = [held]
    const { dlg } = await setup()
    await dlg.findByText(/^Số cũ 100/)
    await userEvent.type(dlg.getByLabelText('Số điện mới lúc trả phòng'), '110')
    await userEvent.type(dlg.getByLabelText('Số nước mới lúc trả phòng'), '12')
    await dlg.findByText('Tạm tính')
    fireEvent.change(document.querySelector('#modal input[type=date]')!, { target: { value } })
    expect(dlg.queryByText('Tạm tính')).not.toBeInTheDocument()
    expect(dlg.queryByText(/Tiền phòng /)).not.toBeInTheDocument()
    expect(dlg.queryByText('Cọc trả cho khoản nợ nào')).not.toBeInTheDocument()
  })

  it('lists who leaves and has the bill part on', async () => {
    const { dlg } = await setup()
    for (const n of ['Nguyễn Văn An', 'Trần Thị Bình', 'Lê Văn Cường']) expect(dlg.getByText(n)).toBeInTheDocument()
    await dlg.findByText(/^Số cũ 100/)
    expect(dlg.getByRole('switch', { name: 'Lập hóa đơn trả phòng cùng lúc' })).toBeChecked()
  })

  it('POSTs the date and the bill, then closes, reloads and toasts', async () => {
    const { dlg, done } = await setup()
    await dlg.findByText(/^Số cũ 100/)
    fireEvent.change(document.querySelector('#modal input[type=date]')!, { target: { value: '2026-03-15' } })
    await dlg.findByText(/Tiền phòng 15\/31 ngày: 1\.500\.000/, undefined, { timeout: 3000 })
    await userEvent.type(dlg.getByLabelText('Số điện mới lúc trả phòng'), '110')
    await userEvent.type(dlg.getByLabelText('Số nước mới lúc trả phòng'), '12')
    await userEvent.click(dlg.getByRole('button', { name: 'Trả cả phòng' }))
    await waitFor(() => expect(post()).toBeTruthy())
    expect(post()!.body).toEqual({
      version: 1,
      movedOn: '2026-03-15',
      bill: { newElectric: 110, newWater: 12, fees: [] }
    })
    await waitFor(() => expect(document.querySelector('#modal')).not.toBeInTheDocument())
    expect(done).toHaveBeenCalled()
    expect(await screen.findByText(/Đã trả phòng P201 và lập hóa đơn trả phòng/)).toBeInTheDocument()
  })

  it('water per person: a stepper instead of the reading, shared over the days and sent', async () => {
    Object.assign(pending.pending[0], { waterMode: 'person', waterPrice: 62_000, people: 3 })
    const { dlg } = await setup()
    await dlg.findByText(/^Số cũ 100/)
    fireEvent.change(document.querySelector('#modal input[type=date]')!, { target: { value: '2026-03-15' } })
    await dlg.findByText(/Tiền phòng 15\/31 ngày/, undefined, { timeout: 3000 })
    expect(dlg.queryByLabelText('Số nước mới lúc trả phòng')).toBeNull()
    expect(dlg.getByLabelText('Nước, số người lúc trả phòng')).toHaveValue(3)
    await userEvent.click(dlg.getByRole('button', { name: 'Bớt một người' }))
    // 2 x 62.000 x 15/31
    expect(dlg.getByText(/Tiền phòng 15\/31 ngày/)).toHaveTextContent('Nước: 60.000 đ')
    await userEvent.type(dlg.getByLabelText('Số điện mới lúc trả phòng'), '110')
    // 1.500.000 + 35.000 + 60.000
    expect(document.querySelector('#modal output.total')).toHaveTextContent('1.595.000 đ')
    await userEvent.click(dlg.getByRole('button', { name: 'Trả cả phòng' }))
    await waitFor(() => expect(post()).toBeTruthy())
    expect(post()!.body).toMatchObject({
      bill: { newElectric: 110, newWater: null, waterMode: 'person', waterPeople: 2, fees: [] }
    })
  })

  it('water not billed: only the electric reading, nothing about water', async () => {
    Object.assign(pending.pending[0], { waterMode: 'none', waterPrice: 0 })
    const { dlg } = await setup()
    await dlg.findByText(/^Số cũ 100/)
    expect(document.querySelector('#modal .closing')!.textContent).not.toMatch(/[Nn]ước/)
    await userEvent.click(dlg.getByRole('button', { name: 'Trả cả phòng' }))
    expect(await dlg.findByText('Nhập số điện mới, hoặc tắt phần hóa đơn trả phòng.')).toBeInTheDocument()
    await userEvent.type(dlg.getByLabelText('Số điện mới lúc trả phòng'), '110')
    await userEvent.click(dlg.getByRole('button', { name: 'Trả cả phòng' }))
    await waitFor(() => expect(post()).toBeTruthy())
    expect((post()!.body as { bill: object }).bill).toEqual({
      newElectric: 110,
      newWater: null,
      waterMode: 'none',
      fees: []
    })
  })

  it('bill switched off posts bill: null', async () => {
    const { dlg } = await setup()
    await dlg.findByText(/^Số cũ 100/)
    await userEvent.click(dlg.getByRole('switch', { name: 'Lập hóa đơn trả phòng cùng lúc' }))
    await userEvent.click(dlg.getByRole('button', { name: 'Trả cả phòng' }))
    await waitFor(() => expect(post()).toBeTruthy())
    expect(post()!.body).toEqual({ version: 1, movedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/), bill: null })
  })

  it('an inactive room has no bill part', async () => {
    const { dlg } = await setup({ ...room, isActive: false })
    expect(dlg.queryByRole('group', { name: 'Hóa đơn trả phòng' })).not.toBeInTheDocument()
    await userEvent.click(dlg.getByRole('button', { name: 'Trả cả phòng' }))
    await waitFor(() => expect(post()).toBeTruthy())
    expect(post()!.body).toMatchObject({ bill: null })
  })

  it('a server error keeps the form open with the message; Giữ lại returns focus to the opener', async () => {
    postError = new Error('Phòng này không có ai đang ở.')
    const { dlg, done, opener } = await setup()
    await dlg.findByText(/^Số cũ 100/)
    await userEvent.click(dlg.getByRole('switch', { name: 'Lập hóa đơn trả phòng cùng lúc' }))
    await userEvent.click(dlg.getByRole('button', { name: 'Trả cả phòng' }))
    expect(await dlg.findByText('Phòng này không có ai đang ở.')).toBeInTheDocument()
    expect(done).not.toHaveBeenCalled()
    await userEvent.click(dlg.getByRole('button', { name: 'Giữ lại' }))
    await waitFor(() => expect(document.querySelector('#modal')).not.toBeInTheDocument())
    expect(opener).toHaveFocus()
  })

  it('an empty date is refused with a message and nothing is posted', async () => {
    const { dlg } = await setup()
    await dlg.findByText(/^Số cũ 100/)
    expect(dlg.queryByText('Để trống nếu không nhớ.')).not.toBeInTheDocument()
    fireEvent.change(document.querySelector('#modal input[type=date]')!, { target: { value: '' } })
    await userEvent.click(dlg.getByRole('button', { name: 'Trả cả phòng' }))
    expect(await dlg.findByText('Chọn ngày trả phòng.')).toBeInTheDocument()
    expect(post()).toBeUndefined()
  })

  it('when the opener is gone after success, focus goes to the first fallback that exists', async () => {
    const { dlg, done, opener } = await setup(room, ['#nope', '#fallback'])
    done.mockImplementation(() => {
      ;(opener as HTMLButtonElement).disabled = true // a disabled button cannot take focus back, like one that left the page
      opener.blur()
    })
    await dlg.findByText(/^Số cũ 100/)
    await userEvent.click(dlg.getByRole('switch', { name: 'Lập hóa đơn trả phòng cùng lúc' }))
    await userEvent.click(dlg.getByRole('button', { name: 'Trả cả phòng' }))
    await waitFor(() => expect(document.querySelector('#modal')).not.toBeInTheDocument())
    await waitFor(() => expect(document.activeElement).toBe(document.getElementById('fallback')))
  })

  it('refuses and posts nothing when the people in the room changed since the form opened', async () => {
    const { dlg } = await setup()
    await dlg.findByText(/^Số cũ 100/)
    await userEvent.click(dlg.getByRole('switch', { name: 'Lập hóa đơn trả phòng cùng lúc' }))
    roomNow = room.tenants.slice(0, 2)
    await userEvent.click(dlg.getByRole('button', { name: 'Trả cả phòng' }))
    expect(await dlg.findByText('Người trong phòng đã thay đổi. Hãy tải lại trang.')).toBeInTheDocument()
    expect(post()).toBeUndefined()
  })

  it('with a deposit: the closing bill is a ticked row, the ticks are sent, the server result stays up', async () => {
    deposits = [held]
    const { dlg } = await setup()
    await userEvent.type(await dlg.findByRole('textbox', { name: 'Số điện mới lúc trả phòng' }), '100')
    await userEvent.type(dlg.getByRole('textbox', { name: 'Số nước mới lúc trả phòng' }), '10')
    const closing = await dlg.findByRole('checkbox', { name: /^Hóa đơn chốt/ })
    expect(closing).toBeChecked()
    expect(dlg.getByRole('checkbox', { name: /Người trước/ })).not.toBeChecked()
    const damage = dlg.getByRole('textbox', { name: 'Trừ hư hỏng (đ)' })
    await userEvent.clear(damage)
    await userEvent.type(damage, '100000')
    await userEvent.click(dlg.getByRole('button', { name: 'Trả cả phòng' }))
    await waitFor(() => expect(post()).toBeDefined())
    expect(post()!.body).toMatchObject({
      deposit: {
        damage: 100_000,
        damageNote: null,
        depositId: 1,
        amount: 3_000_000,
        invoiceIds: [3],
        refunded: expect.any(Number),
        includeClosing: true
      }
    })
    const result = await screen.findByRole('region', { name: 'Kết quả tất toán cọc' })
    expect(within(result).getByText('Trả lại khách').nextSibling).toHaveTextContent('900.000 đ')
    await userEvent.click(screen.getByRole('button', { name: 'Xong' }))
    await waitFor(() => expect(document.querySelector('#modal')).not.toBeInTheDocument())
  })

  it('with a deposit left for later: nothing about it is sent', async () => {
    deposits = [held]
    const { dlg } = await setup()
    await userEvent.click(await dlg.findByRole('radio', { name: 'Chưa tất toán, để sau' }))
    await userEvent.click(dlg.getByRole('switch', { name: 'Lập hóa đơn trả phòng cùng lúc' }))
    await userEvent.click(dlg.getByRole('button', { name: 'Trả cả phòng' }))
    await waitFor(() => expect(post()).toBeDefined())
    expect(post()!.body).not.toHaveProperty('deposit')
  })

  it('the closing bill counts repairs reported up to the move-out day, not later ones', async () => {
    const day = today()
    incidents = [
      { id: 7, title: 'Thay khóa', cost: 150_000, reportedOn: day },
      { id: 8, title: 'Sơn tường', cost: 900_000, reportedOn: '2999-01-01' }
    ]
    const { dlg } = await setup()
    await userEvent.type(await dlg.findByRole('textbox', { name: 'Số điện mới lúc trả phòng' }), '100')
    await userEvent.type(dlg.getByRole('textbox', { name: 'Số nước mới lúc trả phòng' }), '10')
    expect(dlg.getByText(/Sửa chữa tính thêm: Thay khóa 150\.000 đ\./)).toBeInTheDocument()
    expect(dlg.queryByText(/Sơn tường/)).toBeNull()
    await userEvent.click(dlg.getByRole('button', { name: 'Trả cả phòng' }))
    await waitFor(() => expect(post()).toBeDefined())
    expect(post()!.body).toMatchObject({ bill: { incidentIds: [7] } })
  })

  it('a withheld repair is unticked with its reason; ticked it counts and is named in the bill', async () => {
    incidents = [{ id: 7, title: 'Thay khóa', cost: 150_000, reportedOn: today() }]
    heldIncidents = [
      { id: 8, title: 'Sơn tường', cost: 900_000, reportedOn: today(), reason: 'Ghi nhận đúng ngày đổi người thuê.' }
    ]
    const { dlg } = await setup()
    await userEvent.type(await dlg.findByRole('textbox', { name: 'Số điện mới lúc trả phòng' }), '100')
    await userEvent.type(dlg.getByRole('textbox', { name: 'Số nước mới lúc trả phòng' }), '10')
    const held = dlg.getByRole('checkbox', { name: /Sơn tường/ })
    expect(held).not.toBeChecked()
    expect(dlg.getByText('Ghi nhận đúng ngày đổi người thuê.')).toBeInTheDocument()
    const total = () => Number(document.querySelector('#modal output.total')!.textContent!.replace(/\D/g, ''))
    const before = total()
    await userEvent.click(held)
    expect(total()).toBe(before + 900_000)
    await userEvent.click(dlg.getByRole('button', { name: 'Trả cả phòng' }))
    await waitFor(() => expect(post()).toBeDefined())
    expect(post()!.body).toMatchObject({ bill: { incidentIds: [7, 8] } })
  })

  it('a refused settlement on move-out: the text stays and so does what was typed', async () => {
    deposits = [held]
    postError = new ApiError('Danh sách nợ vừa thay đổi. Hãy xem lại.', 409)
    const { dlg } = await setup()
    await userEvent.click(await dlg.findByRole('switch', { name: 'Lập hóa đơn trả phòng cùng lúc' }))
    await dlg.findByRole('checkbox', { name: /Nguyễn Văn An/ })
    const damage = dlg.getByRole('textbox', { name: 'Trừ hư hỏng (đ)' })
    await userEvent.clear(damage)
    await userEvent.type(damage, '100000')
    await userEvent.click(dlg.getByRole('button', { name: 'Trả cả phòng' }))
    expect(await dlg.findByText('Danh sách nợ vừa thay đổi. Hãy xem lại.')).toBeInTheDocument()
    expect(damage).toHaveValue('100.000')
    await waitFor(() => expect(calls.filter((c) => c.path === '/rooms/5/deposit/debts')).toHaveLength(2))
    // the old readings and repairs may be what changed
    await waitFor(() => expect(calls.filter((c) => c.path.startsWith('/invoices'))).toHaveLength(2))
    await userEvent.click(dlg.getByRole('radio', { name: 'Chưa tất toán, để sau' }))
    await userEvent.click(dlg.getByRole('radio', { name: 'Tất toán ngay' }))
    expect(dlg.getByRole('textbox', { name: 'Trừ hư hỏng (đ)' })).toHaveValue('100.000')
  })

  it.each([
    ['another person, even of the same name', { tenantId: 99 }],
    ['no person recorded and a name nobody leaving has', { tenantId: null, tenantName: 'Người Cũ' }]
  ])("a former tenant's deposit is left for later: %s", async (_case, over) => {
    deposits = [{ ...held, ...over }]
    const { dlg } = await setup()
    expect(await dlg.findByRole('radio', { name: 'Chưa tất toán, để sau' })).toBeChecked()
    const name = 'tenantName' in over ? over.tenantName : held.tenantName
    expect(
      dlg.getByText(`Đây là tiền cọc của người thuê cũ ${name}, không phải của người đang trả phòng.`)
    ).toBeInTheDocument()
    await userEvent.click(dlg.getByRole('switch', { name: 'Lập hóa đơn trả phòng cùng lúc' }))
    await userEvent.click(dlg.getByRole('button', { name: 'Trả cả phòng' }))
    await waitFor(() => expect(post()).toBeDefined())
    expect(post()!.body).not.toHaveProperty('deposit')
  })

  it.each([
    ['the same person', { tenantId: 2 }],
    ['no person recorded, the name of someone leaving', { tenantId: null, tenantName: 'Lê Văn Cường' }]
  ])('a deposit of someone leaving is settled by default: %s', async (_case, over) => {
    deposits = [{ ...held, ...over }]
    const { dlg } = await setup()
    expect(await dlg.findByRole('radio', { name: 'Tất toán ngay' })).toBeChecked()
    expect(dlg.queryByText(/người thuê cũ/)).not.toBeInTheDocument()
  })

  it('a holder of the same name as the main tenant but another person: the closing bill is not ticked', async () => {
    deposits = [{ ...held, tenantId: 99 }]
    await setup()
    await userEvent.click(await screen.findByRole('radio', { name: 'Tất toán ngay' }))
    const closing = await screen.findByRole('checkbox', { name: /^Hóa đơn chốt · Nguyễn Văn An/ })
    expect(closing).not.toBeChecked()
  })
})
