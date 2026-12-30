import { useEffect, useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { api, ApiError } from '@/lib/api'
import {
  byMeter,
  formatDate,
  formatInt,
  formatMoney,
  formatMonth,
  owedOf,
  shortDate,
  today,
  waterWords,
  yearRows,
  yearSummary,
  type UsageInvoice
} from '@/lib/calc'
import { Icon } from '@/lib/icons'
import { Page } from '@/app/Page'
import { BarChart } from '@/components/BarChart'
import { BillBlocks, type BillInvoice } from '@/components/Bill'
import { Fold } from '@/components/Fold'
import { ErrorBox, useAction } from '@/components/forms'
import { useDrop } from '@/components/drop'
import { StatusBadge } from '@/components/StatusBadge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Table as UiTable, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { usePhone } from '@/components/media'
import { cn } from '@/lib/utils'
import { Load } from '@/components/Load'
import { openStayForm, type Stay } from './StayForm'

type HistInvoice = BillInvoice &
  UsageInvoice & { id: number; tenantName: string; closing: boolean; toDate: string | null; paidAt: string | null }
interface History {
  roomId: number
  roomName: string
  year: number
  firstYear: number | null
  lastYear: number | null
  invoices: HistInvoice[]
  stays: Stay[]
}

const load = (roomId: number, year: number | null) =>
  api<History>('GET', `/rooms/${roomId}/history${year ? `?year=${year}` : ''}`)

const BackLink = () => (
  <Button asChild variant='ghost' size='sm' className='back -ml-2 h-10 w-fit'>
    <a href='#/phong'>
      <Icon name='left' size={16} />
      Phòng
    </a>
  </Button>
)

function Summary({ invoices }: { invoices: HistInvoice[] }) {
  const s = yearSummary(invoices)
  const stat = (name: 'bolt' | 'drop' | 'wallet', label: string, value: React.ReactNode, sub?: React.ReactNode) => (
    <Card className='stat gap-1 px-5 py-4'>
      <p className='stat-label flex items-center gap-1.5 text-sm text-muted-foreground'>
        <Icon name={name} />
        {label}
      </p>
      <p className='stat-value text-2xl font-bold tabular-nums'>{value}</p>
      {sub}
    </Card>
  )
  return (
    <section className='hist-sum grid gap-3 sm:grid-cols-3' aria-label='Tổng cả năm'>
      {stat(
        'bolt',
        'Điện',
        `${formatInt(s.electric)} kWh`,
        <p className='hint text-sm text-muted-foreground'>{`TB ${formatInt(s.avgElectric)}/tháng`}</p>
      )}
      {stat(
        'drop',
        'Nước',
        `${formatInt(s.water)} m³`,
        <p className='hint text-sm text-muted-foreground'>{`TB ${formatInt(s.avgWater)}/tháng`}</p>
      )}
      {stat(
        'wallet',
        'Tổng tiền',
        <strong className='sum text-brand-700 dark:text-brand-50'>{formatMoney(s.total)}</strong>,
        s.owed > 0 && <p className='state owe text-sm font-medium text-owe-text'>{`Còn nợ ${formatMoney(s.owed)}`}</p>
      )}
    </section>
  )
}

function Charts({ year, invoices }: { year: number; invoices: HistInvoice[] }) {
  const rows = yearRows(year, invoices)
  const one = (title: string, key: 'electric' | 'water', unit: string) => (
    <BarChart
      title={`${title} (${unit})`}
      height={130}
      rows={rows}
      tick={formatInt}
      tip={(v) => (v == null ? 'chưa có hóa đơn' : `${formatInt(v)} ${unit}`)}
      empty='Chưa có dữ liệu trong năm này.'
      series={[{ key, label: title, color: 'var(--bar-2)' }]}
    />
  )
  return (
    <div className='charts two grid gap-3 md:grid-cols-2'>
      {one('Điện', 'electric', 'kWh')}
      {one('Nước', 'water', 'm³')}
    </div>
  )
}

const owner = (i: HistInvoice) => (
  <>
    {i.tenantName}
    {i.closing && i.toDate && (
      <span className='hint text-muted-foreground'>{` · Trả phòng ${shortDate(i.toDate)}`}</span>
    )}
  </>
)
const usage = (i: HistInvoice) => [
  `${formatInt(i.newElectric - i.oldElectric)} kWh`,
  byMeter(i.waterMode) ? `${formatInt(i.newWater - i.oldWater)} m³` : waterWords(i.waterMode, i.waterPeople)
]
const state = (i: HistInvoice) => (i.paidAt ? <StatusBadge kind='paid' /> : <StatusBadge kind='owe' />)
// Under the total of a partly paid bill: what is left to collect.
const rest = (i: HistInvoice) =>
  !i.paidAt &&
  i.paid > 0 && <span className='block text-xs font-medium text-owe-text'>{`còn ${formatMoney(owedOf(i))}`}</span>

function InvoiceRow({ i, opened }: { i: HistInvoice; opened: Set<string | number> }) {
  const drop = useDrop(`h${i.id}`, opened)
  const open = drop.button['aria-expanded']
  const [kwh, m3] = usage(i)
  return (
    <>
      <TableRow>
        <TableCell>
          <Button variant='ghost' size='sm' className='-ml-2 h-10 font-semibold' {...drop.button}>
            {formatMonth(i.month)}
            {open ? <ChevronUp aria-hidden='true' /> : <ChevronDown aria-hidden='true' />}
          </Button>
        </TableCell>
        <TableCell className='name'>{owner(i)}</TableCell>
        <TableCell className='tabular-nums'>{kwh}</TableCell>
        <TableCell className='tabular-nums'>{m3}</TableCell>
        <TableCell>{state(i)}</TableCell>
        <TableCell className={cn('sum text-right font-semibold tabular-nums', !i.paidAt && 'owe')}>
          {formatMoney(i.total)}
          {rest(i)}
        </TableCell>
      </TableRow>
      <TableRow id={drop.panel.id} hidden={drop.panel.hidden} className='hover:bg-transparent'>
        <TableCell colSpan={6} className='bg-muted/30 p-4 whitespace-normal'>
          <div className='charges grid gap-3 md:grid-cols-2'>
            <BillBlocks inv={i} />
          </div>
        </TableCell>
      </TableRow>
    </>
  )
}

function Invoices({ invoices, opened }: { invoices: HistInvoice[]; opened: Set<string | number> }) {
  const phone = usePhone()
  if (!invoices.length) return <p className='empty text-muted-foreground'>Năm này chưa có hóa đơn nào.</p>
  const rows = [...invoices].sort((a, b) => b.month.localeCompare(a.month) || b.id - a.id)
  return (
    <section className='grid gap-2'>
      <div className='list-head flex items-baseline gap-2'>
        <h2 className='text-base font-semibold'>Từng tháng</h2>
        <p className='sub text-sm text-muted-foreground'>{`${rows.length} hóa đơn`}</p>
      </div>
      {phone ? (
        <ul className='sheet hist grid gap-2'>
          {rows.map((i) => (
            <li key={i.id}>
              <Fold
                id={`h${i.id}`}
                opened={opened}
                head={
                  <>
                    <h3 className='font-semibold'>{formatMonth(i.month)}</h3>
                    <span className='name min-w-0 flex-1 text-sm'>{owner(i)}</span>
                    <span className='grid justify-items-end gap-1'>
                      {state(i)}
                      <strong className={cn('sum tabular-nums', !i.paidAt && 'owe')}>{formatMoney(i.total)}</strong>
                      {rest(i)}
                    </span>
                  </>
                }
              >
                <div className='charges grid gap-3'>
                  <BillBlocks inv={i} />
                </div>
              </Fold>
            </li>
          ))}
        </ul>
      ) : (
        <div className='overflow-hidden rounded-xl border bg-card'>
          <UiTable aria-label='Hóa đơn từng tháng'>
            <TableHeader>
              <TableRow>
                <TableHead>Tháng</TableHead>
                <TableHead>Người thuê</TableHead>
                <TableHead>Điện</TableHead>
                <TableHead>Nước</TableHead>
                <TableHead>Trạng thái</TableHead>
                <TableHead className='text-right'>Tổng</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((i) => (
                <InvoiceRow key={i.id} i={i} opened={opened} />
              ))}
            </TableBody>
          </UiTable>
        </div>
      )}
    </section>
  )
}

