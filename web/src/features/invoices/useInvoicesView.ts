import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { useConcreteBranch } from '@/lib/branch-store'
import { useMonth } from '@/lib/month-store'
import type { BillRoom, FeeType, Invoice, MonthData, PendingBill, Prices } from './types'

// One branch per screen: the key carries it, so a branch's invoices, prices and fee types are never shown under another.
export const invoicesKey = (month: string, branchId: number) => ['invoices-page', month, branchId] as const

export const load = async (month: string, branchId: number): Promise<MonthData> => {
  const [settings, data, types, rooms] = await Promise.all([
    api<Prices>('GET', `/settings?branchId=${branchId}`),
    api<{ invoices: Invoice[]; pending: PendingBill[] }>('GET', `/invoices?month=${month}&branchId=${branchId}`),
    api<FeeType[]>('GET', `/fees?branchId=${branchId}`),
    api<BillRoom[]>('GET', `/rooms?branchId=${branchId}`)
  ])
  return { settings, ...data, types: { [branchId]: types }, rooms }
}

// The month on screen and its data, shared by the map and the list tab.
// reload(selector): refetch, then focus the first match unless the user is typing in a field of the page.
export function useInvoicesView() {
  const month = useMonth((s) => s.month)
  const branchId = useConcreteBranch()
  const q = useQuery({
    queryKey: invoicesKey(month, branchId),
    queryFn: () => load(month, branchId),
    enabled: branchId > 0
  })
  const client = useQueryClient()
  const reload = async (focus = '') => {
    // Every write that ends here can change whether a repair is billed, and the electricity charged.
    void client.invalidateQueries({ queryKey: ['incidents'] })
    void client.invalidateQueries({ queryKey: ['power-bill'] })
    const r = await q.refetch()
    if (r.isError || !focus) return
    await new Promise((resolve) => setTimeout(resolve)) // after the redraw
    if (document.activeElement?.matches('input[data-k]')) return
    document.querySelector<HTMLElement>(focus)?.focus()
  }
  return { month, branchId, q, data: q.data, reload }
}
