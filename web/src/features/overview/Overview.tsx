import { useId, useRef, type MouseEvent, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Check, ChevronDown } from 'lucide-react'
import { tileClass } from '@/components/StatusBadge'
import { TileFace } from '@/components/TileFace'
import { useNavigate } from '@tanstack/react-router'
import { Attention } from '@/features/care/Attention'
import { Page } from '@/app/Page'
import { BarChart } from '@/components/BarChart'
import { Load } from '@/components/Load'
import { MonthBar } from '@/components/MonthBar'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { cn } from '@/lib/utils'
import { api } from '@/lib/api'
import {
  addMonth,
  formatCompactMoney,
  formatInt,
  formatMoney,
  formatMonth,
  isNoted,
  roomStates,
  type PendingRoom,
  type RoomInfo,
  type RoomState,
  type StateInvoice
} from '@/lib/calc'
import { useMonth } from '@/lib/month-store'
import { branchQuery, useBranch, useBranches, type Branch } from '@/lib/branch-store'
import { changePct, collectedPct } from './report'
import { DebtRows } from './DebtList'
import type { Debt } from '@/features/invoices/types'
import type { CashflowData, CashPoint } from '@/features/cashflow/types'

interface Point {
  month: string
  collected: number
  outstanding: number
  electricUsage: number
  waterUsage: number
  branches?: Part[] // the same month per branch, in branch order
}
interface Part {
  id: number
  collected: number
  outstanding: number
  electricUsage: number
  waterUsage: number
}
interface Stats {
  collected: number
  outstanding: number
  series: Point[]
}
// "Tất cả": one line of numbers per branch (GET /stats/branches).
interface BranchStat {
  id: number
  name: string
  rooms: number
  vacant: number
  paid: number
  owed: number
  pending: number
}
interface Invoices {
  invoices: StateInvoice[]
  pending: PendingRoom[]
}

const C = { collected: 'var(--bar)', outstanding: 'var(--owe)', usage: 'var(--bar-2)', spent: 'var(--spent)' }

// A link that first picks the room's branch (only needed under "Tất cả") and the room for the target screen.
function GoTo({
  href,
  room,
  branchId,
  className,
  children
}: {
  href: string
  room?: number
  branchId?: number
  className?: string
  children: ReactNode
}) {
  const setRoom = useMonth((s) => s.setRoom)
  const enter = useBranch((s) => s.enter)
  const click = (e: MouseEvent) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return
    if (branchId != null && useBranch.getState().branchId === null) enter(branchId)
    if (room != null) setRoom(room)
  }
  return (
    <a href={href} className={className} onClick={click}>
      {children}
    </a>
  )
}

const ROW = 'flex min-h-11 items-center gap-3 border-t py-1.5 first:border-t-0'
const GO =
  'inline-flex h-11 shrink-0 items-center rounded-md border bg-card px-3 text-sm font-medium outline-none hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50'
// One colour per branch, in branch order: the cards' swatch and the charts' bars.
// Not the red of "Còn nợ": a branch colour must not read as debt.
const BRANCH_COLORS = ['var(--bar)', '#5b8fd1', '#a87bd0', '#c08a2e', '#6aa84f', '#8a7a5c']
const colorOf = (i: number) => BRANCH_COLORS[i % BRANCH_COLORS.length]

const scrollTo = (id: string) =>
  document.getElementById(id)?.scrollIntoView({
    behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
    block: 'start'
  })

