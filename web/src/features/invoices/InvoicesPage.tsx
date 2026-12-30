import { Fragment, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { Check, FileSpreadsheet, Gauge, Send } from 'lucide-react'
import { api } from '@/lib/api'
import {
  billSummary,
  formatMoney,
  formatMonth,
  formatTileMoney,
  futureText,
  groupFloors,
  isFutureMonth,
  isNoted,
  roomStates
} from '@/lib/calc'
import { Icon } from '@/lib/icons'
import { useMonth } from '@/lib/month-store'
import { cn } from '@/lib/utils'
import { Page } from '@/app/Page'
import { useShortcut } from '@/app/shortcuts'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Drawer, DrawerContent, DrawerDescription, DrawerTitle } from '@/components/ui/drawer'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Load } from '@/components/Load'
import { useMedia } from '@/components/media'
import { MonthBar } from '@/components/MonthBar'
import { NOTED_TEXT, STATUS_TEXT, TILE, TILE_NOTED } from '@/components/StatusBadge'
import { ToolsMenu, readFile, type Picked } from '../excel/ExcelTools'
import { ImportPreview, type ImportRow } from '../excel/ImportPreview'
import { draftKey, drafts } from './drafts'
import { unpriced, unpricedName } from './readings'
import { InvoiceList, useListView } from './InvoiceList'
import { useBanks } from './useBanks'
import { PrintTools } from './slip'
import { PowerBill } from './PowerBill'
import { RoomMap } from './RoomMap'
import { RoomPanel } from './RoomPanel'
import { invoicesKey, useInvoicesView } from './useInvoicesView'
import type { Invoice, MonthData, PendingBill } from './types'

interface Preview {
  month: string
  branchId: number
  file: Picked
  rows: ImportRow[]
  key: number
}

// Below this width the room panel is a sheet from the bottom instead of a column beside the map.
const NARROW = '(max-width: 1023px)'
const useNarrow = () => useMedia(NARROW)

// Phones show the three in one row, so money is short there.
const Stat = ({ label, value, short, tone }: { label: string; value: string; short?: string; tone?: string }) => (
  <Card className='gap-1 px-3 py-2 md:flex-row md:items-baseline md:gap-3 md:px-4'>
    <p className='text-xs font-medium text-muted-foreground'>{label}</p>
    <p className={cn('text-base font-bold tabular-nums md:text-xl', tone)}>
      {short ? (
        <>
          <span className='md:hidden'>{short}</span>
          <span className='hidden md:inline'>{value}</span>
        </>
      ) : (
        value
      )}
    </p>
  </Card>
)

const shortMoney = (v: number) => (v ? formatTileMoney(v) : '0 đ')

// What is left of the month and the two ways to work through it. Nothing left, nothing shown.
function NextSteps({ invoices, pending, early }: Pick<MonthData, 'invoices' | 'pending'> & { early: boolean }) {
  const noted = pending.filter(isNoted).length
  const unsent = invoices.filter((i) => i.paid < i.total && !i.sentAt).length
  const parts = [
    { n: pending.length - noted, unit: 'phòng', what: 'chưa ghi số' },
    { n: noted, unit: 'phòng', what: 'đã ghi số chờ lập' },
    { n: unsent, unit: 'hóa đơn', what: 'chưa gửi' }
  ].filter((p) => p.n > 0)
  if (!parts.length) return null
  return (
    <Card className='flex-row flex-wrap items-center gap-3 px-3 py-3 md:px-4'>
      <p className='flex-[1_1_220px] text-[15px]'>
        {parts.map((p, i) => (
          <Fragment key={p.what}>
            {i > 0 && ', '}
            <b>
              {p.n} {p.unit}
            </b>{' '}
            {p.what}
          </Fragment>
        ))}
        .
      </p>
      {pending.length > 0 && early && (
        <Button disabled className='h-12 flex-auto md:flex-none'>
          <Gauge aria-hidden='true' />
          Ghi số và lập
        </Button>
      )}
      {pending.length > 0 && !early && (
        <Button asChild className='h-12 flex-auto md:flex-none'>
          <Link to='/hoa-don/ghi-so'>
            <Gauge aria-hidden='true' />
            Ghi số và lập
          </Link>
        </Button>
      )}
      {unsent > 0 && (
        <Button variant='outline' asChild className='h-12 flex-auto md:flex-none'>
          <Link to='/hoa-don/gui'>
            <Send aria-hidden='true' />
            Gửi lần lượt {unsent}
          </Link>
        </Button>
      )}
    </Card>
  )
}

