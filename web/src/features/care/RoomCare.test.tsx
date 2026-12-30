import { useState } from 'react'
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { toast as sonner } from 'sonner'
import { closeOverlays, Dialogs } from '@/components/Dialogs'
import { api, ApiError } from '@/lib/api'
import { useBranch } from '@/lib/branch-store'
import { formatDate, today } from '@/lib/calc'
import { addDays } from './care'
import type { RoomRow } from '@/features/rooms/types'
import { RoomCare } from './RoomCare'
import { useCareTarget } from './target'
import { clearDrafts } from './drafts'

vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: vi.fn() }))
const mockApi = vi.mocked(api)

const room = (extra: Partial<RoomRow> = {}) =>
  ({
    id: 5,
    branchId: 1,
    name: 'P105',
    tenants: [{ id: 1, name: 'Lan', phone: null, isMain: true }],
    contractFrom: '2026-03-01',
    contractTo: '2026-08-31',
    ...extra
  }) as RoomRow

const repair = (id: number, extra: object = {}) => ({
  id,
  roomId: 5,
  roomName: 'P105',
  branchId: 1,
  title: 'Vòi nước',
  reportedOn: '2026-12-18',
  fixedOn: null,
  cost: 150_000,
  chargeTenant: true,
  invoiceId: null,
  invoiceMonth: null,
  ...extra
})

let repairs: object[] = []
let rooms: RoomRow[] = [] // what the server holds
const reload = vi.fn(async () => {})
const answer = (path: string) => (path.startsWith('/rooms') ? rooms : repairs) as never
function show(r = room()) {
  rooms = [r]
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RoomCare r={r} reload={reload} />
      <Dialogs />
    </QueryClientProvider>
  )
}
const click = (name: string | RegExp) => userEvent.click(screen.getByRole('button', { name }))
const openContract = () => click(/^(Đổi|Ghi) ngày/)
const openNew = () => click(/^Ghi chỗ hỏng/)
const sent = () => mockApi.mock.calls.filter((c) => c[0] !== 'GET')

beforeEach(() => {
  repairs = []
  reload.mockClear()
  vi.spyOn(sonner, 'error').mockClear()
  useCareTarget.setState({ target: null })
  clearDrafts()
  mockApi.mockReset()
  mockApi.mockImplementation(async (method, path) => (method === 'GET' ? answer(path) : ({} as never)))
})
afterEach(() => act(closeOverlays))

