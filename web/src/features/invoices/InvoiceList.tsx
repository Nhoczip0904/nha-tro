import { useMemo, useRef, useState } from 'react'
import { Search } from 'lucide-react'
import { isNoted, matchesSearch, owedOf } from '@/lib/calc'
import { useShortcut } from '@/app/shortcuts'
import { Input } from '@/components/ui/input'
import { FilterChips } from '@/components/ui/tabs'
import { InvoiceTable, type ListRow, type Sort, type SortKey } from './InvoiceTable'
import type { MonthData } from './types'

export type Filter = 'all' | 'owe' | 'paid' | 'todo' | 'closing'
const FILTERS: [Filter, string, (r: ListRow) => boolean][] = [
  ['all', 'Tất cả', () => true],
  ['owe', 'Chưa thu', (r) => r.kind === 'owe'],
  ['paid', 'Đã thu', (r) => r.kind === 'paid'],
  ['todo', 'Chưa lập', (r) => r.kind === 'todo'],
  ['closing', 'Trả phòng', (r) => r.closing]
]
const ORDER = { owe: 0, todo: 1, paid: 2 }
const natural = (a: string, b: string) => a.localeCompare(b, 'vi', { numeric: true })

export interface ListView {
  filter: Filter
  setFilter: (f: Filter) => void
  q: string
  setQ: (q: string) => void
  sort: Sort
  setSort: (updater: (s: Sort) => Sort) => void
}
// Lives in the page, not the tab: switching to the map and back keeps the filter, the search and the sort.
export function useListView(): ListView {
  const [filter, setFilter] = useState<Filter>('all')
  const [q, setQ] = useState('')
  const [sort, setSort] = useState<Sort>({ key: 'room', dir: 'asc' })
  return { filter, setFilter, q, setQ, sort, setSort }
}

// Every invoice of the month plus every room still to bill, with filter, sort and search.
export function InvoiceList({
  data,
  view: { filter, setFilter, q, setQ, sort, setSort },
  onPick
}: {
  data: MonthData
  view: ListView
  onPick: (roomId: number) => void
}) {
  const search = useRef<HTMLInputElement>(null)
  useShortcut('/', () => search.current?.focus())

  const all = useMemo<ListRow[]>(
    () => [
      ...data.invoices.map((i) => ({
        key: `i${i.id}`,
        roomId: i.roomId,
        roomName: i.roomName,
        who: i.tenantName,
        kind: i.paidAt ? ('paid' as const) : ('owe' as const),
        closing: i.closing,
        toDate: i.toDate,
        amount: i.paidAt ? i.total : owedOf(i) // what is still to collect
      })),
      ...data.pending.map((p) => ({
        key: `p${p.roomId}`,
        roomId: p.roomId,
        roomName: p.roomName,
        who: p.tenantName,
        kind: 'todo' as const,
        noted: isNoted(p),
        closing: false,
        toDate: null,
        amount: null
      }))
    ],
    [data]
  )
  const shown = useMemo(() => {
    const test = FILTERS.find(([k]) => k === filter)![2]
    const sign = sort.dir === 'asc' ? 1 : -1
    const by = (a: ListRow, b: ListRow) =>
      sort.key === 'amount'
        ? (a.amount ?? -1) - (b.amount ?? -1)
        : sort.key === 'status'
          ? ORDER[a.kind] - ORDER[b.kind]
          : natural(a.roomName, b.roomName)
    return all
      .filter((r) => test(r) && (!q.trim() || matchesSearch(q, r.roomName, r.who)))
      .sort((a, b) => sign * by(a, b) || natural(a.roomName, b.roomName) || a.key.localeCompare(b.key))
  }, [all, filter, q, sort])

  const onSort = (key: SortKey) => setSort((s) => ({ key, dir: s.key === key && s.dir === 'asc' ? 'desc' : 'asc' }))

  return (
    <div className='grid gap-4'>
      <div className='flex flex-wrap items-center justify-between gap-3'>
        <FilterChips
          label='Trạng thái hóa đơn'
          items={FILTERS.map(([k, label, test]) => [k, label, all.filter(test).length])}
          value={filter}
          onChange={setFilter}
        />
        <div className='relative w-full sm:w-64'>
          <Search
            className='pointer-events-none absolute top-3 left-3 size-4 text-muted-foreground'
            aria-hidden='true'
          />
          <Input
            ref={search}
            data-k='list-search'
            type='search'
            aria-label='Tìm phòng hoặc người thuê'
            placeholder='Tìm phòng, người thuê  /'
            className='pl-9'
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
      </div>
      {shown.length ? (
        <InvoiceTable rows={shown} sort={sort} onSort={onSort} onPick={onPick} />
      ) : (
        <p className='rounded-xl border border-dashed bg-card p-6 text-sm text-muted-foreground'>
          Không có phòng nào khớp bộ lọc hoặc từ khóa.
        </p>
      )}
    </div>
  )
}
