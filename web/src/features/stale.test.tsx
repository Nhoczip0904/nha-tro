// FEAT-02: every edit form sends the version it was opened with, and offers "Tải lại" when the server says it is old.
import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClientProvider, useQuery } from '@tanstack/react-query'
import { closeOverlays, Dialogs } from '@/components/Dialogs'
import { useSession } from '@/app/session'
import { Load } from '@/components/Load'
import { api, ApiError } from '@/lib/api'
import { useBranch } from '@/lib/branch-store'
import { queryClient } from '@/lib/query-client'
import { ContractForm } from './care/ContractForm'
import { clearDrafts, contractDraft, setDraft } from './care/drafts'
import { EditPanel } from './invoices/EditPanel'
import { RoomPanel } from './invoices/RoomPanel'
import type { Invoice } from './invoices/types'
import { invoicesKey, load } from './invoices/useInvoicesView'
import { openRoomForm } from './rooms/RoomForm'
import type { RoomRow } from './rooms/types'
import { openMoveOut } from './tenants/MoveOutForm'
import { openRoomMoveOut } from './tenants/RoomMoveOut'
import { openTenantForm } from './tenants/TenantForm'
import type { Tenant } from './tenants/types'

vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: vi.fn() }))

const MESSAGE = 'Dữ liệu đã được sửa ở nơi khác. Tải lại rồi sửa tiếp.'
const room = (version: number, over: Partial<RoomRow> = {}): RoomRow => ({
  id: 5,
  branchId: 1,
  version,
  name: 'P201',
  floor: 2,
  monthlyRent: 3_000_000,
  initialElectric: 0,
  initialWater: 0,
  isActive: false, // no closing bill in the move-outs
  tenantName: 'An',
  hasInvoices: false,
  fees: [],
  tenants: [{ id: 1, name: 'An', phone: null, isMain: true }],
  ...over
})
const person = (version: number, over: Partial<Tenant> = {}): Tenant => ({
  id: 1,
  version,
  branchId: 1,
  name: 'An',
  phone: null,
  idNumber: null,
  roomId: 5,
  roomName: 'P201',
  isMain: true,
  ...over
})

let rooms: RoomRow[]
let people: Tenant[]
let invoices: Invoice[]
let sent: { path: string; body: Record<string, unknown> }[]
beforeEach(() => {
  useSession.setState({
    session: { kind: 'in', user: { id: 1, isAdmin: false, pending: 0, email: null, canMail: false } }
  })
  queryClient.clear()
  rooms = [room(1)]
  people = [person(1)]
  invoices = []
  sent = []
  vi.mocked(api).mockReset()
  vi.mocked(api).mockImplementation((async (method: string, path: string, body?: Record<string, unknown>) => {
    if (method === 'GET') {
      if (path.startsWith('/rooms/')) return []
      if (path.startsWith('/rooms')) return rooms
      if (path.startsWith('/tenants')) return people
      if (path.startsWith('/invoices')) return { pending: [], invoices }
      if (path.startsWith('/settings')) return { electricPrice: 3500, waterPrice: 15000 }
      return []
    }
    sent.push({ path, body: body! })
    if (sent.length === 1) throw new ApiError(MESSAGE, 409, undefined, 'stale')
    return { total: 0 }
  }) as never)
})
afterEach(() => {
  act(closeOverlays)
  act(clearDrafts)
})

const panel = () => within(document.querySelector<HTMLElement>('#modal')!)
const show = () =>
  render(
    <QueryClientProvider client={queryClient}>
      <Dialogs />
    </QueryClientProvider>
  )
// Saves, sees the refusal with the typed text still there, and reloads.
async function refusedThenReload(save: string | RegExp, scope = panel) {
  await userEvent.click(scope().getByRole('button', { name: save }))
  expect(await scope().findByText(MESSAGE)).toBeInTheDocument()
  expect(sent[0].body.version).toBe(1)
  await userEvent.click(scope().getByRole('button', { name: 'Tải lại' }))
}

