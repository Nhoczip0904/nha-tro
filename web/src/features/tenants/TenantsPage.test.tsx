import { QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Dialogs } from '@/components/Dialogs'
import { Toast } from '@/components/Toast'
import { useSession } from '@/app/session'
import { api } from '@/lib/api'
import { BRANCHES_KEY, useBranch } from '@/lib/branch-store'
import { queryClient } from '@/lib/query-client'
import { TenantsPage } from './TenantsPage'
import type { RoomWithTenants } from './types'

vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: vi.fn() }))
vi.mock('@/app/Page', () => ({
  Page: ({ title, right, children }: { title: string; right?: React.ReactNode; children?: React.ReactNode }) => (
    <div>
      <h1>{title}</h1>
      {right}
      {children}
    </div>
  )
}))

const mockApi = vi.mocked(api)
const tenant = (over: object) => ({
  id: 1,
  name: 'Nguyễn Văn An',
  phone: '0901234567',
  idNumber: '012345678901',
  roomId: 5,
  roomName: 'P201',
  isMain: true,
  ...over
})
let rooms: RoomWithTenants[] = [
  {
    id: 5,
    version: 1,
    name: 'P201',
    floor: 2,
    isActive: true,
    tenantName: 'Nguyễn Văn An',
    tenants: [{ id: 1, name: 'Nguyễn Văn An', phone: null, isMain: true }]
  },
  { id: 6, version: 1, name: 'P202', floor: 2, isActive: true, tenantName: null, tenants: [] }
]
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
let tenants: ReturnType<typeof tenant>[] = [tenant({})]
const baseRooms = rooms
const twoBranches = [
  { id: 1, name: 'Nhà chính', address: null, position: 0, rooms: 2 },
  { id: 2, name: 'Cơ sở Hai', address: null, position: 1, rooms: 1 }
]
let putError: Error | null = null
let stays: object[] = []
let branchList: object[] = twoBranches
const calls: { method: string; path: string; body?: unknown }[] = []

beforeEach(() => {
  useSession.setState({
    session: { kind: 'in', user: { id: 1, isAdmin: false, pending: 0, email: null, canMail: false } }
  })
  useSession.setState({ session: { kind: 'login' } }) // drops any dialog left by the last test
  useSession.setState({
    session: { kind: 'in', user: { id: 1, isAdmin: false, pending: 0, email: null, canMail: false } }
  })
  queryClient.clear()
  useBranch.setState({ branchId: null, last: 1 }) // "Tất cả" in the store: this page still shows one branch, the last chosen
  queryClient.setQueryData(BRANCHES_KEY, twoBranches)
  calls.length = 0
  putError = null
  stays = []
  branchList = twoBranches
  rooms = baseRooms
  tenants = [tenant({})]
  mockApi.mockImplementation((async (method: string, path: string, body?: unknown) => {
    calls.push({ method, path, body })
    if (method === 'GET' && path === '/branches') return branchList
    if (method === 'GET' && path === '/tenants/1/stays') return stays
    if (method === 'GET' && (path === '/tenants?branchId=1' || path === '/tenants')) return tenants // bare: the move-out finds the person by id
    if (method === 'GET' && path === '/rooms?branchId=1') return rooms
    if (method === 'GET' && path === '/rooms?branchId=2') return [{ ...rooms[0]!, id: 9, tenants: [] }]
    if (method === 'GET' && path === '/rooms') return rooms // the move-out finds its room by id
    if (method === 'GET' && /^\/rooms\/\d+\/deposits$/.test(path)) return []
    if (method === 'GET' && path === '/settings') return { electricPrice: 3500, waterPrice: 15000 }
    if (method === 'GET' && path.startsWith('/invoices')) return pending
    if (method === 'POST' && path === '/tenants') return tenant({ id: 2 })
    if (method === 'POST' && path === '/rooms/5/move-out') {
      tenants = tenants.map((t) => ({ ...t, roomId: null as never, roomName: null as never })) // the room is empty now
      rooms = rooms.map((r) => ({ ...r, tenants: r.id === 5 ? [] : r.tenants }))
      return { tenants: [], closingInvoiceId: null }
    }
    if (method === 'PUT') {
      if (putError) throw putError
      return { ...tenant({ roomId: null }), closingInvoiceId: 77 }
    }
    throw new Error(`unexpected ${method} ${path}`)
  }) as never)
})

