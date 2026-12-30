import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { api } from '@/lib/api'
import { ImportPreview, type ImportRow } from './ImportPreview'

vi.mock('@/lib/api', async (orig) => ({ ...(await orig<typeof import('@/lib/api')>()), api: vi.fn() }))
const mockApi = vi.mocked(api)

const row = (roomId: number, extra: Partial<ImportRow>): ImportRow => ({
  roomId,
  roomName: `P${roomId}`,
  tenantName: 'An',
  note: null,
  error: null,
  status: 'ok',
  total: 1_000_000,
  oldElectric: 100,
  oldWater: 20,
  newElectric: 110,
  newWater: null,
  fees: [],
  rent: 900_000,
  monthlyFees: 0,
  days: 31,
  previous: { electric: 10, water: 1, days: 31 },
  ...extra
})

it('shows words for water without a meter and sends the empty readings back', async () => {
  mockApi.mockResolvedValue({ count: 3, total: 3_000_000 })
  const rows = [
    row(1, { waterMode: 'person', waterPeople: 2 }),
    row(2, { waterMode: 'room' }),
    row(3, { waterMode: 'none' }),
    row(4, { newWater: 25 })
  ]
  render(
    <ImportPreview
      file={{ name: 'a.xlsx', blob: new Blob() }}
      rows={rows}
      month='2026-12'
      branchId={1}
      onCancel={() => {}}
      onDone={async () => {}}
      onReplace={() => {}}
    />
  )
  for (const words of ['2 người', 'Cố định', 'Không thu riêng', '5 m³']) {
    expect(screen.getByText(new RegExp(`^10 kWh · ${words}`))).toBeInTheDocument()
  }
  // 5 m³ is under the floor for a warning, and a missing reading never warns
  expect(screen.queryByText(/tháng trước/)).toBeNull()
  await userEvent.click(screen.getByText('P1'))
  expect(screen.getByText('2 người', { selector: 'dd' })).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Lập 4 hóa đơn' }))
  await waitFor(() => expect(mockApi).toHaveBeenCalled())
  const body = mockApi.mock.calls[0][2] as { rows: { newWater: number | null }[] }
  expect(body.rows.map((r) => r.newWater)).toEqual([null, null, null, 25])
})