// The rooms still to bill, in the order the map draws them (top floor first), so N and "Lập & phòng kế" walk the screen.
const toBill = (d: MonthData) =>
  groupFloors(roomStates(d.invoices, d.pending, d.rooms))
    .flatMap((g) => g.rooms)
    .filter((r) => d.pending.some((p) => p.roomId === r.id))
    .map((r) => r.id)

const LEGEND = ['owe', 'todo', 'paid', 'vacant', 'closing', 'none'] as const

export function InvoicesPage() {
  const { month, branchId, q, data, reload } = useInvoicesView()
  const client = useQueryClient()
  const { bank, bankStatus, branches } = useBanks()
  const handoff = useMonth((s) => s.room) // sent here by a room on the overview or the command menu
  const setRoom = useMonth((s) => s.setRoom)
  const [pick, setPick] = useState<{ month: string; id: number | null; enter?: boolean }>({ month, id: handoff })
  const [tab, setTab] = useState('map')
  const list = useListView()
  const [preview, setPreview] = useState<Preview | null>(null)
  const [flash, setFlash] = useState('')
  const monthRef = useRef(month)
  monthRef.current = month
  const branchRef = useRef(branchId)
  branchRef.current = branchId
  const shownBranch = useRef(branchId)
  const previewKey = useRef(0)
  const narrow = useNarrow()
  const sel = pick.month === month ? pick.id : null

  // Declared before the handoff effect: a room sent here together with a branch switch (Ctrl K) must win.
  useEffect(() => {
    if (shownBranch.current === branchId) return
    shownBranch.current = branchId
    setPick({ month: monthRef.current, id: null }) // a room of the other branch: its panel would be empty or wrong
  }, [branchId])
  useEffect(() => {
    if (handoff == null) return
    setPick({ month: monthRef.current, id: handoff })
    setTab('map')
    setRoom(null)
  }, [handoff, setRoom])
  useEffect(() => {
    setPreview(null) // the month bar or the branch was moved: no stale preview
    setFlash('')
  }, [month, branchId])

  // `enter`: the panel slides in; only "Lập & phòng kế" asks for it, every other pick drops it
  const select = (id: number | null, enter?: boolean) => setPick({ month, id, enter })
  const closePanel = () => {
    const id = sel
    select(null)
    setTimeout(() => document.querySelector<HTMLElement>(`[data-tile="${id}"]`)?.focus())
  }
  useShortcut('Escape', () => {
    if (sel == null || narrow || document.querySelector('[role=dialog],[role=alertdialog]')) return false
    closePanel()
  })
  const showing = preview?.month === month ? preview : null
  useShortcut('n', () => {
    if (!data || showing) return
    const order = toBill(data)
    const next = order[order.indexOf(sel ?? -1) + 1] ?? order[0]
    if (next == null) return
    setTab('map')
    select(next)
  })
  useShortcut('/', () => {
    if (showing || tab !== 'map') return false // on the list tab the list takes it
    setTab('list')
    setTimeout(() => document.querySelector<HTMLElement>('[data-k="list-search"]')?.focus())
  })

  const showPreview = async (file: File | Picked, forMonth: string) => {
    const f = file instanceof File ? await readFile(file) : file
    const res = await api<{ rows: ImportRow[] }>(
      'POST',
      `/invoices/import/preview?month=${forMonth}&branchId=${branchId}`,
      f.blob
    )
    if (monthRef.current !== forMonth || branchRef.current !== branchId) return // another month or branch was opened meanwhile
    setPreview({ month: forMonth, branchId, file: f, rows: res.rows, key: ++previewKey.current })
  }
  useEffect(() => {
    if (showing) document.querySelector<HTMLElement>('.xl h2')?.focus()
  }, [showing?.key]) // eslint-disable-line react-hooks/exhaustive-deps

  const done = async (res: { count: number; total: number }, ok: ImportRow[], errors: ImportRow[]) => {
    const forMonth = showing!.month
    ok.forEach((r) => drafts.delete(draftKey(forMonth, r.roomId))) // like after a normal save
    const here = monthRef.current === forMonth
    const text =
      `Đã lập ${res.count} hóa đơn${here ? '' : ` tháng ${formatMonth(forMonth)}`}, tổng ${formatMoney(res.total)}.` +
      (errors.length
        ? ` Bỏ qua ${errors.length} phòng có lỗi: ${errors.map((r) => r.roomName || 'hàng không rõ phòng').join(', ')}.`
        : '')
    setPreview(null)
    void client.invalidateQueries({ queryKey: ['incidents'] })
    // Reset, not refetch: the screen must say "Đang tải…" and then show fresh data, never the pre-import copy.
    await client.resetQueries({ queryKey: invoicesKey(forMonth, showing!.branchId) })
    if (here) {
      setFlash(text)
      document.querySelector<HTMLElement>('h1')?.focus()
    }
  }

  const panelOf = (d: MonthData) => {
    if (sel == null) return null
    return (
      <RoomPanel
        key={`${month}/${sel}`}
        roomId={sel}
        data={d}
        month={month}
        reload={reload}
        bank={bank}
        branches={branches}
        bankStatus={bankStatus}
        onClose={closePanel}
        enter={pick.enter}
        onEntered={() => setPick((p) => ({ ...p, enter: false }))}
        onSaved={async (p: PendingBill, next: boolean, saved: Invoice) => {
          const order = toBill(d)
          const after = next ? (order[order.indexOf(p.roomId) + 1] ?? order.find((x) => x !== p.roomId)) : undefined
          await reload(next ? '' : `[data-k="pay-${saved.id}"]`)
          if (next) {
            if (after == null) closePanel()
            else select(after, true)
          }
        }}
      />
    )
  }

  return (
    <Page
      title='Hóa đơn'
      right={
        <div className='flex flex-wrap items-center gap-2'>
          <MonthBar />
        </div>
      }
    >
      {showing ? (
        <div className='month-body'>
          <ImportPreview
            key={showing.key}
            file={showing.file}
            rows={showing.rows}
            month={showing.month}
            branchId={showing.branchId}
            onCancel={() => {
              setPreview(null)
              void reload('[data-k="excel-import"]')
            }}
            onDone={done}
            onReplace={(file, res) =>
              setPreview({
                month: showing.month,
                branchId: showing.branchId,
                file,
                rows: res.rows,
                key: ++previewKey.current
              })
            }
          />
        </div>
      ) : (
        <Load query={q} className='month-body'>
          {(d) => {
            const { settings, invoices, pending: todo, rooms } = d
            const early = isFutureMonth(month)
            const sum = billSummary(invoices)
            const noPrices = unpriced(settings)
            const tiles = todo.length || invoices.length || rooms.some((r) => r.isActive && !r.tenantName)
            const states = roomStates(invoices, todo, rooms)
            const closing = new Set(invoices.filter((i) => i.closing).map((i) => i.roomId))
            const legendCount = (k: (typeof LEGEND)[number]) =>
              k === 'closing' ? closing.size : states.filter((r) => r.state === k && !r.noted).length
            const notedTiles = states.filter((r) => r.noted).length
            const wide = sel != null && !narrow
            const showPanel = wide && tab === 'map'
            const room = rooms.find((r) => r.id === sel)
            return (
              <div
                className={cn(
                  'grid gap-4 md:gap-3',
                  showPanel && 'lg:grid-cols-[minmax(0,1fr)_clamp(420px,34%,560px)]'
                )}
              >
                <div className='grid min-w-0 content-start gap-4 md:gap-3'>
                  <div className='stats grid grid-cols-3 gap-2 md:gap-3'>
                    <Stat
                      label='Còn nợ'
                      value={formatMoney(sum.owed)}
                      short={shortMoney(sum.owed)}
                      tone='text-owe-text'
                    />
                    <Stat
                      label='Đã thu'
                      value={formatMoney(sum.collected)}
                      short={shortMoney(sum.collected)}
                      tone='text-brand-700 dark:text-brand-300'
                    />
                    <Stat label='Chưa lập' value={`${todo.length} phòng`} />
                  </div>
                  {noPrices && (
                    <p className='rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200'>
                      {`Giá ${unpricedName(settings)} đang là 0 nên tiền ${unpricedName(settings)} sẽ bằng 0.`}{' '}
                      <a className='underline' href='#/cai-dat'>
                        Nhập giá trước
                      </a>
                    </p>
                  )}
                  {flash && (
                    <p
                      className='flex items-center gap-2 rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-sm text-brand-800 dark:bg-muted dark:text-foreground'
                      role='status'
                    >
                      <Icon name='check' />
                      {flash}
                    </p>
                  )}
                  {early && (
                    <p className='rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200'>
                      {futureText(month)}
                    </p>
                  )}
                  <NextSteps invoices={invoices} pending={todo} early={early} />
                  <PowerBill month={month} branchId={branchId} early={early} />
                  {!tiles ? (
                    <div className='grid gap-3 rounded-xl border border-dashed bg-card p-6'>
                      <p>Không có phòng nào cần lập hóa đơn tháng này.</p>
                      <p className='text-sm text-muted-foreground'>
                        Hóa đơn chỉ lập cho phòng đang cho thuê và đã có người thuê (thêm ở trang Người thuê). Phòng đã
                        có hóa đơn tháng sau thì phải xóa hóa đơn đó trước.
                      </p>
                      <div className='flex flex-wrap gap-2'>
                        <Button asChild>
                          <a href='#/phong'>Thêm phòng</a>
                        </Button>
                        <Button variant='outline' asChild>
                          <a href='#/nguoi-thue'>Thêm người thuê</a>
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <Tabs value={tab} onValueChange={setTab} className='gap-4 md:gap-2'>
                      <div className='flex flex-wrap items-start justify-between gap-3'>
                        <TabsList className='h-11!'>
                          <TabsTrigger value='map' className='h-10 px-4'>
                            Sơ đồ
                          </TabsTrigger>
                          <TabsTrigger value='list' className='h-10 px-4'>
                            Danh sách
                          </TabsTrigger>
                        </TabsList>
                        {tab === 'map' && (
                          <ul
                            className='order-last flex w-full flex-wrap items-center gap-x-3 gap-y-1 md:order-none md:min-h-11 md:w-auto md:flex-1 md:content-center md:px-2'
                            aria-label='Chú thích màu'
                          >
                            {LEGEND.flatMap((kind) => [
                              {
                                key: kind,
                                n: legendCount(kind),
                                text: STATUS_TEXT[kind],
                                swatch: kind === 'closing' ? null : TILE[kind]
                              },
                              ...(kind === 'todo'
                                ? [{ key: 'noted', n: notedTiles, text: NOTED_TEXT, swatch: TILE_NOTED }]
                                : [])
                            ])
                              .filter((x) => x.n > 0)
                              .map(({ key, n, text, swatch }) => (
                                <li
                                  key={key}
                                  className='inline-flex items-center gap-1.5 text-xs text-muted-foreground'
                                >
                                  {swatch == null ? (
                                    <i className='size-2 rounded-full bg-closing' />
                                  ) : (
                                    <i
                                      className={cn('inline-grid h-3.5 w-4 place-items-center rounded border', swatch)}
                                    >
                                      {key === 'paid' && <Check className='size-2.5' />}
                                    </i>
                                  )}
                                  {text}
                                  <b className='font-bold text-foreground'>{n}</b>
                                </li>
                              ))}
                          </ul>
                        )}
                        <div className='ml-auto flex flex-wrap items-center justify-end gap-2'>
                          {todo.length > 0 && early && (
                            <Button type='button' variant='outline' className='h-11' disabled>
                              <FileSpreadsheet aria-hidden='true' />
                              Excel
                            </Button>
                          )}
                          {todo.length > 0 && !early && (
                            <ToolsMenu
                              month={month}
                              branchId={branchId}
                              several={!!branches}
                              onFile={(f) => showPreview(f, month)}
                            />
                          )}
                          {invoices.length > 0 && (
                            <PrintTools invoices={invoices} bank={bank} branches={branches} bankStatus={bankStatus} />
                          )}
                        </div>
                      </div>
                      <TabsContent value='map' className={'grid gap-4 md:gap-2'}>
                        <div className='grid min-w-0 content-start gap-3'>
                          <RoomMap rooms={states} month={month} selected={sel} closing={closing} onPick={select} />
                        </div>
                      </TabsContent>
                      <TabsContent value='list'>
                        <InvoiceList
                          data={d}
                          view={list}
                          onPick={(id) => {
                            setTab('map')
                            select(id)
                          }}
                        />
                      </TabsContent>
                    </Tabs>
                  )}
                  {narrow && (
                    <Drawer open={sel != null} onOpenChange={(open) => !open && closePanel()}>
                      <DrawerContent aria-describedby={undefined}>
                        <DrawerTitle className='sr-only'>{`Phòng ${room?.name ?? ''}`}</DrawerTitle>
                        <DrawerDescription className='sr-only'>Chi tiết hóa đơn của phòng</DrawerDescription>
                        <div className='max-h-[85dvh] overflow-y-auto p-4'>{panelOf(d)}</div>
                      </DrawerContent>
                    </Drawer>
                  )}
                </div>
                {showPanel && (
                  <aside
                    aria-label={`Phòng ${room?.name ?? ''}`}
                    className='h-fit rounded-2xl border bg-card p-5 shadow-xl lg:sticky lg:top-[4.5rem] lg:max-h-[calc(100dvh-10rem)] lg:overflow-y-auto'
                  >
                    {panelOf(d)}
                  </aside>
                )}
              </div>
            )
          }}
        </Load>
      )}
    </Page>
  )
}
