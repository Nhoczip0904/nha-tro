import { useId } from 'react'
import { useBranch, type Branch } from '@/lib/branch-store'
import { formatMoney } from '@/lib/calc'
import { toneClass } from '@/features/branches/colors'
import { usePhone } from '@/components/media'
import { Card } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableFooter, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { cn } from '@/lib/utils'
import { Figures } from './Figures'
import { ItemsTable } from './ItemsTable'
import type { CashBranch, CashflowData } from './types'

const TITLE = 'Lãi từng chi nhánh'
const IN = 'var(--bar)'
const OUT = 'var(--spent)'

const profitClass = (n: number) => (n < 0 ? 'text-owe-text' : 'text-brand-700 dark:text-primary')

function Legend() {
  return (
    <span className='flex gap-4'>
      {[
        ['Đã thu', IN],
        ['Đã chi', OUT]
      ].map(([label, color]) => (
        <span key={label} className='flex items-center gap-1.5'>
          <span aria-hidden='true' className='size-3 rounded-[3px]' style={{ background: color }} />
          {label}
        </span>
      ))}
    </span>
  )
}

// Decoration: the numbers are written next to it.
function Bars({ line, max }: { line: CashBranch; max: number }) {
  return (
    <div aria-hidden='true' className='grid min-w-24 gap-0.5'>
      <div className='h-2 rounded-r-sm' style={{ width: `${(line.collected / max) * 100}%`, background: IN }} />
      <div className='h-2 rounded-r-sm' style={{ width: `${(line.spent / max) * 100}%`, background: OUT }} />
    </div>
  )
}

function Name({ line, branches }: { line: CashBranch; branches: Branch[] }) {
  const enter = useBranch((s) => s.enter)
  const color = branches.find((b) => b.id === line.id)?.color ?? 'gray'
  return (
    <div className='flex items-start gap-2.5'>
      <span
        aria-hidden='true'
        className={cn(toneClass(color), 'mt-3.5 size-4 shrink-0 rounded-sm border border-(--tone-ink)/30 bg-(--tone)')}
      />
      <div className='min-w-0'>
        <button
          type='button'
          className='flex min-h-11 min-w-11 items-center rounded-sm text-left font-semibold whitespace-normal text-brand-700 underline underline-offset-2 outline-none [overflow-wrap:anywhere] focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:text-primary'
          onClick={() => enter(line.id)}
        >
          {line.name}
        </button>
        {line.powerMissing && (
          <p className='text-xs whitespace-normal text-amber-800 dark:text-amber-300'>Chưa có tiền điện tháng này</p>
        )}
      </div>
    </div>
  )
}

type Sums = Pick<CashBranch, 'collected' | 'spent' | 'profit'>

function Amounts({ collected, spent, profit }: Sums) {
  return (
    <dl className='grid grid-cols-[1fr_auto] gap-x-3 text-sm tabular-nums'>
      <dt className='text-muted-foreground'>Đã thu</dt>
      <dd className='text-right'>{formatMoney(collected)}</dd>
      <dt className='text-muted-foreground'>Đã chi</dt>
      <dd className='text-right'>{formatMoney(spent)}</dd>
      <dt className='text-muted-foreground'>Lãi</dt>
      <dd className={cn('text-right text-base font-bold', profitClass(profit))}>{formatMoney(profit)}</dd>
    </dl>
  )
}

export function AllBranches({
  data,
  branches,
  refresh
}: {
  data: CashflowData
  branches: Branch[]
  refresh: () => Promise<CashflowData | undefined>
}) {
  const phone = usePhone()
  const sharedTitle = useId()
  const lines = data.branches ?? []
  const max = Math.max(1, ...lines.flatMap((l) => [l.collected, l.spent]))
  const sum = (key: keyof Sums) => lines.reduce((a, l) => a + l[key], 0)
  const total = { collected: sum('collected'), spent: sum('spent'), profit: sum('profit') }
  const totalLabel = `Cộng ${lines.length} chi nhánh`
  return (
    <>
      <Figures data={data} />
      <Card className='gap-0 overflow-hidden py-0'>
        {phone ? (
          <>
            <div className='border-b px-3 py-3 text-sm font-medium text-muted-foreground'>
              <Legend />
            </div>
            <ul aria-label={TITLE} className='m-0 list-none divide-y p-0'>
              {lines.map((l) => (
                <li key={l.id} className='grid gap-2 px-3 py-3'>
                  <Name line={l} branches={branches} />
                  <Bars line={l} max={max} />
                  <Amounts {...l} />
                </li>
              ))}
              <li className='grid gap-2 bg-muted/50 px-3 py-3'>
                <p className='text-sm font-semibold'>{totalLabel}</p>
                <Amounts {...total} />
              </li>
            </ul>
          </>
        ) : (
          <Table aria-label={TITLE} className='tabular-nums'>
            <TableHeader>
              <TableRow>
                <TableHead className='px-4'>Chi nhánh</TableHead>
                <TableHead className='w-1/3'>
                  <Legend />
                </TableHead>
                <TableHead className='text-right'>Đã thu</TableHead>
                <TableHead className='text-right'>Đã chi</TableHead>
                <TableHead className='px-4 text-right'>Lãi</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {lines.map((l) => (
                <TableRow key={l.id}>
                  <th scope='row' className='px-4 py-2 text-left font-normal'>
                    <Name line={l} branches={branches} />
                  </th>
                  <TableCell>
                    <Bars line={l} max={max} />
                  </TableCell>
                  <TableCell className='text-right'>{formatMoney(l.collected)}</TableCell>
                  <TableCell className='text-right'>{formatMoney(l.spent)}</TableCell>
                  <TableCell className={cn('px-4 text-right text-base font-bold', profitClass(l.profit))}>
                    {formatMoney(l.profit)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
            <TableFooter>
              <TableRow>
                <th scope='row' className='px-4 py-3 text-left font-semibold'>
                  {totalLabel}
                </th>
                <TableCell />
                <TableCell className='text-right'>{formatMoney(total.collected)}</TableCell>
                <TableCell className='text-right'>{formatMoney(total.spent)}</TableCell>
                <TableCell className={cn('px-4 text-right font-bold', total.profit < 0 && 'text-owe-text')}>
                  {formatMoney(total.profit)}
                </TableCell>
              </TableRow>
            </TableFooter>
          </Table>
        )}
      </Card>
      <section aria-labelledby={sharedTitle} className='grid gap-3'>
        <div>
          <h2 id={sharedTitle} className='text-base font-semibold'>
            Chi chung
          </h2>
          <p className='text-sm text-muted-foreground'>Khoản dùng cho nhiều chi nhánh, chỉ trừ vào lãi tổng.</p>
        </div>
        {data.items.length ? (
          <ItemsTable items={data.items} month={data.month} branches={branches} refresh={refresh} />
        ) : (
          <p className='text-sm text-muted-foreground'>Chưa có khoản chi chung nào.</p>
        )}
      </section>
    </>
  )
}