function Stays({ d, error, reload }: { d: History; error: string; reload: (focus: string) => Promise<void> }) {
  return (
    <section className='grid gap-2'>
      <div className='list-head'>
        <h2 className='text-base font-semibold'>Nhận và trả phòng</h2>
      </div>
      {d.stays.length ? (
        <ul className='sheet divide-y overflow-hidden rounded-xl border bg-card'>
          {d.stays.map((s) => (
            <li className='stay flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3' key={s.id}>
              <strong className='stay-name min-w-24 flex-1'>{s.tenantName}</strong>
              <span className='stay-dates flex flex-wrap gap-x-4 text-sm text-muted-foreground'>
                <span>{`Nhận: ${formatDate(s.movedIn)}`}</span>
                <span>{s.isOpen ? 'Đang ở' : `Trả: ${formatDate(s.movedOut)}`}</span>
              </span>
              <Button
                variant='outline'
                size='sm'
                className='h-10'
                type='button'
                data-k={`stay-${s.id}`}
                onClick={() => openStayForm(s, () => reload(`[data-k="stay-${s.id}"]`))}
              >
                <Icon name='edit' size={16} />
                Sửa ngày
                <span className='sr'>{` ${s.tenantName}`}</span>
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className='empty text-muted-foreground'>Chưa ghi nhận ai.</p>
      )}
      <ErrorBox message={error} />
    </section>
  )
}

function Screen({ d, onYear, onReload }: { d: History; onYear: (n: History) => void; onReload: (n: History) => void }) {
  const root = useRef<HTMLDivElement>(null)
  const opened = useRef(new Set<string | number>()) // open table rows survive a year change or a reload
  const focus = useRef('') // where focus goes when the next data arrives
  const first = useRef(true)
  const page = useAction()
  const stepping = useRef(false) // a double click sends one request
  const [stayErr, setStayErr] = useState('')

  useEffect(() => {
    document.title = `Lịch sử phòng ${d.roomName} · Nhà trọ`
  }, [d.roomName])

  useEffect(() => {
    if (!first.current && !focus.current) return // a background refetch leaves focus alone
    if (first.current && !focus.current) {
      root.current?.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true }) // arriving on the page
    } else {
      const target = root.current?.querySelector<HTMLElement>(focus.current)
      ;(target || root.current?.querySelector<HTMLElement>('.month-label'))?.focus()
    }
    first.current = false
    focus.current = ''
  }, [d])

  const reload = async (sel: string) => {
    try {
      const n = await load(d.roomId, d.year)
      focus.current = sel
      setStayErr('')
      onReload(n)
    } catch (e) {
      setStayErr(`Đã lưu nhưng chưa tải lại được trang. ${(e as Error).message}`)
    }
  }

  const step = (dir: number) => async (ev: React.MouseEvent<HTMLButtonElement>) => {
    const btn = ev.currentTarget
    const key = btn.dataset.k
    if (stepping.current) return
    stepping.current = true
    const n = await page.run(() => load(d.roomId, d.year + dir)).finally(() => (stepping.current = false))
    if (!n) return btn.focus()
    focus.current = `[data-k="${key}"]:not(:disabled)`
    onYear(n)
  }

  const firstYear = d.firstYear
  const has = firstYear != null
  const last = Math.max(d.lastYear ?? 0, Number(today().slice(0, 4)))
  return (
    <div className='view grid gap-4' ref={root}>
      <div className='page-head hist grid gap-2'>
        <BackLink />
        <div className='flex flex-wrap items-center justify-between gap-3'>
          <h1
            tabIndex={-1}
            className='min-w-0 text-2xl font-bold outline-none [overflow-wrap:anywhere]'
          >{`Lịch sử phòng ${d.roomName}`}</h1>
          {has && (
            <div className='monthbar flex items-center gap-1 rounded-lg border bg-card p-1'>
              <Button
                type='button'
                variant='ghost'
                size='icon'
                data-k='prev'
                aria-label='Năm trước'
                disabled={d.year <= (firstYear ?? 0)}
                onClick={step(-1)}
              >
                <Icon name='left' />
              </Button>
              <span className='month-text min-w-20 text-center font-semibold'>
                {'Năm '}
                <output className='month-label outline-none' tabIndex={-1} aria-live='polite'>
                  {d.year}
                </output>
              </span>
              <Button
                type='button'
                variant='ghost'
                size='icon'
                data-k='next'
                aria-label='Năm sau'
                disabled={d.year >= last}
                onClick={step(1)}
              >
                <Icon name='right' />
              </Button>
            </div>
          )}
        </div>
      </div>
      <div className='stack grid gap-5'>
        <ErrorBox message={page.error} />
        {has ? (
          <>
            <Summary invoices={d.invoices} />
            <Charts year={d.year} invoices={d.invoices} />
            <Invoices invoices={d.invoices} opened={opened.current} />
          </>
        ) : (
          <p className='empty rounded-xl border border-dashed bg-card p-8 text-center text-muted-foreground'>
            Phòng chưa có hóa đơn nào. Lập hóa đơn thì điện nước từng tháng sẽ hiện ở đây.
          </p>
        )}
        <Stays d={d} error={stayErr} reload={reload} />
      </div>
    </div>
  )
}

export function HistoryPage({ roomId }: { roomId: number }) {
  const qc = useQueryClient()
  const [year, setYear] = useState<number | null>(null) // null: the server picks the latest year
  const key = ['room-history', roomId, year]
  const query = useQuery({ queryKey: key, queryFn: () => load(roomId, year) })

  if (query.error instanceof ApiError && query.error.status === 404) {
    return (
      <Page title='Lịch sử phòng' right={<BackLink />}>
        <ErrorBox message={query.error.message} />
      </Page>
    )
  }
  if (!query.data) {
    return (
      <Page title='Lịch sử phòng'>
        <Load query={query}>{() => null}</Load>
      </Page>
    )
  }
  return (
    <Screen
      d={query.data}
      onReload={(n) => qc.setQueryData(key, n)}
      onYear={(n) => {
        qc.setQueryData(['room-history', roomId, n.year], n)
        setYear(n.year)
      }}
    />
  )
}