describe('Hợp đồng', () => {
  const to = () => screen.getByLabelText(/^Đến ngày/)

  it('is read first: the dates and the days left, the form only when asked for', async () => {
    show(room({ contractTo: addDays(today(), 63) }))
    expect(screen.getByText(`01/03/2026 đến ${formatDate(addDays(today(), 63))}`)).toBeVisible()
    expect(screen.getByText('Còn 63 ngày. Tổng quan nhắc trước 30 ngày.')).toBeVisible()
    expect(screen.queryByRole('form')).not.toBeInTheDocument()
    await openContract()
    await waitFor(() => expect(to()).toHaveFocus())
    await userEvent.click(screen.getByRole('button', { name: 'Thêm 6 tháng' }))
    await userEvent.click(screen.getByRole('button', { name: 'Hủy' }))
    expect(screen.queryByRole('form')).not.toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('button', { name: /^Đổi ngày/ })).toHaveFocus())
    expect(sent()).toEqual([])
    await openContract()
    expect(to()).toHaveValue(addDays(today(), 63)) // Hủy threw the change away
  })

  it('says when no contract is recorded', () => {
    show(room({ contractFrom: null, contractTo: null }))
    expect(screen.getByText('Chưa ghi hợp đồng.')).toBeVisible()
    expect(screen.getByRole('button', { name: /^Ghi ngày/ })).toBeVisible()
  })

  it('moves the end date on and saves both dates', async () => {
    show()
    await openContract()
    await userEvent.click(screen.getByRole('button', { name: 'Thêm 6 tháng' }))
    expect(to()).toHaveValue('2027-02-28')
    await userEvent.click(screen.getByRole('button', { name: 'Thêm 1 năm' }))
    expect(to()).toHaveValue('2028-02-29') // 18 months from 31/08/2026, clamped once
    await userEvent.click(screen.getByRole('button', { name: 'Lưu' }))
    expect(sent()).toEqual([['PUT', '/rooms/5/contract', { from: '2026-03-01', to: '2028-02-29' }]])
    expect(reload).toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByRole('form')).not.toBeInTheDocument())
  })

  it('with no end date yet counts from the start date; both blank clears', async () => {
    show(room({ contractTo: null }))
    await openContract()
    await userEvent.click(screen.getByRole('button', { name: 'Thêm 1 năm' }))
    expect(to()).toHaveValue('2027-03-01')
    fireEvent.change(to(), { target: { value: '' } })
    fireEvent.change(screen.getByLabelText(/^Từ ngày/), { target: { value: '' } })
    await userEvent.click(screen.getByRole('button', { name: 'Lưu' }))
    expect(sent()).toEqual([['PUT', '/rooms/5/contract', { from: null, to: null }]])
  })

  it('adds up the months pressed and clamps once', async () => {
    show(room({ contractTo: '2026-08-31' }))
    await openContract()
    await userEvent.click(screen.getByRole('button', { name: 'Thêm 6 tháng' }))
    await userEvent.click(screen.getByRole('button', { name: 'Thêm 6 tháng' }))
    expect(to()).toHaveValue('2027-08-31')
    fireEvent.change(to(), { target: { value: '2027-04-30' } }) // a typed date starts the count again
    await userEvent.click(screen.getByRole('button', { name: 'Thêm 6 tháng' }))
    expect(to()).toHaveValue('2027-10-30')
  })

  it('keeps what was typed when the row is drawn again, until saved or the branch changes', async () => {
    repairs = [repair(1)]
    const first = show()
    await openContract()
    await click('Thêm 6 tháng')
    await openNew()
    const add = () => within(screen.getByRole('form', { name: 'Thêm chỗ hỏng phòng P105' }))
    await userEvent.type(add().getByLabelText('Hỏng gì'), 'Khóa cửa')
    await userEvent.type(add().getByLabelText('Tiền sửa (đ)'), '5000')
    await screen.findByText('Vòi nước')
    await click(/^Sửa\s*Vòi nước/)
    const edit = () => within(screen.getByRole('form', { name: 'Sửa chỗ hỏng Vòi nước' }))
    await userEvent.type(edit().getByLabelText('Hỏng gì'), ' rỉ')
    first.unmount()
    const second = show()
    expect(to()).toHaveValue('2027-02-28')
    expect(add().getByLabelText('Hỏng gì')).toHaveValue('Khóa cửa')
    expect(add().getByLabelText('Tiền sửa (đ)')).toHaveValue('5.000')
    expect((await screen.findAllByDisplayValue('Vòi nước rỉ')).length).toBe(1)
    await click('Ghi lại')
    second.unmount()
    show()
    expect(screen.queryByRole('form', { name: 'Thêm chỗ hỏng phòng P105' })).not.toBeInTheDocument()
    await screen.findByDisplayValue('Vòi nước rỉ')
    act(() => useBranch.setState({ branchId: 2 }))
    expect(screen.queryByRole('form')).not.toBeInTheDocument()
  })

  it('drops a draft made on dates the room no longer has', async () => {
    const first = show()
    await openContract()
    await click('Thêm 6 tháng')
    first.unmount()
    show(room({ contractFrom: null, contractTo: null }))
    expect(screen.queryByRole('form')).not.toBeInTheDocument()
    await openContract()
    expect(to()).toHaveValue('')
  })

  // The page around the section: reading the rooms again draws it with what the server holds.
  function Live() {
    const [r, setR] = useState(rooms[0]!)
    return <RoomCare r={r} reload={async () => setR(rooms[0]!)} />
  }
  const showLive = () => {
    rooms = [room()]
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <Live />
      </QueryClientProvider>
    )
  }

  it('saving it is not taken for a change from another device', async () => {
    showLive()
    mockApi.mockImplementation(async (method, path) => {
      if (method === 'PUT') rooms = [room({ contractTo: '2027-02-28' })]
      return method === 'GET' ? answer(path) : ({} as never)
    })
    await openContract()
    await click('Thêm 6 tháng')
    await click('Lưu')
    expect(await screen.findByText('01/03/2026 đến 28/02/2027')).toBeVisible()
    expect(sonner.error).not.toHaveBeenCalled()
  })

  it('saving over dates changed on another device is refused, and says so', async () => {
    showLive()
    await openContract()
    await click('Thêm 6 tháng')
    rooms = [room({ contractTo: '2027-08-31' })]
    await click('Lưu')
    expect(await screen.findByText('01/03/2026 đến 31/08/2027')).toBeVisible()
    expect(sent()).toEqual([])
    expect(sonner.error).toHaveBeenCalledWith(expect.stringContaining('thiết bị khác'), expect.anything())
    await waitFor(() => expect(screen.getByRole('button', { name: /^Đổi ngày/ })).toHaveFocus())
  })

  it('a form closed by another device leaves the focus where the owner is typing', async () => {
    let redraw!: () => void
    function Page() {
      const [r, setR] = useState(rooms[0]!)
      redraw = () => setR(rooms[0]!)
      return (
        <>
          <input aria-label='Ô khác' />
          <RoomCare r={r} reload={reload} />
        </>
      )
    }
    rooms = [room()]
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <Page />
      </QueryClientProvider>
    )
    await openContract()
    await waitFor(() => expect(to()).toHaveFocus())
    await userEvent.click(screen.getByLabelText('Ô khác'))
    rooms = [room({ contractTo: '2027-08-31' })]
    act(() => redraw())
    await waitFor(() => expect(screen.queryByRole('form')).not.toBeInTheDocument())
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(screen.getByLabelText('Ô khác')).toHaveFocus()
  })

  it('names the room in its headings and add form', async () => {
    show()
    await openNew()
    expect(screen.getByRole('heading', { name: /^Hợp đồng\s*phòng P105$/ })).toBeVisible()
    expect(screen.getByRole('heading', { name: /^Sửa chữa\s*phòng P105$/ })).toBeVisible()
    expect(screen.getByRole('form', { name: 'Thêm chỗ hỏng phòng P105' })).toBeVisible()
  })

  it('shows the server refusal', async () => {
    mockApi.mockImplementation(async (method, path) => {
      if (method === 'GET') return answer(path)
      throw new ApiError('Phòng chưa có người ở nên chưa ghi hợp đồng được.', 409)
    })
    show()
    await openContract()
    await userEvent.click(screen.getByRole('button', { name: 'Lưu' }))
    expect(await screen.findByText(/Phòng chưa có người ở/)).toHaveAttribute('role', 'alert')
  })

  it('is only for an occupied room', async () => {
    show(room({ tenants: [] }))
    expect(screen.queryByRole('heading', { name: /Hợp đồng/ })).not.toBeInTheDocument()
    expect(await screen.findByText('Chưa có chỗ hỏng nào.')).toBeVisible()
  })

  it('takes focus when Tổng quan sent the owner here, and stays open when drawn again', () => {
    useCareTarget.setState({ target: { section: 'contract', roomIds: [5] } })
    const first = show()
    expect(to()).toHaveFocus()
    expect(useCareTarget.getState().target).toBeNull()
    first.unmount()
    show()
    expect(to()).toBeVisible()
    expect(to()).not.toHaveFocus() // only an open the owner asked for moves the focus
  })
})