test('room form', async () => {
  show()
  act(() => openRoomForm(rooms[0], [], () => {}))
  const name = panel().getByLabelText('Tên phòng')
  await userEvent.clear(name)
  await userEvent.type(name, 'Của tôi')
  rooms = [room(2, { name: 'Của người kia' })]
  await userEvent.click(panel().getByRole('button', { name: 'Lưu phòng' }))
  expect(await panel().findByText(MESSAGE)).toBeInTheDocument()
  expect(name).toHaveValue('Của tôi')
  expect(sent[0].body.version).toBe(1)

  await userEvent.click(panel().getByRole('button', { name: 'Tải lại' }))
  await waitFor(() => expect(panel().getByLabelText('Tên phòng')).toHaveValue('Của người kia'))
  expect(panel().queryByText(MESSAGE)).not.toBeInTheDocument()
  await userEvent.click(panel().getByRole('button', { name: 'Lưu phòng' }))
  expect(sent[1].body.version).toBe(2)
})

test('another 409 offers no reload', async () => {
  vi.mocked(api).mockImplementation((async (method: string) => {
    if (method === 'GET') return []
    throw new ApiError('Tên phòng đã tồn tại.', 409)
  }) as never)
  show()
  act(() => openRoomForm(rooms[0], [], () => {}))
  await userEvent.click(panel().getByRole('button', { name: 'Lưu phòng' }))
  expect(await panel().findByText('Tên phòng đã tồn tại.')).toBeInTheDocument()
  expect(panel().queryByRole('button', { name: 'Tải lại' })).not.toBeInTheDocument()
})

test('tenant form', async () => {
  show()
  act(() => openTenantForm(people[0], rooms, null, () => {}))
  people = [person(2, { name: 'An Văn' })]
  await refusedThenReload('Lưu người thuê')
  await waitFor(() => expect(panel().getByLabelText('Họ tên')).toHaveValue('An Văn'))
  await userEvent.click(panel().getByRole('button', { name: 'Lưu người thuê' }))
  expect(sent[1].body.version).toBe(2)
})

test('one person moving out', async () => {
  show()
  // the list read again before saving already has the newer version: the form's own is sent all the same
  act(() => openMoveOut(people[0], rooms[0]))
  people = [person(2, { name: 'An Văn' })]
  await refusedThenReload('Trả phòng')
  expect(await screen.findByRole('dialog', { name: 'An Văn trả phòng P201?' })).toBeInTheDocument()
  await userEvent.click(panel().getByRole('button', { name: 'Trả phòng' }))
  await waitFor(() => expect(sent[1]?.body.version).toBe(2))
})

test('whole room moving out', async () => {
  show()
  act(() => openRoomMoveOut(rooms[0], () => {}))
  rooms = [room(2)]
  await refusedThenReload('Trả cả phòng')
  await waitFor(() => expect(panel().queryByText(MESSAGE)).not.toBeInTheDocument())
  await userEvent.click(panel().getByRole('button', { name: 'Trả cả phòng' }))
  await waitFor(() => expect(sent[1]?.body.version).toBe(2))
})

const contract = (reload: () => Promise<void> = async () => {}) => {
  act(() => setDraft('contract', 5, { ...contractDraft(room(1)), to: '2027-01-01' }))
  rooms = [room(2)] // the room was saved after the form opened: by this user, or another field elsewhere
  render(<ContractForm room={room(1)} reload={reload} close={() => act(() => setDraft('contract', 5, undefined))} />)
}

test('contract form sends the version of the room it just compared the dates with', async () => {
  contract()
  // refused all the same: the room moved between that read and the save
  await userEvent.click(screen.getByRole('button', { name: 'Lưu' }))
  expect(await screen.findByText(MESSAGE)).toBeInTheDocument()
  expect(sent[0].body.version).toBe(2)
  rooms = [room(3)]
  await userEvent.click(screen.getByRole('button', { name: 'Tải lại' }))
  await waitFor(() => expect(screen.queryByText(MESSAGE)).not.toBeInTheDocument())
  await userEvent.click(screen.getByRole('button', { name: 'Lưu' }))
  await waitFor(() => expect(sent[1]?.body.version).toBe(3))
})

