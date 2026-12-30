import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { useBranch } from '@/lib/branch-store'
import { today } from '@/lib/calc'
import { Attention } from './Attention'
import { addDays } from './care'
import { useCareTarget } from './target'

vi.mock('@/lib/api', async (orig) => ({ ...(await orig<object>()), api: vi.fn() }))

const room = (id: number, name: string, days: number | null, branchId = 1) => ({
  id,
  branchId,
  name,
  floor: 1,
  isActive: true,
  tenantName: 'Lan',
  contractTo: days === null ? null : addDays(today(), days)
})
const broken = (id: number, roomId: number, roomName: string, branchId = 1) => ({ id, roomId, roomName, branchId })

function show(rooms: ReturnType<typeof room>[], open: object[] = [], branches?: { id: number; name: string }[]) {
  vi.mocked(api).mockImplementation(async () => open as never)
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Attention rooms={rooms} branches={branches} />
    </QueryClientProvider>
  )
}

beforeEach(() => {
  vi.mocked(api).mockReset()
  useBranch.setState({ branchId: 1 })
  useCareTarget.setState({ target: null })
})

describe('Attention', () => {
  it('lists ending contracts and one row of open repairs, for the chosen branch', async () => {
    show(
      [room(1, 'Phòng 105', 12), room(2, 'Phòng 106', 90), room(3, 'Phòng 107', -3), room(4, 'Phòng 108', null)],
      [broken(1, 1, 'Phòng 105'), broken(2, 4, 'Phòng 108')]
    )
    expect(await screen.findByText('2 chỗ hỏng chưa sửa')).toBeVisible()
    const rows = screen.getAllByRole('listitem').map((r) => r.textContent)
    expect(rows).toHaveLength(3)
    expect(rows[0]).toContain('Phòng 107, LanHợp đồng hết hạn 3 ngày trước')
    expect(rows[1]).toContain('Phòng 105, LanHợp đồng còn 12 ngày')
    expect(rows[2]).toContain('Phòng 105, Phòng 108')
    expect(vi.mocked(api)).toHaveBeenCalledWith('GET', '/incidents?open=true&branchId=1')
  })

  it('Gia hạn and Xem say where the Phòng page has to land', async () => {
    show([room(1, 'Phòng 105', 12)], [broken(1, 4, 'Phòng 108')])
    await userEvent.click(await screen.findByRole('link', { name: /Xem/ }))
    expect(useCareTarget.getState().target).toEqual({ section: 'repairs', roomIds: [4] })
    await userEvent.click(screen.getByRole('link', { name: /Gia hạn/ }))
    expect(useCareTarget.getState().target).toEqual({ section: 'contract', roomIds: [1] })
  })

  it('colours an ending contract as a warning and an ended one as danger', () => {
    show([room(1, 'P1', 12), room(2, 'P2', -3), room(3, 'P3', 0)])
    expect(screen.getByText(/còn 12 ngày/)).toHaveClass('text-amber-800', 'dark:text-amber-300')
    expect(screen.getByText(/hết hạn hôm nay/)).toHaveClass('text-amber-800')
    expect(screen.getByText(/3 ngày trước/)).toHaveClass('text-destructive')
  })

  it('shows 5 rows and Xem thêm', async () => {
    show(Array.from({ length: 7 }, (_, i) => room(i + 1, `P${i + 1}`, i)))
    expect(screen.getAllByRole('listitem')).toHaveLength(5)
    await userEvent.click(screen.getByRole('button', { name: 'Xem thêm 2 việc' }))
    expect(screen.getAllByRole('listitem')).toHaveLength(7)
  })

  it('under Tất cả names the branch and keeps the repairs of each apart', async () => {
    useBranch.setState({ branchId: null })
    show(
      [room(1, 'P1', 5, 2)],
      [broken(1, 9, 'P9'), broken(2, 1, 'P1', 2)],
      [
        { id: 1, name: 'Nhà A' },
        { id: 2, name: 'Nhà B' }
      ]
    )
    expect(await screen.findByText('1 chỗ hỏng chưa sửa ở Nhà A')).toBeVisible()
    expect(screen.getByText('1 chỗ hỏng chưa sửa ở Nhà B')).toBeVisible()
    expect(within(screen.getAllByRole('listitem')[0]!).getByText('Nhà B')).toBeVisible()
    expect(vi.mocked(api)).toHaveBeenCalledWith('GET', '/incidents?open=true')
  })

  it('is absent when there is nothing', async () => {
    show([room(1, 'P1', 60)])
    await vi.waitFor(() => expect(api).toHaveBeenCalled())
    expect(screen.queryByText('Cần để ý')).not.toBeInTheDocument()
  })

  it('says when the repairs cannot be read', async () => {
    vi.mocked(api).mockRejectedValue(new Error('Mất mạng'))
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <Attention rooms={[]} />
      </QueryClientProvider>
    )
    expect(await screen.findByRole('alert')).toHaveTextContent('Mất mạng')
    expect(screen.getByRole('button', { name: 'Thử lại' })).toBeVisible()
  })
})