describe('Sửa chữa', () => {
  const item = async (title: string) => (await screen.findByText(title)).closest('li')!
  const edit = async (title: string) => {
    await userEvent.click(await screen.findByText(title))
    return screen.getByRole('form', { name: `Sửa chỗ hỏng ${title}` })
  }

  it('lists this room only, with what happened and the cost', async () => {
    repairs = [repair(1), repair(2, { roomId: 6, title: 'Cửa' })]
    show()
    expect(await item('Vòi nước')).toHaveTextContent('Vòi nước')
    expect(await item('Vòi nước')).toHaveTextContent('Báo 18/12')
    expect(await item('Vòi nước')).toHaveTextContent('150.000 đ')
    expect(screen.queryByText('Cửa')).not.toBeInTheDocument()
  })

  it('counts what is still broken beside the heading', async () => {
    repairs = [repair(1), repair(2, { title: 'Đèn', fixedOn: '2026-12-19' })]
    show()
    expect(await screen.findByText('1 chỗ chưa sửa')).toBeVisible()
  })

  it('a repair with no cost yet says so', async () => {
    repairs = [repair(1, { cost: 0 })]
    show()
    expect(await item('Vòi nước')).toHaveTextContent('Chưa có giá')
  })

  it('pressing anywhere on the bar edits it in place, without ticking it; Hủy changes nothing', async () => {
    repairs = [repair(1), repair(2, { title: 'Đèn' })]
    show()
    await userEvent.click(await screen.findByText('Vòi nước'))
    const form = screen.getByRole('form', { name: 'Sửa chỗ hỏng Vòi nước' })
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    await waitFor(() => expect(within(form).getByLabelText('Hỏng gì')).toHaveFocus())
    expect(screen.getByText('Đèn')).toBeVisible()
    await userEvent.type(within(form).getByLabelText('Hỏng gì'), ' rỉ')
    await userEvent.click(within(form).getByRole('button', { name: 'Hủy' }))
    expect(sent()).toEqual([])
    await waitFor(() => expect(screen.getByRole('button', { name: /^Sửa\s*Vòi nước/ })).toHaveFocus())
    expect(screen.queryByText('Vòi nước rỉ')).not.toBeInTheDocument()
  })

  it('a draft is dropped when the repair was changed elsewhere, so it cannot undo that', async () => {
    repairs = [repair(1)]
    const first = show()
    await edit('Vòi nước')
    first.unmount()
    repairs = [repair(1, { cost: 900_000 })]
    show()
    expect(await item('Vòi nước')).toHaveTextContent('900.000 đ')
    expect(screen.queryByRole('form')).not.toBeInTheDocument()
  })

  it('saving over a change made on another device is refused, and says so', async () => {
    repairs = [repair(1)]
    show()
    const form = await edit('Vòi nước')
    await userEvent.type(within(form).getByLabelText('Hỏng gì'), ' rỉ')
    repairs = [repair(1, { cost: 900_000 })]
    await userEvent.click(within(form).getByRole('button', { name: 'Lưu' }))
    await waitFor(() =>
      expect(sonner.error).toHaveBeenCalledWith(expect.stringContaining('thiết bị khác'), expect.anything())
    )
    expect(sent()).toEqual([])
    expect(await item('Vòi nước')).toHaveTextContent('900.000 đ')
    await waitFor(() => expect(screen.getByRole('button', { name: /^Sửa\s*Vòi nước/ })).toHaveFocus())
  })

  it('ticking sets today, unticking clears it', async () => {
    repairs = [repair(1), repair(2, { title: 'Đèn', fixedOn: '2026-12-19' })]
    show()
    await userEvent.click(within(await item('Vòi nước')).getByRole('checkbox'))
    await userEvent.click(within(await item('Đèn')).getByRole('checkbox'))
    const body = { reportedOn: '2026-12-18', cost: 150_000, chargeTenant: true }
    expect(sent()).toEqual([
      ['PUT', '/incidents/1', { title: 'Vòi nước', ...body, fixedOn: today() }],
      ['PUT', '/incidents/2', { title: 'Đèn', ...body, fixedOn: null }]
    ])
  })

  it('says who pays', async () => {
    repairs = [repair(1), repair(2, { title: 'Đèn', chargeTenant: false })]
    show()
    expect(await item('Vòi nước')).toHaveTextContent('khách trả')
    expect(await item('Đèn')).toHaveTextContent('chủ trả')
  })

  it('ticking sends what the record holds now, not what the screen loaded', async () => {
    repairs = [repair(1)]
    show()
    const box = within(await item('Vòi nước')).getByRole('checkbox')
    repairs = [repair(1, { cost: 900_000, title: 'Vòi sen' })] // changed on another device
    await userEvent.click(box)
    expect(sent()).toEqual([
      [
        'PUT',
        '/incidents/1',
        { title: 'Vòi sen', reportedOn: '2026-12-18', cost: 900_000, chargeTenant: true, fixedOn: today() }
      ]
    ])
  })

  it('ticking one deleted elsewhere sends nothing and drops the row', async () => {
    repairs = [repair(1), repair(2, { title: 'Đèn' })]
    show()
    const box = within(await item('Vòi nước')).getByRole('checkbox')
    repairs = [repair(2, { title: 'Đèn' })]
    await userEvent.click(box)
    await waitFor(() => expect(screen.queryByText('Vòi nước')).not.toBeInTheDocument())
    expect(sent()).toEqual([])
  })

  it('saving an edit keeps the fixed date set meanwhile', async () => {
    repairs = [repair(1)]
    show()
    const panel = await edit('Vòi nước')
    repairs = [repair(1, { fixedOn: '2026-12-20' })]
    await userEvent.click(within(panel).getByRole('button', { name: 'Lưu' }))
    expect(sent()[0]![2]).toMatchObject({ fixedOn: '2026-12-20' })
  })

  it('billed while the panel is open: the fields lock and the refusal stays', async () => {
    repairs = [repair(1)]
    mockApi.mockImplementation(async (method) => {
      if (method === 'GET') return repairs as never
      repairs = [repair(1, { invoiceId: 9, invoiceMonth: '2026-11' })]
      throw new ApiError('Sự cố đã tính vào hóa đơn nên không đổi được tên, chi phí hay người chịu.', 409)
    })
    show()
    const panel = await edit('Vòi nước')
    await userEvent.clear(within(panel).getByLabelText('Tiền sửa (đ)'))
    await userEvent.type(within(panel).getByLabelText('Tiền sửa (đ)'), '1')
    await userEvent.click(within(panel).getByRole('button', { name: 'Lưu' }))
    await waitFor(() => expect(within(panel).getByLabelText('Hỏng gì')).toBeDisabled())
    expect(within(panel).getByLabelText('Tiền sửa (đ)')).toHaveValue('150.000')
    expect(within(panel).getByRole('alert')).toHaveTextContent('Sự cố đã tính vào hóa đơn')
  })

  it('records a new one, charged to the tenant unless unticked, and closes the form', async () => {
    show()
    await openNew()
    await waitFor(() => expect(screen.getByLabelText('Hỏng gì')).toHaveFocus())
    await userEvent.type(screen.getByLabelText('Hỏng gì'), ' Khóa cửa ')
    await userEvent.type(screen.getByLabelText('Tiền sửa (đ)'), '1.200.000')
    await userEvent.click(screen.getByRole('button', { name: 'Ghi lại' }))
    expect(sent()).toEqual([
      [
        'POST',
        '/incidents',
        { roomId: 5, title: 'Khóa cửa', reportedOn: today(), fixedOn: null, cost: 1_200_000, chargeTenant: true }
      ]
    ])
    await waitFor(() => expect(screen.getByRole('button', { name: /^Ghi chỗ hỏng/ })).toHaveFocus())
    expect(screen.queryByRole('form')).not.toBeInTheDocument()
  })

  it('a billed one says its invoice, locks those fields and cannot be deleted', async () => {
    repairs = [repair(1, { invoiceId: 9, invoiceMonth: '2026-11' })]
    show()
    const li = await item('Vòi nước')
    expect(li).toHaveTextContent('đã vào hóa đơn tháng 11')
    const panel = await edit('Vòi nước')
    expect(within(panel).queryByRole('button', { name: /Xóa/ })).not.toBeInTheDocument()
    expect(within(panel).getByLabelText('Hỏng gì')).toBeDisabled()
    expect(within(panel).getByLabelText('Tiền sửa (đ)')).toBeDisabled()
    expect(within(panel).getByRole('checkbox', { name: /Tính cho khách/ })).toBeDisabled()
    expect(within(panel).getByLabelText(/^Ngày báo/)).toBeEnabled()
    expect(panel).toHaveTextContent('Đã vào hóa đơn tháng 11/2026')
  })

  it('shows a refusal in the form', async () => {
    repairs = [repair(1)]
    mockApi.mockImplementation(async (method) => {
      if (method === 'GET') return repairs as never
      throw new ApiError('Sự cố đã tính vào hóa đơn nên không đổi được tên, chi phí hay người chịu.', 409)
    })
    show()
    const panel = await edit('Vòi nước')
    await userEvent.click(within(panel).getByRole('button', { name: 'Lưu' }))
    expect(await within(panel).findByRole('alert')).toHaveTextContent('Sự cố đã tính vào hóa đơn')
  })

  it('deletes only after the confirm', async () => {
    repairs = [repair(1)]
    show()
    const del = within(await edit('Vòi nước')).getByRole('button', { name: /Xóa/ })
    await userEvent.click(del)
    await userEvent.click(screen.getByRole('button', { name: 'Giữ lại' }))
    expect(sent()).toEqual([])
    await userEvent.click(del)
    await userEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Xóa' }))
    expect(sent()).toEqual([['DELETE', '/incidents/1']])
  })
})