test('contract form: dates changed elsewhere are not saved over', async () => {
  const reload = vi.fn(async () => {})
  contract(reload)
  rooms = [room(2, { contractFrom: '2026-01-01' })]
  await userEvent.click(screen.getByRole('button', { name: 'Lưu' }))
  expect(await screen.findByText('Hợp đồng này vừa được đổi trên thiết bị khác.')).toBeInTheDocument()
  expect(reload).toHaveBeenCalled()
  expect(sent).toEqual([])
})

test('a reload that fails keeps the button and what was typed', async () => {
  show()
  act(() => openRoomForm(rooms[0], [], () => {}))
  await userEvent.type(panel().getByLabelText('Tên phòng'), ' mới')
  await userEvent.click(panel().getByRole('button', { name: 'Lưu phòng' }))
  await panel().findByText(MESSAGE)
  vi.mocked(api).mockRejectedValueOnce(new Error('Không kết nối được máy chủ.'))
  await userEvent.click(panel().getByRole('button', { name: 'Tải lại' }))
  expect(await panel().findByText('Không kết nối được máy chủ.')).toBeInTheDocument()
  expect(panel().getByRole('button', { name: 'Tải lại' })).toBeInTheDocument()
  expect(panel().getByLabelText('Tên phòng')).toHaveValue('P201 mới')
})

test.each([
  ['room form', () => openRoomForm(rooms[0], [], () => {}), 'Lưu phòng'],
  ['tenant form', () => openTenantForm(people[0], rooms, null, () => {}), 'Lưu người thuê'],
  ['one person moving out', () => openMoveOut(people[0], rooms[0]), 'Trả phòng'],
  ['whole room moving out', () => openRoomMoveOut(rooms[0], () => {}), 'Trả cả phòng']
])('%s: after Tải lại, Esc gives focus back to what opened it', async (_, open, save) => {
  show()
  const opener = document.body.appendChild(document.createElement('button'))
  opener.focus()
  act(() => {
    open()
  })
  await userEvent.click(panel().getByRole('button', { name: save }))
  await userEvent.click(await panel().findByRole('button', { name: 'Tải lại' }))
  await waitFor(() => expect(panel().queryByText(MESSAGE)).not.toBeInTheDocument())
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(opener).toHaveFocus())
  opener.remove()
})

test.each([
  ['room form', (saved: () => Promise<void>) => openRoomForm(rooms[0], [], saved), 'Lưu phòng'],
  ['tenant form', (saved: () => Promise<void>) => openTenantForm(people[0], rooms, null, saved), 'Lưu người thuê'],
  ['whole room moving out', (saved: () => Promise<void>) => openRoomMoveOut(rooms[0], saved), 'Trả cả phòng']
])('%s stays until the page has the saved version', async (_, open, save) => {
  vi.mocked(api).mockImplementation((async (method: string, path: string) => {
    if (method !== 'GET') return { total: 0 }
    if (path.startsWith('/rooms/')) return []
    return path.startsWith('/rooms') ? rooms : path.startsWith('/invoices') ? { pending: [] } : []
  }) as never)
  show()
  let done = () => {}
  const saved = vi.fn(() => new Promise<void>((resolve) => (done = resolve)))
  act(() => {
    open(saved)
  })
  await userEvent.click(panel().getByRole('button', { name: save }))
  await waitFor(() => expect(saved).toHaveBeenCalled())
  expect(screen.getByRole('dialog')).toBeInTheDocument()
  await act(async () => done())
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
})

