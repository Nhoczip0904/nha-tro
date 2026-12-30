import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react'
import { formatMoney, shortDate } from '@/lib/calc'
import { cn } from '@/lib/utils'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { usePhone } from '@/components/media'
import { NOTED_TEXT, StatusBadge } from '@/components/StatusBadge'

export interface ListRow {
  key: string
  roomId: number
  roomName: string
  who: string
  kind: 'owe' | 'paid' | 'todo'
  closing: boolean
  noted?: boolean // still to bill, both readings saved
  toDate: string | null
  amount: number | null // null: not billed yet
}
export type SortKey = 'room' | 'amount' | 'status'
export interface Sort {
  key: SortKey
  dir: 'asc' | 'desc'
}

const Who = ({ r }: { r: ListRow }) => (
  <>
    <span data-testid='list-room' className='font-semibold'>
      {r.roomName}
    </span>{' '}
    <span className='text-muted-foreground [overflow-wrap:anywhere]'>{r.who}</span>
    {r.closing && <StatusBadge kind='closing'>{`Trả phòng${r.toDate ? ` ${shortDate(r.toDate)}` : ''}`}</StatusBadge>}
  </>
)
const Status = ({ r }: { r: ListRow }) => <StatusBadge kind={r.kind} text={r.noted ? NOTED_TEXT : undefined} />
const Amount = ({ r }: { r: ListRow }) =>
  r.amount == null ? <span className='text-muted-foreground'>—</span> : <>{formatMoney(r.amount)}</>

function SortHead({
  label,
  k,
  sort,
  onSort,
  className
}: {
  label: string
  k: SortKey
  sort: Sort
  onSort: (k: SortKey) => void
  className?: string
}) {
  const on = sort.key === k
  const Arrow = !on ? ChevronsUpDown : sort.dir === 'asc' ? ArrowUp : ArrowDown
  return (
    <TableHead className={className} aria-sort={on ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button
        type='button'
        className='-mx-2 inline-flex min-h-10 items-center gap-1 rounded-md px-2 font-medium hover:bg-muted'
        onClick={() => onSort(k)}
      >
        {label}
        <Arrow className={cn('size-3.5', !on && 'opacity-50')} aria-hidden='true' />
      </button>
    </TableHead>
  )
}

// The month's rows as a table, or as cards on a phone. A tap on a row opens that room's panel.
export function InvoiceTable({
  rows,
  sort,
  onSort,
  onPick
}: {
  rows: ListRow[]
  sort: Sort
  onSort: (k: SortKey) => void
  onPick: (roomId: number) => void
}) {
  const phone = usePhone()
  if (phone) {
    return (
      <ul className='grid gap-2'>
        {rows.map((r) => (
          <li key={r.key}>
            <button
              type='button'
              className='flex min-h-14 w-full items-center justify-between gap-3 rounded-xl border bg-card px-4 py-2 text-left'
              onClick={() => onPick(r.roomId)}
            >
              <span className='grid min-w-0 gap-1'>
                <span className='flex flex-wrap items-center gap-2'>
                  <Who r={r} />
                </span>
                <span>
                  <Status r={r} />
                </span>
              </span>
              <strong className='shrink-0 tabular-nums'>
                <Amount r={r} />
              </strong>
            </button>
          </li>
        ))}
      </ul>
    )
  }
  return (
    <div className='rounded-xl border bg-card'>
      <Table>
        <TableHeader>
          <TableRow>
            <SortHead label='Phòng' k='room' sort={sort} onSort={onSort} />
            <SortHead label='Trạng thái' k='status' sort={sort} onSort={onSort} />
            <SortHead label='Số tiền' k='amount' sort={sort} onSort={onSort} className='text-right' />
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.map((r) => (
            <TableRow key={r.key}>
              <TableCell>
                <button
                  type='button'
                  className='flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1 text-left'
                  onClick={() => onPick(r.roomId)}
                >
                  <Who r={r} />
                </button>
              </TableCell>
              <TableCell>
                <Status r={r} />
              </TableCell>
              <TableCell className='text-right font-semibold tabular-nums'>
                <Amount r={r} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  )
}