const setup = async () => {
  render(
    <QueryClientProvider client={queryClient}>
      <TenantsPage />
      <Dialogs />
      <Toast />
    </QueryClientProvider>
  )
  await screen.findByRole('heading', { level: 3, name: 'Nguyễn Văn An' })
}
const put = () => calls.filter((c) => c.method === 'PUT').at(-1)

describe('tenants page', () => {
  it('has no summary band of who lives where', async () => {
    await setup()
    expect(screen.queryByText(/người đang ở/)).toBeNull()
    expect(document.querySelector('.band-end')).toBeNull()
  })

  it('"Tất cả" in the store: one branch (the last chosen) is asked, nothing unfiltered', async () => {
    await setup()
    expect(calls.some((c) => c.path === '/tenants?branchId=1')).toBe(true)
    expect(calls.some((c) => c.path === '/tenants')).toBe(false)
    expect(useBranch.getState().branchId).toBeNull()
  })

  it("Sửa: the room picker lists only this branch's rooms, though another branch also has a P201", async () => {
    await setup()
    await userEvent.click(screen.getByText('Nguyễn Văn An', { selector: 'h3' }))
    await userEvent.click(screen.getByRole('button', { name: /^Sửa/ }))
    const dlg = within(document.querySelector<HTMLElement>('#modal')!)
    const picker = await dlg.findByLabelText('Phòng')
    const names = within(picker)
      .getAllByRole('option')
      .map((o) => o.textContent)
    expect(names.filter((n) => n?.includes('P201'))).toHaveLength(1)
    expect(calls.filter((c) => c.path === '/rooms?branchId=1')).toHaveLength(2) // the page and the edit
    expect(calls.some((c) => c.path === '/rooms')).toBe(false)
  })

  it('adds a tenant with the CCCD left empty', async () => {
    await setup()
    await userEvent.click(screen.getByRole('button', { name: 'Thêm người thuê' }))
    const dlg = within(document.querySelector<HTMLElement>('#modal')!)
    await userEvent.type(dlg.getByLabelText('Họ tên'), '  Trần Thị Bình ')
    await userEvent.selectOptions(dlg.getByLabelText('Phòng'), '6')
    await userEvent.click(dlg.getByRole('button', { name: 'Lưu người thuê' }))
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')).toBeTruthy())
    const body = calls.find((c) => c.method === 'POST')!.body as Record<string, unknown>
    expect(body).toMatchObject({ name: 'Trần Thị Bình', phone: '', idNumber: null, roomId: 6, isMain: null })
    expect(typeof body.movedOn).toBe('string')
  })

  const openAdd = async () => {
    await setup()
    await userEvent.click(screen.getByRole('button', { name: 'Thêm người thuê' }))
    const dlg = within(document.querySelector<HTMLElement>('#modal')!)
    await userEvent.type(dlg.getByLabelText('Họ tên'), 'Bình')
    return dlg
  }
  const openEdit = async () => {
    await setup()
    await userEvent.click(screen.getByText('Nguyễn Văn An', { selector: 'h3' }))
    await userEvent.click(screen.getByRole('button', { name: /^Sửa/ }))
    await waitFor(() => expect(document.querySelector('#modal')).toBeInTheDocument())
    return within(document.querySelector<HTMLElement>('#modal')!)
  }
  const save = (dlg: ReturnType<typeof within>) => userEvent.click(dlg.getByRole('button', { name: 'Lưu người thuê' }))
  const WRONG = 'Số điện thoại không đúng. Ví dụ: 0912345678.'

  it.each(['abc123', '12345'])('phone %s is refused with the message, nothing is sent', async (typed) => {
    const dlg = await openAdd()
    const phone = dlg.getByLabelText<HTMLInputElement>('Số điện thoại')
    await userEvent.type(phone, typed)
    expect(phone.validationMessage).toBe(WRONG)
    await save(dlg)
    expect(calls.some((c) => c.method === 'POST')).toBe(false)
  })

  it('a phone is sent normalised', async () => {
    const dlg = await openAdd()
    await userEvent.type(dlg.getByLabelText('Số điện thoại'), '+84 912.345-678')
    await save(dlg)
    await waitFor(() => expect(calls.find((c) => c.method === 'POST')).toBeTruthy())
    expect(calls.find((c) => c.method === 'POST')!.body).toMatchObject({ phone: '0912345678' })
  })

  it('an unchanged old phone does not block saving; a changed one is checked', async () => {
    tenants = [tenant({ phone: '0901 (mẹ)' })]
    const dlg = await openEdit()
    const phone = dlg.getByLabelText<HTMLInputElement>('Số điện thoại')
    expect(phone.validationMessage).toBe('')
    await userEvent.type(phone, 'x')
    expect(phone.validationMessage).toBe(WRONG)
    await userEvent.type(phone, '{Backspace}')
    await save(dlg)
    await waitFor(() => expect(put()).toBeTruthy())
    expect(put()!.body).toMatchObject({ phone: '0901 (mẹ)' })
  })

  it('a number someone in any branch has is warned about by name, and can still be saved', async () => {
    const base = mockApi.getMockImplementation()!
    const elsewhere = tenant({ id: 7, name: 'Lê Thị Cúc', phone: '0912 345 678', roomId: 9, branchId: 2 })
    mockApi.mockImplementation((async (method: string, path: string, body?: unknown) => {
      if (method === 'GET' && path === '/tenants') return [...tenants, elsewhere]
      return base(method as never, path, body)
    }) as never)
    const dlg = await openAdd()
    await userEvent.type(dlg.getByLabelText('Số điện thoại'), '+84912345678')
    expect(await dlg.findByText('Số này đang được Lê Thị Cúc dùng. Vẫn lưu được.')).toBeInTheDocument()
    await save(dlg)
    await waitFor(() => expect(calls.some((c) => c.method === 'POST')).toBe(true))
    expect(mockApi.mock.calls.some(([, path]) => String(path).includes('912'))).toBe(false)
  })

  it('editing a person does not warn about their own number', async () => {
    const dlg = await openEdit()
    await waitFor(() => expect(mockApi.mock.calls.some(([, path]) => path === '/tenants')).toBe(true))
    await new Promise((resolve) => setTimeout(resolve))
    expect(dlg.queryByText(/Số này đang được/)).toBeNull()
  })

  it('deleting a person asks nothing more about them', async () => {
    const base = mockApi.getMockImplementation()!
    mockApi.mockImplementation((async (method: string, path: string, body?: unknown) => {
      if (method === 'DELETE') {
        calls.push({ method, path })
        tenants = []
        return
      }
      return base(method as never, path, body)
    }) as never)
    await setup()
    await userEvent.click(screen.getByText('Nguyễn Văn An', { selector: 'h3' }))
    await screen.findByText('Chưa có lịch sử thuê.')
    await userEvent.click(screen.getByRole('button', { name: /^Xóa/ }))
    await userEvent.click(screen.getByRole('button', { name: 'Xóa người thuê' }))
    expect(await screen.findByText('Chưa có người thuê nào.')).toBeInTheDocument()
    const after = calls.slice(calls.findIndex((c) => c.method === 'DELETE') + 1)
    expect(after.filter((c) => c.path === '/tenants/1/stays')).toEqual([])
  })

  it('each group counts the cards shown', async () => {
    tenants = [
      tenant({}),
      tenant({ id: 2, name: 'Trần Thị Bình', roomId: 6, roomName: 'P202' }),
      tenant({ id: 3, name: 'Lê Văn Cường', roomId: null, roomName: null })
    ]
    await setup()
    const counts = () => [...document.querySelectorAll('section:not([hidden]) > div > p')].map((p) => p.textContent)
    expect(counts()).toEqual(['2 người', '1 người'])
    const search = screen.getByRole('searchbox', { name: 'Tìm người thuê' })
    await userEvent.type(search, 'bình')
    expect(counts()).toEqual(['1 người'])
    await userEvent.clear(search)
    expect(counts()).toEqual(['2 người', '1 người'])
  })

  it('"/" focuses the search box, but not while typing in a field', async () => {
    await setup()
    const search = screen.getByRole('searchbox', { name: 'Tìm người thuê' })
    await userEvent.keyboard('/')
    expect(search).toHaveFocus()
    await userEvent.type(search, 'a/b')
    expect(search).toHaveValue('a/b')
  })

  it('search finds by CCCD: the match stays, the others hide, and no-match is announced', async () => {
    tenants = [
      tenant({}),
      tenant({ id: 2, name: 'Trần Thị Bình', idNumber: '999900001111', roomId: 6, roomName: 'P202', isMain: true })
    ]
    await setup()
    const search = screen.getByRole('searchbox', { name: 'Tìm người thuê' })
    await userEvent.type(search, '012345678901')
    expect(screen.getByRole('heading', { level: 3, name: 'Nguyễn Văn An' })).toBeVisible()
    expect(screen.getByRole('heading', { level: 3, name: 'Trần Thị Bình', hidden: true })).not.toBeVisible()
    expect(screen.queryByText(/Không có ai khớp/)).not.toBeInTheDocument()
    await userEvent.clear(search)
    await userEvent.type(search, '123123')
    expect(await screen.findByText(/Không có ai khớp/)).toBeInTheDocument()
  })

  const stay = (over: object) => ({
    id: 1,
    roomId: 5,
    roomName: 'P201',
    branchId: 1,
    branchName: 'Nhà chính',
    movedIn: '2026-03-01',
    movedOut: null,
    isOpen: true,
    ...over
  })
  const expand = async () => {
    await setup()
    await userEvent.click(screen.getByText('Nguyễn Văn An', { selector: 'h3' }))
  }

  it('rental history: loads only when expanded, rows with branch name when 2+ branches', async () => {
    stays = [
      stay({}),
      stay({
        id: 2,
        roomId: 9,
        roomName: 'P105',
        branchId: 2,
        branchName: 'Cơ sở Hai',
        movedIn: '2025-01-05',
        movedOut: '2025-06-30',
        isOpen: false
      }),
      stay({ id: 3, movedIn: null, movedOut: null, isOpen: false })
    ]
    await setup()
    expect(calls.some((c) => c.path === '/tenants/1/stays')).toBe(false)
    await userEvent.click(screen.getByText('Nguyễn Văn An', { selector: 'h3' }))
    expect(await screen.findByText('Lịch sử thuê')).toBeInTheDocument()
    expect(await screen.findAllByText('P201 · Nhà chính')).toHaveLength(2)
    expect(screen.getByText('Nhận 01/03/2026')).toBeInTheDocument()
    expect(screen.getByText('Đang ở', { selector: 'li span' })).toBeInTheDocument()
    expect(screen.getByText('P105 · Cơ sở Hai')).toBeInTheDocument()
    expect(screen.getByText('Nhận 05/01/2025')).toBeInTheDocument()
    expect(screen.getByText('Trả 30/06/2025')).toBeInTheDocument()
    expect(screen.getByText('Nhận Không rõ ngày')).toBeInTheDocument()
  })

  it('rental history: one branch shows the room name only', async () => {
    branchList = [twoBranches[0]!]
    queryClient.setQueryData(BRANCHES_KEY, branchList)
    stays = [stay({})]
    await expand()
    expect(await screen.findByText('P201', { selector: 'ul ul li span.font-medium' })).toBeInTheDocument()
    expect(screen.queryByText(/Nhà chính/)).not.toBeInTheDocument()
  })

  it('rental history: empty state', async () => {
    await expand()
    expect(await screen.findByText('Chưa có lịch sử thuê.')).toBeInTheDocument()
  })

  const openMoveOut = async () => {
    await setup()
    await userEvent.click(screen.getByText('Nguyễn Văn An', { selector: 'h3' }))
    await userEvent.click(screen.getByRole('button', { name: /^Trả phòng/ }))
    const dlg = within(document.querySelector<HTMLElement>('#modal')!)
    await dlg.findByText(/^Số cũ 100/)
    expect(dlg.getByRole('group', { name: 'Hóa đơn trả phòng' })).toBeInTheDocument()
    expect(dlg.getByRole('switch', { name: 'Lập hóa đơn trả phòng cùng lúc' })).toBeChecked()
    return dlg
  }

  it('move-out says what was noted down for the month and is not in the closing bill', async () => {
    const saved = { newElectric: 1355, newWater: 91, fees: [{ name: 'Gửi xe', amount: 100_000 }], version: 3 }
    Object.assign(pending.pending[0]!, { saved })
    try {
      const dlg = await openMoveOut()
      expect(dlg.getByText(/^Đã ghi trước/)).toHaveTextContent(
        'Đã ghi trước: điện 1.355, nước 91, Gửi xe 100.000 đ. Chưa tính vào đây.'
      )
      expect(dlg.getByLabelText('Số điện mới lúc trả phòng')).toHaveValue('')
      expect(dlg.queryByDisplayValue('Gửi xe')).toBeNull()
    } finally {
      delete (pending.pending[0] as { saved?: object }).saved
    }
  })

  it('move-out with bill previews prorated rent and sends the bill', async () => {
    const dlg = await openMoveOut()
    const day = '2026-03-15'
    fireEvent.change(document.querySelector('#modal input[type=date]')!, { target: { value: day } })
    await dlg.findByText(/Tiền phòng 15\/31 ngày: 1\.500\.000/, undefined, { timeout: 3000 })
    await userEvent.type(dlg.getByLabelText('Số điện mới lúc trả phòng'), '110')
    await userEvent.type(dlg.getByLabelText('Số nước mới lúc trả phòng'), '12')
    await userEvent.click(dlg.getByRole('button', { name: 'Trả phòng' }))
    await waitFor(() => expect(put()).toBeTruthy())
    expect(put()!.body).toEqual({
      name: 'Nguyễn Văn An',
      phone: '0901234567',
      idNumber: '012345678901',
      roomId: null,
      isMain: null,
      movedOn: day,
      bill: { newElectric: 110, newWater: 12, fees: [] }
    })
    expect(await screen.findByText(/Đã trả phòng P201 và lập hóa đơn trả phòng/)).toBeInTheDocument()
  })

  it("one person's move-out leaves a former tenant's deposit alone", async () => {
    const base = mockApi.getMockImplementation()!
    mockApi.mockImplementation((async (method: string, path: string, body?: unknown) =>
      path === '/rooms/5/deposits'
        ? [
            {
              id: 1,
              tenantId: 99,
              tenantName: 'Người Cũ',
              amount: 1_000_000,
              receivedOn: '2026-01-01',
              settledOn: null
            }
          ]
        : base(method as never, path, body)) as never)
    const dlg = await openMoveOut()
    expect(await dlg.findByRole('radio', { name: 'Chưa tất toán, để sau' })).toBeChecked()
    await userEvent.click(dlg.getByRole('switch', { name: 'Lập hóa đơn trả phòng cùng lúc' }))
    await userEvent.click(dlg.getByRole('button', { name: 'Trả phòng' }))
    await waitFor(() => expect(put()).toBeTruthy())
    expect(put()!.body).not.toHaveProperty('deposit')
  })

  it('a server rejection keeps the dialog open with the message', async () => {
    putError = new Error('Phòng đã có hóa đơn tháng này.')
    const dlg = await openMoveOut()
    await userEvent.type(dlg.getByLabelText('Số điện mới lúc trả phòng'), '110')
    await userEvent.type(dlg.getByLabelText('Số nước mới lúc trả phòng'), '12')
    await userEvent.click(dlg.getByRole('button', { name: 'Trả phòng' }))
    expect(await dlg.findByText('Phòng đã có hóa đơn tháng này.')).toBeInTheDocument()
    expect(document.querySelector('#modal')).toBeInTheDocument()
    // switch the bill off and retry
    putError = null
    await userEvent.click(dlg.getByRole('switch', { name: 'Lập hóa đơn trả phòng cùng lúc' }))
    await userEvent.click(dlg.getByRole('button', { name: 'Trả phòng' }))
    await waitFor(() => expect(document.querySelector('#modal')).not.toBeInTheDocument())
    expect(put()!.body).not.toHaveProperty('bill')
  })

  it('bill switched off sends no bill', async () => {
    const dlg = await openMoveOut()
    await userEvent.click(dlg.getByRole('switch', { name: 'Lập hóa đơn trả phòng cùng lúc' }))
    await userEvent.click(dlg.getByRole('button', { name: 'Trả phòng' }))
    await waitFor(() => expect(put()).toBeTruthy())
    expect(put()!.body).not.toHaveProperty('bill')
    expect(put()!.body).toEqual({
      name: 'Nguyễn Văn An',
      phone: '0901234567',
      idNumber: '012345678901',
      roomId: null,
      isMain: null,
      movedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/)
    })
  })

  describe('others stay in the room', () => {
    beforeEach(() => {
      tenants = [tenant({}), tenant({ id: 2, name: 'Trần Thị Bình', phone: null, idNumber: null, isMain: false })]
      rooms = [
        {
          ...baseRooms[0]!,
          tenants: [
            { id: 1, name: 'Nguyễn Văn An', phone: null, isMain: true },
            { id: 2, name: 'Trần Thị Bình', phone: null, isMain: false }
          ]
        },
        baseRooms[1]!
      ]
    })
    const openFor = async (name: string) => {
      render(
        <QueryClientProvider client={queryClient}>
          <TenantsPage />
          <Dialogs />
          <Toast />
        </QueryClientProvider>
      )
      await userEvent.click(await screen.findByRole('heading', { level: 3, name }))
      const open = screen.getAllByRole('button', { name: /^Trả phòng/ }).find((b) => b.textContent?.includes(name))!
      await userEvent.click(open)
      return { dlg: within(document.querySelector<HTMLElement>('#modal')!), open }
    }

    it('a person who is not main: no bill part, explains, no next-main select, no nextMainId', async () => {
      const { dlg } = await openFor('Trần Thị Bình')
      expect(dlg.queryByRole('group', { name: 'Hóa đơn trả phòng' })).not.toBeInTheDocument()
      expect(dlg.getByText('Phòng còn 1 người. Hóa đơn tháng này vẫn lập vào cuối tháng.')).toBeInTheDocument()
      expect(dlg.queryByLabelText('Người đứng tên mới')).not.toBeInTheDocument()
      await userEvent.click(dlg.getByRole('button', { name: 'Trả phòng' }))
      await waitFor(() => expect(put()).toBeTruthy())
      expect(put()!.path).toBe('/tenants/2')
      expect(put()!.body).not.toHaveProperty('bill')
      expect(put()!.body).not.toHaveProperty('nextMainId')
    })

    it('the main person picks the next main (default: first other) and PUT sends nextMainId', async () => {
      tenants = [...tenants, tenant({ id: 3, name: 'Lê Văn Cường', isMain: false })]
      rooms[0]!.tenants.push({ id: 3, name: 'Lê Văn Cường', phone: null, isMain: false })
      const { dlg } = await openFor('Nguyễn Văn An')
      expect(dlg.queryByRole('group', { name: 'Hóa đơn trả phòng' })).not.toBeInTheDocument()
      expect(dlg.getByText('Phòng còn 2 người. Hóa đơn tháng này vẫn lập vào cuối tháng.')).toBeInTheDocument()
      const pick = dlg.getByLabelText('Người đứng tên mới')
      expect(pick).toHaveValue('2')
      await userEvent.selectOptions(pick, '3')
      await userEvent.click(dlg.getByRole('button', { name: 'Trả phòng' }))
      await waitFor(() => expect(put()).toBeTruthy())
      expect(put()!.path).toBe('/tenants/1')
      expect(put()!.body).toMatchObject({ roomId: null, nextMainId: 3 })
      expect(put()!.body).not.toHaveProperty('bill')
    })

    it('a server error keeps the form open; closing returns focus to the opening button', async () => {
      putError = new Error('Người đứng tên mới phải đang ở phòng này.')
      const { dlg, open } = await openFor('Nguyễn Văn An')
      await userEvent.click(dlg.getByRole('button', { name: 'Trả phòng' }))
      expect(await dlg.findByText('Người đứng tên mới phải đang ở phòng này.')).toBeInTheDocument()
      expect(document.querySelector('#modal')).toBeInTheDocument()
      await userEvent.click(dlg.getByRole('button', { name: 'Giữ lại' }))
      await waitFor(() => expect(document.querySelector('#modal')).not.toBeInTheDocument())
      expect(open).toHaveFocus()
    })

    it('"Trả cả phòng" is only on the main person\'s card, once per room', async () => {
      await openFor('Nguyễn Văn An')
      await userEvent.click(await screen.findByRole('button', { name: 'Giữ lại' }))
      await userEvent.click(screen.getByRole('heading', { level: 3, name: 'Trần Thị Bình' }))
      expect(screen.getAllByRole('button', { name: /^Trả cả phòng/ })).toHaveLength(1)
    })

    it("after the whole room moved out, focus lands on the main person's card, not the page body", async () => {
      await openFor('Nguyễn Văn An')
      await userEvent.click(await screen.findByRole('button', { name: 'Giữ lại' }))
      await userEvent.click(screen.getByRole('button', { name: /^Trả cả phòng/ }))
      const dlg = within(document.querySelector<HTMLElement>('#modal')!)
      await userEvent.click(await dlg.findByRole('switch', { name: 'Lập hóa đơn trả phòng cùng lúc' }))
      await userEvent.click(dlg.getByRole('button', { name: 'Trả cả phòng' }))
      await waitFor(() => expect(document.querySelector('#modal')).not.toBeInTheDocument())
      await waitFor(() => expect(document.activeElement).not.toBe(document.body))
      expect(document.activeElement!.matches('[data-person="1"]')).toBe(true)
    })

    it('refuses to save when the room got other people while the form was open', async () => {
      const { dlg } = await openFor('Nguyễn Văn An')
      rooms = [{ ...rooms[0]!, tenants: [rooms[0]!.tenants[0]!] }, baseRooms[1]!]
      await userEvent.click(dlg.getByRole('button', { name: 'Trả phòng' }))
      expect(await dlg.findByText(/Người trong phòng đã thay đổi/)).toBeInTheDocument()
      expect(put()).toBeUndefined()
    })

    it('others stay: the date is required (no hint), empty is refused and nothing is saved', async () => {
      const { dlg } = await openFor('Trần Thị Bình')
      expect(dlg.queryByText('Để trống nếu không nhớ.')).not.toBeInTheDocument()
      fireEvent.change(document.querySelector('#modal input[type=date]')!, { target: { value: '' } })
      await userEvent.click(dlg.getByRole('button', { name: 'Trả phòng' }))
      expect(await dlg.findByText('Vui lòng chọn ngày trả phòng.')).toBeInTheDocument()
      expect(put()).toBeUndefined()
    })

    it('the last person still gets the bill part', async () => {
      tenants = [tenant({})]
      rooms = baseRooms
      const { dlg } = await openFor('Nguyễn Văn An')
      expect(await dlg.findByRole('group', { name: 'Hóa đơn trả phòng' })).toBeInTheDocument()
      expect(dlg.queryByLabelText('Người đứng tên mới')).not.toBeInTheDocument()
    })
  })
})