// The room panel as the month page draws it: inside Load, which swaps everything out when the query fails.
function MonthPanel({ reload }: { reload: () => Promise<void> }) {
  const q = useQuery({ queryKey: invoicesKey('2026-12', 1), queryFn: () => load('2026-12', 1) })
  return (
    <Load query={q}>
      {(d) => (
        <RoomPanel
          roomId={5}
          data={d}
          month='2026-12'
          reload={async () => {
            await reload()
            await q.refetch()
          }}
          onSaved={async () => {}}
          onClose={() => {}}
        />
      )}
    </Load>
  )
}

const monthOnScreen = async (reload: () => Promise<void> = async () => {}) => {
  useBranch.setState({ branchId: 1 })
  render(
    <QueryClientProvider client={queryClient}>
      <MonthPanel reload={reload} />
    </QueryClientProvider>
  )
  await userEvent.click(await screen.findByRole('button', { name: /^Sửa/ }))
}

test('invoice edit: a failed reload keeps the typed number', async () => {
  invoices = [invoice]
  await monthOnScreen()
  const e = screen.getByLabelText('Số điện mới')
  await userEvent.clear(e)
  await userEvent.type(e, '150')
  await userEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }))
  await screen.findByText(MESSAGE)
  vi.mocked(api).mockRejectedValueOnce(new Error('Không kết nối được máy chủ.'))
  await userEvent.click(screen.getByRole('button', { name: 'Tải lại' }))
  expect(await screen.findByText('Không kết nối được máy chủ.')).toBeInTheDocument()
  expect(screen.getByLabelText('Số điện mới')).toHaveValue('150')

  invoices = [{ ...invoice, version: 2, newElectric: 130 }]
  await userEvent.click(screen.getByRole('button', { name: 'Tải lại' }))
  await waitFor(() => expect(screen.getByLabelText('Số điện mới')).toHaveValue('130'))
})

test('invoice edit stays open until the page has the saved version', async () => {
  invoices = [invoice]
  sent.push({ path: '', body: {} }) // the next save is accepted
  let done = () => {}
  const reload = vi.fn(() => new Promise<void>((resolve) => (done = resolve)))
  await monthOnScreen(reload)
  await userEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }))
  await waitFor(() => expect(reload).toHaveBeenCalled())
  expect(screen.getByRole('button', { name: 'Lưu thay đổi' })).toBeInTheDocument()
  await act(async () => done())
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Lưu thay đổi' })).not.toBeInTheDocument())
})

const invoice: Invoice = {
  id: 7,
  version: 1,
  branchId: 1,
  roomId: 5,
  roomName: 'P201',
  month: '2026-12',
  tenantName: 'An',
  phone: null,
  rent: 1_000_000,
  oldElectric: 100,
  newElectric: 110,
  electricPrice: 3500,
  oldWater: 10,
  newWater: 12,
  waterPrice: 15000,
  fees: [],
  total: 1_065_000,
  paidAt: null,
  isLatest: true,
  canDelete: true,
  closing: false,
  fromDate: null,
  toDate: null,
  days: 31,
  monthDays: 31,
  paid: 0,
  payments: [],
  oldDebt: []
}

test('invoice edit', async () => {
  const inv = invoice
  const onReload = vi.fn(async () => {})
  const panelOf = (i: Invoice) => (
    <EditPanel
      inv={i}
      types={[]}
      roomFees={[]}
      add={[]}
      onClose={() => {}}
      onSaved={async () => {}}
      onDeleted={async () => {}}
      onReload={onReload}
    />
  )
  const view = render(panelOf(inv))
  const e = screen.getByLabelText('Số điện mới')
  await userEvent.clear(e)
  await userEvent.type(e, '150')
  view.rerender(panelOf({ ...inv, version: 2, newElectric: 130 })) // a background refetch
  await userEvent.click(screen.getByRole('button', { name: 'Lưu thay đổi' }))
  expect(await screen.findByText(MESSAGE)).toBeInTheDocument()
  expect(sent[0].body.version).toBe(1)
  expect(e).toHaveValue('150')
  await userEvent.click(screen.getByRole('button', { name: 'Tải lại' }))
  expect(onReload).toHaveBeenCalled()
})
