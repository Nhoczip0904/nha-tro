import type { QueryClient } from '@tanstack/react-query'
import { toast as sonner } from 'sonner'
import { api, ApiError } from '@/lib/api'
import { toast } from '@/components/Toast'

export const debtsKey = (branchId: number | null) => ['debts', branchId] as const

// A money change reaches many screens (debts, stats, months, rooms, history): read everything on screen again.
export const refreshMoney = (client: QueryClient) => client.invalidateQueries()

// Sends a change of money and refreshes. A refusal refreshes too, the data was probably stale. A lost connection does not:
// the refetch would fail and replace the screen, and with it the open form and its batchId.
export async function sendMoney<T>(client: QueryClient, send: () => Promise<T>) {
  try {
    const res = await send()
    await refreshMoney(client)
    return res
  } catch (e) {
    if (e instanceof ApiError) void refreshMoney(client)
    throw e
  }
}

// "Hoàn tác" after collecting: removes that collection only, never an earlier one.
export async function undoBatch(client: QueryClient, batchId: string, roomName: string) {
  try {
    await sendMoney(client, () => api('DELETE', `/payments/${batchId}`))
    toast(`Đã hoàn tác lần thu của phòng ${roomName}.`)
  } catch (e) {
    sonner.error(`Phòng ${roomName}: ${(e as Error).message}`, { duration: 5000 })
  }
}