// What needs doing now: everyone who owes, from any month, and per branch the rooms of this month not billed yet.
function Todo({
  debts,
  pending,
  rooms,
  branches
}: {
  debts: Debt[]
  pending: PendingRoom[]
  rooms: RoomInfo[]
  branches?: Branch[]
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  const branchOf = (roomId: number) => rooms.find((r) => r.id === roomId)?.branchId
  const groups = branches
    ? branches
        .map((b) => ({
          id: b.id as number | undefined,
          name: b.name,
          list: pending.filter((p) => branchOf(p.roomId) === b.id)
        }))
        .filter((g) => g.list.length > 0)
    : pending.length
      ? [{ id: undefined, name: undefined as string | undefined, list: pending }]
      : []
  return (
    <Card id='tq-viec' className='todo scroll-mt-20 gap-2 p-4 sm:p-5 lg:self-stretch'>
      <div className='flex flex-wrap items-baseline justify-between gap-x-3'>
        <h2 ref={heading} tabIndex={-1} className='text-base font-semibold outline-none'>
          Còn nợ, tính mọi tháng
        </h2>
        {debts.length > 0 && (
          <p className='font-semibold text-owe-text tabular-nums'>
            {formatMoney(debts.reduce((a, d) => a + d.total, 0))}
          </p>
        )}
      </div>
      {debts.length || groups.length ? (
        <ul className='m-0 grid list-none p-0'>
          <DebtRows
            debts={debts}
            branches={branches}
            rowClass={ROW}
            linkClass={GO}
            onDone={() => heading.current?.focus()}
          />
          {groups.map((g) => (
            <li key={g.id ?? 0} className={ROW}>
              <span aria-hidden='true' className='size-2.5 shrink-0 rounded-full bg-[#3A6FB8] dark:bg-[#6FA6EE]' />
              <span className='min-w-0 flex-1'>
                {`${formatInt(g.list.length)} phòng chưa lập hóa đơn`}
                {g.name && <span className='text-muted-foreground'>{` ở ${g.name}`}</span>}
                <span className='block text-sm text-muted-foreground'>{g.list.map((p) => p.roomName).join(', ')}</span>
              </span>
              <GoTo href='#/hoa-don' branchId={g.id} className={GO}>
                {g.name && (
                  <>
                    <span className='sr-only'>{`${g.name}:`}</span>{' '}
                  </>
                )}
                {g.list.every(isNoted) ? 'Lập hóa đơn' : 'Nhập số'}
              </GoTo>
            </li>
          ))}
        </ul>
      ) : (
        <p className='hint m-auto py-4 text-sm text-muted-foreground'>Không có việc nào cần làm.</p>
      )}
    </Card>
  )
}

interface Group {
  id?: number
  name?: string
  color?: string
  rooms: RoomInfo[]
  stat?: BranchStat
}
const TILE_LINK =
  'flex h-full min-h-13 min-w-0 flex-col items-center justify-center gap-1 rounded-[10px] border px-1 py-1 text-center leading-none outline-none hover:brightness-95 focus-visible:ring-[3px] focus-visible:ring-ring/50'

// Above these counts the paid rooms fold into one line: two desktop rows for one branch, one row in a
// branch card under "Tất cả", so the cards stay short enough to compare.
const FOLD_ABOVE = 16
const FOLD_ABOVE_CARD = 5

// One tile per active room: vacant first, then not billed, unpaid, paid.
function tilesOf(rooms: RoomInfo[], states: RoomState[]) {
  const byId = new Map(states.map((s) => [s.id, s]))
  return rooms
    .filter((r) => r.isActive)
    .map((r) => {
      const found = byId.get(r.id)!
      const vacant = !r.tenantName
      // A vacant room keeps only its debt: a paid closing invoice does not make it anything but vacant.
      const room = vacant && found.state !== 'owe' ? { ...found, state: 'vacant' as const, who: null } : found
      const rank = vacant ? 0 : room.state === 'owe' ? 2 : room.state === 'paid' ? 3 : 1
      return { room, vacant, rank }
    })
    .sort((a, b) => a.rank - b.rank || a.room.name.localeCompare(b.room.name, 'vi', { numeric: true }))
}

function RoomGroup({ g, states, narrow }: { g: Group; states: RoomState[]; narrow: boolean }) {
  const enter = useBranch((s) => s.enter)
  const tiles = tilesOf(g.rooms, states)
  const count = (f: (t: (typeof tiles)[number]) => boolean) => tiles.filter(f).length
  const todo = count((t) => t.room.state === 'todo')
  const owe = count((t) => t.room.state === 'owe')
  const counts = [
    { label: 'Trống', n: count((t) => t.vacant) },
    ...(todo ? [{ label: 'Chưa lập', n: todo }] : []),
    { label: 'Chưa thu', n: owe, cls: owe ? 'text-owe-text' : undefined },
    { label: 'Đã thu', n: count((t) => t.room.state === 'paid') }
  ]
  const fold = tiles.length > (g.name ? FOLD_ABOVE_CARD : FOLD_ABOVE)
  const open = fold ? tiles.filter((t) => t.room.state !== 'paid') : tiles
  const folded = fold ? tiles.filter((t) => t.room.state === 'paid') : []
  const grid = (list: typeof tiles, label: string) => (
    <ul
      aria-label={label}
      className={cn(
        'm-0 grid list-none grid-cols-4 gap-2 p-0',
        g.name ? 'lg:grid-cols-5' : 'lg:grid-cols-8',
        narrow && 'xl:grid-cols-4'
      )}
    >
      {list.map(({ room, vacant }) => (
        <li key={room.id} className='min-w-0'>
          <GoTo
            href={room.state === 'vacant' ? '#/phong' : '#/hoa-don'}
            room={room.state === 'vacant' ? undefined : room.id}
            branchId={g.id}
            className={cn(
              TILE_LINK,
              tileClass(room),
              room.state === 'vacant' && 'text-foreground dark:text-foreground'
            )}
          >
            <TileFace room={room} vacant={vacant} full nameClass='max-w-full truncate' />
          </GoTo>
        </li>
      ))}
    </ul>
  )
  return (
    <Card className='branch-card gap-3 p-4'>
      {g.name && (
        <div className='flex items-center gap-2'>
          <span aria-hidden='true' className='size-3 shrink-0 rounded-sm' style={{ background: g.color }} />
          <h3 className='min-w-0 truncate text-base font-semibold'>{g.name}</h3>
          <span className='ml-auto shrink-0 text-sm text-muted-foreground'>{`${formatInt(tiles.length)} phòng`}</span>
        </div>
      )}
      {g.stat && (
        <p className='flex flex-wrap gap-x-4 text-sm text-muted-foreground'>
          <span>
            Đã thu <strong className='text-foreground tabular-nums'>{formatMoney(g.stat.paid)}</strong>
          </span>
          <span>
            Còn nợ{' '}
            <strong className={cn('tabular-nums', g.stat.owed ? 'text-owe-text' : 'text-foreground')}>
              {formatMoney(g.stat.owed)}
            </strong>
          </span>
        </p>
      )}
      {tiles.length ? (
        <>
          <p className='flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground'>
            {counts.map((c) => (
              <span key={c.label} className={c.cls}>
                {`${c.label} `}
                <strong className={cn('tabular-nums', !c.cls && 'text-foreground')}>{formatInt(c.n)}</strong>
              </span>
            ))}
          </p>
          {open.length > 0 && grid(open, g.name ? `Phòng của ${g.name}` : 'Các phòng')}
          {folded.length > 0 && (
            <details className='room-fold group rounded-[10px] bg-muted'>
              <summary className='flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-[10px] px-3 text-sm font-medium outline-none hover:brightness-95 focus-visible:ring-[3px] focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden'>
                <Check aria-hidden='true' className='size-4' />
                <span>{`${formatInt(folded.length)} phòng đã thu`}</span>
                <ChevronDown
                  aria-hidden='true'
                  className='ml-auto size-4 group-open:rotate-180 motion-safe:transition-transform motion-safe:duration-[220ms]'
                />
              </summary>
              <div className='p-2'>{grid(folded, g.name ? `Phòng đã thu của ${g.name}` : 'Phòng đã thu')}</div>
            </details>
          )}
        </>
      ) : (
        <p className='hint text-sm text-muted-foreground'>Chưa có phòng nào.</p>
      )}
      {g.stat && g.id != null && (
        <Button type='button' variant='outline' className='mt-auto h-11' onClick={() => enter(g.id!)}>
          {`Mở ${g.name}`}
        </Button>
      )}
    </Card>
  )
}

// Rooms per branch under "Tất cả" (with that branch's money), else one block for the branch open.
function Rooms({
  rooms,
  states,
  branches,
  cards,
  month
}: {
  rooms: RoomInfo[]
  states: RoomState[]
  branches?: Branch[]
  cards: BranchStat[] | null
  month: string
}) {
  const monthsLabel = `tháng ${formatMonth(month)}`
  const groups: Group[] = branches
    ? branches.map((b, i) => ({
        id: b.id,
        name: b.name,
        color: colorOf(i),
        rooms: rooms.filter((r) => r.branchId === b.id),
        stat: cards?.find((c) => c.id === b.id)
      }))
    : [{ rooms }]
  const narrow = groups.length > 2 // three cards a row on a wide screen, so one tile less in each
  return (
    <section id='tq-phong' className='grid scroll-mt-20 gap-3'>
      <h2 className='text-base font-semibold'>{`${branches ? 'Phòng theo chi nhánh' : 'Phòng'} ${monthsLabel}`}</h2>
      <div className={cn('grid gap-3', branches && 'lg:grid-cols-2', narrow && 'xl:grid-cols-3')}>
        {groups.map((g) => (
          <RoomGroup key={g.id ?? 0} g={g} states={states} narrow={narrow} />
        ))}
      </div>
    </section>
  )
}

const hasData = (series: Point[]) => series.some((p) => p.collected || p.outstanding || p.electricUsage || p.waterUsage)

function useOpenMonth(series: Point[]) {
  const navigate = useNavigate()
  return (i: number) => {
    useMonth.setState({ month: series[i].month, room: null }) // the month opens, not an old room
    void navigate({ to: '/hoa-don' })
  }
}

type Measure = 'due' | 'electricUsage' | 'waterUsage'
const partValue = (p: Part, m: Measure) => (m === 'due' ? p.collected + p.outstanding : p[m])
// Per-branch rows for a stacked chart: { month, b1, b2, … }.
function byBranch(series: Point[], branches: Branch[], m: Measure) {
  const rows = series.map((p) => {
    const row: Record<string, number | string> = { month: p.month }
    for (const b of branches) row[`b${b.id}`] = partValue(p.branches?.find((x) => x.id === b.id) ?? ZERO, m)
    return row as { month: string }
  })
  const parts = branches.map((b, i) => ({
    key: `b${b.id}` as keyof (typeof rows)[number] & string,
    label: b.name,
    color: colorOf(i)
  }))
  return { rows, parts }
}
const ZERO: Part = { id: 0, collected: 0, outstanding: 0, electricUsage: 0, waterUsage: 0 }

function Revenue({ series, cash, branches }: { series: Point[]; cash: CashPoint[]; branches?: Branch[] }) {
  const month = useOpenMonth(series)
  const flow = new Map(cash.map((p) => [p.month, p]))
  const withSpent = <R extends { month: string }>(rows: R[]) =>
    rows.map((r) => ({ ...r, spent: flow.get(r.month)?.spent ?? 0 }))
  const common = {
    title: 'Doanh thu và chi 12 tháng',
    height: 190,
    onSelect: month,
    stacked: true,
    tick: formatCompactMoney,
    tip: formatMoney,
    marker: { key: 'spent' as const, label: 'Đã chi', color: C.spent }
  }
  return (
    <div id='tq-doanh-thu' className='scroll-mt-20'>
      {branches ? (
        <BarChart
          {...common}
          {...(({ rows, parts }) => ({ rows: withSpent(rows), series: parts }))(byBranch(series, branches, 'due'))}
        />
      ) : (
        <BarChart
          {...common}
          // collected as Thu chi counts it, kept deposits too, so the bar less the mark is the profit
          rows={withSpent(series).map((p) => ({ ...p, collected: flow.get(p.month)?.collected ?? p.collected }))}
          series={[
            { key: 'collected', label: 'Đã thu', color: C.collected },
            { key: 'outstanding', label: 'Còn nợ', color: C.outstanding }
          ]}
        />
      )}
    </div>
  )
}

function Usage({ series, branches }: { series: Point[]; branches?: Branch[] }) {
  const month = useOpenMonth(series)
  if (!hasData(series)) return null
  const usage = (title: string, key: 'electricUsage' | 'waterUsage', unit: string) => {
    const common = {
      title: `${title} (${unit})`,
      height: 130,
      onSelect: month,
      tick: formatInt,
      tip: (v: number) => `${formatInt(v)} ${unit}`
    }
    if (!branches) return <BarChart {...common} rows={series} series={[{ key, label: title, color: C.usage }]} />
    const { rows, parts } = byBranch(series, branches, key)
    return <BarChart {...common} stacked rows={rows} series={parts} />
  }
  return (
    <div className='charts grid gap-4 sm:grid-cols-2'>
      {usage('Điện', 'electricUsage', 'kWh')}
      {usage('Nước', 'waterUsage', 'm³')}
    </div>
  )
}

// A number card: the detail shows on hover or focus, a click goes to the block or the page that explains it.
function Kpi({
  label,
  value,
  go,
  tip,
  target,
  bar,
  tone = '',
  goTone = 'text-brand-700 dark:text-primary'
}: {
  label: string
  value: string
  go: string
  tip: string
  target: string | (() => void)
  bar?: number
  tone?: string
  goTone?: string
}) {
  const tipId = useId()
  return (
    <button
      type='button'
      aria-describedby={tipId}
      onClick={() => (typeof target === 'string' ? scrollTo(target) : target())}
      className='kpi group relative flex flex-col gap-1.5 rounded-xl border bg-card px-4 py-3 text-left shadow-xs outline-none hover:border-primary/50 focus-visible:ring-[3px] focus-visible:ring-ring/50'
    >
      <span className='band-label text-sm text-muted-foreground'>{label}</span>
      <span className={cn('kpi-value whitespace-nowrap text-xl font-bold tabular-nums sm:text-2xl', tone)}>
        {value}
      </span>
      {bar !== undefined && (
        <span aria-hidden='true' className='flex h-2 overflow-hidden rounded-full bg-owe/40'>
          <span className='bg-primary' style={{ width: `${bar}%` }} />
        </span>
      )}
      <span className={cn('text-sm font-medium', goTone)}>{`${go} ›`}</span>
      <span
        id={tipId}
        role='tooltip'
        className='kpi-tip pointer-events-none absolute inset-x-0 top-full z-20 mt-2 hidden rounded-md bg-foreground px-2.5 py-1.5 text-sm text-background shadow-md group-hover:block group-focus-visible:block'
      >
        {tip}
      </span>
    </button>
  )
}

// The line under the profit. A percentage only between two profits: from or to a loss it would mislead.
function profitLine(cash: CashflowData) {
  if (cash.powerMissing) return `Chưa có tiền điện, ${cash.profit < 0 ? 'lỗ thật nhiều hơn' : 'lãi thật thấp hơn'}`
  const prev = cash.series.find((p) => p.month === addMonth(cash.month, -1))
  if (!prev || (!prev.collected && !prev.spent)) return 'Chưa có số tháng trước'
  if (cash.powerMissingBefore) return 'Tháng trước chưa có tiền điện'
  const started = cash.collected || cash.spent // a drop of 100% on the first day says nothing
  const change = cash.profit < 0 || !started ? null : changePct(cash.profit, prev.profit)
  if (change === null) return `Tháng trước ${prev.profit < 0 ? 'lỗ' : 'lãi'} ${formatMoney(Math.abs(prev.profit))}`
  return `${arrowPct(change)} so với tháng trước`
}
const arrowPct = (change: number) => `${change > 0 ? '↑ ' : change < 0 ? '↓ ' : ''}${Math.abs(change)}%`

// The month in four numbers: how much of it is collected, what is left after spending, how full the house is, and the trend.
function Summary({ rooms, st, cash, month }: { rooms: RoomInfo[]; st: Stats; cash: CashflowData; month: string }) {
  const navigate = useNavigate()
  const due = st.collected + st.outstanding
  const active = rooms.filter((r) => r.isActive)
  const occupied = active.filter((r) => r.tenantName).length
  const vacant = active.length - occupied
  const before = st.series.find((p) => p.month === addMonth(month, -1))
  const prevDue = before ? before.collected + before.outstanding : 0
  const change = changePct(due, prevDue)
  const paidPct = collectedPct(st.collected, st.outstanding)
  return (
    <div className='kpis grid grid-cols-2 gap-3'>
      <Kpi
        label={`Đã thu tháng ${formatMonth(month)}`}
        value={formatMoney(st.collected)}
        tone='text-brand-700 dark:text-primary'
        bar={due ? paidPct : undefined}
        go={due ? `${paidPct}% của ${formatMoney(due)}` : 'Chưa có hóa đơn'}
        tip={
          due
            ? st.outstanding
              ? `Còn nợ ${formatMoney(st.outstanding)}`
              : 'Đã thu đủ tháng này'
            : 'Chưa có hóa đơn tháng này'
        }
        target='tq-doanh-thu'
      />
      <Kpi
        label={`${cash.profit < 0 ? 'Lỗ' : 'Lãi'} tháng ${formatMonth(month)}, sau khi chi`}
        value={formatMoney(cash.profit)}
        go={profitLine(cash)}
        tip={`Thu ${formatMoney(cash.collected)}${cash.depositKept ? ` (có ${formatMoney(cash.depositKept)} giữ lại từ cọc)` : ''}, chi ${formatMoney(cash.spent)}`}
        target={() => {
          void navigate({ to: '/thu-chi' })
        }}
        tone={cash.profit < 0 ? 'text-owe-text' : 'text-brand-700 dark:text-primary'}
        goTone={cash.powerMissing ? 'text-amber-800 dark:text-amber-300' : undefined}
      />
      <Kpi
        label='Phòng đang thuê'
        value={`${formatInt(occupied)} / ${formatInt(active.length)} phòng`}
        go={vacant ? `Xem ${formatInt(vacant)} phòng trống` : 'Xem các phòng'}
        tip={vacant ? `Còn ${formatInt(vacant)} phòng trống` : 'Không còn phòng trống'}
        target='tq-phong'
      />
      <Kpi
        label='Cần thu so tháng trước'
        value={change === null ? '—' : arrowPct(change)}
        go='Xem biểu đồ'
        tip={change === null ? 'Chưa có số tháng trước' : `Tháng trước cần thu ${formatMoney(prevDue)}`}
        target='tq-doanh-thu'
      />
    </div>
  )
}

function MonthView({
  debts,
  all,
  st,
  cash,
  inv,
  rooms,
  month,
  cards,
  branches
}: {
  debts: Debt[]
  all: RoomState[]
  st: Stats
  cash: CashflowData
  inv: Invoices
  rooms: RoomInfo[]
  month: string
  cards: BranchStat[] | null
  branches?: Branch[]
}) {
  return (
    <div className='grid gap-4'>
      <div className='grid gap-4 lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] lg:items-start'>
        <Todo debts={debts} pending={inv.pending} rooms={rooms} branches={branches} />
        <Summary rooms={rooms} st={st} cash={cash} month={month} />
      </div>
      <Attention rooms={rooms} branches={branches} />
      <Rooms rooms={rooms} states={all} branches={branches} cards={cards} month={month} />
      <Revenue series={st.series} cash={cash.series} branches={branches} />
      <Usage series={st.series} branches={branches} />
    </div>
  )
}

export function Overview() {
  const month = useMonth((s) => s.month)
  const branchId = useBranch((s) => s.branchId)
  const branches = useBranches().data ?? []
  const query = useQuery({
    queryKey: ['overview', month, branchId], // the month in the key: a late reply for another month never replaces this one
    queryFn: async () => {
      const [st, inv, rooms, cards, debts, cash] = await Promise.all([
        api<Stats>('GET', branchQuery(`/stats?month=${month}`, branchId)),
        api<Invoices>('GET', branchQuery(`/invoices?month=${month}`, branchId)),
        api<RoomInfo[]>('GET', branchQuery('/rooms', branchId)),
        branchId === null ? api<BranchStat[]>('GET', `/stats/branches?month=${month}`) : Promise.resolve(null),
        api<Debt[]>('GET', branchQuery('/debts', branchId)),
        api<CashflowData>('GET', branchQuery(`/cashflow?month=${month}`, branchId))
      ])
      return { st, inv, rooms, cards, debts, cash }
    }
  })
  return (
    <Page title='Tổng quan' right={<MonthBar />}>
      <Load query={query} className='month-body grid gap-4'>
        {({ st, inv, rooms, cards, debts, cash }) => {
          const all = roomStates(inv.invoices, inv.pending, rooms)
          if (all.length) {
            return (
              <>
                <MonthView
                  debts={debts}
                  all={all}
                  st={st}
                  cash={cash}
                  inv={inv}
                  rooms={rooms}
                  month={month}
                  cards={cards && branches.length > 1 ? cards : null}
                  branches={branchId === null && branches.length > 1 ? branches : undefined}
                />
              </>
            )
          }
          if (rooms.length) {
            return (
              <>
                {debts.length > 0 && <Todo debts={debts} pending={[]} rooms={rooms} />}
                <p className='empty rounded-xl border border-dashed bg-card p-6 text-muted-foreground'>
                  Không có phòng nào đang cho thuê trong tháng này. <a href='#/phong'>Xem phần Phòng</a>
                </p>
                {(hasData(st.series) || cash.series.some((p) => p.spent > 0)) && (
                  <Revenue series={st.series} cash={cash.series} />
                )}
                {hasData(st.series) && <Usage series={st.series} />}
              </>
            )
          }
          return (
            <div className='empty grid gap-2 rounded-xl border border-dashed bg-card p-6'>
              <p>Nhà chưa có phòng nào. Làm theo ba bước:</p>
              <ol className='list-decimal pl-5'>
                <li>
                  <a href='#/cai-dat'>Nhập giá điện, nước và các phí hằng tháng</a>
                </li>
                <li>
                  <a href='#/phong'>Thêm các phòng</a>
                </li>
                <li>
                  <a href='#/nguoi-thue'>Thêm người thuê vào phòng</a>
                </li>
              </ol>
            </div>
          )
        }}
      </Load>
    </Page>
  )
}
