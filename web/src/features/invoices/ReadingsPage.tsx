import { useEffect, useReducer, useRef, useState, type FocusEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Check, Send, X } from 'lucide-react'
import { api, ApiError } from '@/lib/api'
import { useConcreteBranch } from '@/lib/branch-store'
import { currentMonth, formatMoney, futureText, isFutureMonth, monthsText, walkOrder } from '@/lib/calc'
import { useMonth } from '@/lib/month-store'
import { cn } from '@/lib/utils'
import { Page } from '@/app/Page'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { ErrorBox, useAction } from '@/components/forms'
import { Load } from '@/components/Load'
import { MonthBar } from '@/components/MonthBar'
import { draftKey, drafts } from './drafts'
import {
  billOf,
  draftFor,
  hasOwnForm,
  importRow,
  keepDraft,
  payload,
  roomOf,
  rowOf,
  sameAsSaved,
  unpriced,
  unpricedName,
  unsendable,
  versionOf,
  filled,
  type ReadingRowState
} from './readings'
import { AMBER_BOX, AMBER_TEXT, ReadingRow, spell, type RowView } from './ReadingRow'
import { NoPrices } from './RoomPanel'
import { invoicesKey, useInvoicesView } from './useInvoicesView'
import type { MonthData, PendingBill } from './types'

const MAX_ROWS = 500 // same as the server
const COLUMN = 'mx-auto w-full max-w-[68rem]' // the footer alone spans the page

type Answer = { roomId: number; status: 'saved' | 'conflict' | 'billed' | 'gone'; version: number }
// What the server said about a room; the name is kept because the row may be gone after the reload.
type Notes = Record<number, { name: string; text: string }>

const WHY = {
  billed: 'Phòng này vừa được lập hóa đơn ở máy khác, nên số không được lưu.',
  gone: 'Phòng này đã trả hoặc không còn cho thuê, nên số không được lưu.'
}

const MOVED = 'Người thuê của phòng này vừa đổi, nên số không được lưu.'

const viewOf = (p: PendingBill, month: string): RowView => {
  const d = draftFor(month, p)
  const row = rowOf(p, d)
  return {
    p,
    row,
    bill: billOf(p, row),
    conflict: !!d && row.base !== versionOf(p) && !sameAsSaved(p, row),
    own: hasOwnForm(p, row)
  }
}
const dirty = (v: RowView) => !sameAsSaved(v.p, v.row) || filled(v.row.adding)
const ready = (v: RowView) => v.bill.total != null && !v.conflict && !v.own

const focusRoom = (roomId: number) => {
  const row = document.querySelector<HTMLElement>(`[data-room="${roomId}"]`)
  row?.scrollIntoView({ block: 'center' })
  // A card of a room that left the list has no field, only its button.
  ;(row?.querySelector('input') ?? row?.querySelector('button'))?.focus({ preventScroll: true })
}
const show = (roomId: number) => setTimeout(() => focusRoom(roomId))

// The footer stays at the bottom: the focused field is scrolled clear of it (the fields carry the margin).
const reveal = (e: FocusEvent) => {
  if (e.target instanceof HTMLInputElement) e.target.scrollIntoView?.({ block: 'nearest' })
}

export function ReadingsPage() {
  const month = useMonth((s) => s.month)
  const branchId = useConcreteBranch()
  // Keyed: messages and questions of one month and branch never carry over to another.
  return <Readings key={`${month}/${branchId}`} />
}

function Readings() {
  const { month, branchId, q } = useInvoicesView()
  const client = useQueryClient()
  const { busy, error, run } = useAction()
  const sending = useRef(false)
  const [, redraw] = useReducer((n: number) => n + 1, 0) // the drafts live outside React
  const [notes, setNotes] = useState<Notes>({})
  const [flash, setFlash] = useState('')
  const [asked, setAsked] = useState(false)
  const [tried, setTried] = useState(false)
  const unsure = useRef<number[] | null>(null) // rooms of a Lập that may or may not have happened
  const [billing, setBilling] = useState(false) // Lập is running: what it bills must not change under it
  const [stopped, setStopped] = useState('') // why Lập billed nothing, next to its button
  // Where to go when a request is over. An effect: the rows are enabled again, and a page left meanwhile never runs it.
  const next = useRef<{ room?: number; top?: boolean }>({})
  const [answered, setAnswered] = useState(0)
  useEffect(() => {
    const { room, top } = next.current
    next.current = {}
    if (document.activeElement?.matches('.rows input')) return // the owner is typing
    if (room != null) focusRoom(room)
    else if (top && document.activeElement === document.body) {
      document.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true })
    }
  }, [answered])

  const once = (fn: () => Promise<void>) => {
    if (sending.current) return
    sending.current = true
    setFlash('')
    setNotes({})
    setStopped('')
    void run(fn).finally(() => {
      sending.current = false
      setBilling(false)
      setAnswered((n) => n + 1)
    })
  }
  const reload = async () => {
    void client.invalidateQueries({ queryKey: ['incidents'] })
    const r = await q.refetch()
    if (r.isError) throw r.error
    return r.data!
  }
  // The other pages show saved readings and invoices too.
  const outdate = () => {
    void client.invalidateQueries({ queryKey: ['overview'] })
    // Marked only: this page already holds what was saved.
    void client.invalidateQueries({ queryKey: invoicesKey(month, branchId), refetchType: 'none' })
  }
  // After our own Lập: what was typed for a room it billed is settled.
  const dropSettled = (ids: number[], data: MonthData) =>
    ids.forEach((id) => {
      if (!data.pending.some((p) => p.roomId === id)) drafts.delete(draftKey(month, id))
    })
  // A draft made only to keep the screen's values says nothing once the server holds the same.
  const tidy = (ids: number[], data: MonthData) =>
    data.pending
      .filter((p) => ids.includes(p.roomId))
      .forEach((p) => {
        const d = draftFor(month, p)
        if (d) keepDraft(draftKey(month, p.roomId), p, rowOf(p, d))
      })
  // True when the server's refusal could be put on a row.
  const noteRoom = (e: unknown, list: RowView[]) => {
    if (!(e instanceof ApiError)) return false
    const p = list.find((v) => v.p.roomId === e.roomId)?.p
    if (!p) return false
    setNotes({ [p.roomId]: { name: p.roomName, text: e.message } })
    next.current.room = p.roomId
    return true
  }
  const blocked = (rows: RowView[]) => {
    const bad = rows.find((v) => dirty(v) && unsendable(v.row))
    if (!bad) return false
    setTried(true)
    show(bad.p.roomId)
    return true
  }

  // PUT /readings for the rows. What was saved is kept; a row that was not says why.
  const store = async (list: RowView[]) => {
    const body = list.map((v) => ({
      roomId: v.p.roomId,
      tenantId: v.p.tenantId,
      ...payload(v.row),
      version: v.row.base
    }))
    let answers: Answer[]
    try {
      answers = (await api<{ rows: Answer[] }>('PUT', '/readings', { branchId, month, rows: body })).rows
    } catch (e) {
      if (noteRoom(e, list)) return { saved: 0, all: false, took: new Map<number, number>() }
      throw e
    }
    const took = new Map(answers.filter((a) => a.status === 'saved').map((a) => [a.roomId, a.version]))
    // The screen now knows what the server holds, also if nothing more can be read.
    const stored = new Map(
      body.flatMap(({ roomId, tenantId: _, version: __, ...sent }) => {
        const version = took.get(roomId)
        return version == null ? [] : [[roomId, { sent, saved: version ? { ...sent, version } : null }]]
      })
    )
    await client.cancelQueries({ queryKey: invoicesKey(month, branchId) }) // an older answer must not overwrite this
    client.setQueryData<MonthData>(
      invoicesKey(month, branchId),
      (d) =>
        d && {
          ...d,
          pending: d.pending.map((p) => {
            const s = stored.get(p.roomId)
            return s ? { ...p, saved: s.saved } : p
          })
        }
    )
    if (took.size) outdate()
    for (const { p } of list) {
      const s = stored.get(p.roomId)
      const key = draftKey(month, p.roomId)
      const now = drafts.get(key) // may have been typed on while the request was out
      if (!s || !now) continue
      const next = { ...p, saved: s.saved }
      const row = rowOf(p, now)
      const untouched = !unsendable(row) && JSON.stringify(payload(row)) === JSON.stringify(s.sent)
      const base = versionOf(next)
      keepDraft(
        key,
        next,
        untouched ? { ...rowOf(next), monthly: row.monthly, days: row.days, people: row.people } : { ...row, base }
      )
    }

    const refused = answers.filter((a) => a.status !== 'saved')
    if (!refused.length) {
      redraw()
      return { saved: took.size, all: true, took }
    }
    // What this screen showed stays as the room's own values: a conflict then shows, and a room that left keeps them.
    for (const { p, row } of list) {
      const key = draftKey(month, p.roomId)
      if (refused.some((a) => a.roomId === p.roomId) && !drafts.has(key)) {
        drafts.set(key, { ...row, room: roomOf(p) })
      }
    }
    next.current.room = refused[0].roomId
    const data = await reload()
    tidy(
      refused.map((a) => a.roomId),
      data
    )
    setNotes(
      Object.fromEntries(
        refused.flatMap(({ roomId, status }) => {
          const name = list.find((v) => v.p.roomId === roomId)!.p.roomName
          const p = data.pending.find((x) => x.roomId === roomId)
          // Still listed but refused as gone: someone else lives there now.
          if (status === 'gone' && p) return [[roomId, { name, text: MOVED }]]
          if (status === 'billed' || status === 'gone') return [[roomId, { name, text: WHY[status] }]]
          // The reload may leave nothing to choose between: the press still has to show something.
          return p && !viewOf(p, month).conflict
            ? [[roomId, { name, text: 'Đã tải lại số mới nhất của phòng này. Bấm lại lần nữa.' }]]
            : []
        })
      )
    )
    return { saved: took.size, all: false, took }
  }

  const save = (rows: RowView[]) => {
    if (blocked(rows)) return
    const changed = rows.filter(dirty)
    const list = changed.filter((v) => !v.conflict).slice(0, MAX_ROWS)
    if (!list.length) {
      if (changed[0]) show(changed[0].p.roomId)
      return
    }
    once(async () => {
      const { saved } = await store(list)
      if (saved) setFlash(`Đã lưu số ${saved} phòng, chưa lập hóa đơn nào.`)
    })
  }

  // After a lost reply: the reload tells whether the invoices were made.
  const found = (ids: number[], data: MonthData) => {
    const made = ids.filter((id) => !data.pending.some((p) => p.roomId === id))
    dropSettled(made, data)
    unsure.current = null
    const lost = 'Không nhận được trả lời khi lập.'
    if (!made.length) return setStopped(`${lost} Chưa lập hóa đơn nào, bạn có thể bấm Lập lại.`)
    outdate()
    setFlash(`${lost} Đã tải lại: ${made.length} hóa đơn đã được lập.`)
  }

  const make = (rows: RowView[], list: RowView[]) => {
    if (blocked(rows) || sending.current) return
    setBilling(true)
    const maybeBilled = unsure.current
    if (maybeBilled) return once(async () => found(maybeBilled, await reload()))
    once(async () => {
      // Save first: the server refuses a room another device changed, and then nothing is billed.
      const saved = await store(list).catch((e) => {
        setStopped('Chưa lập hóa đơn nào.')
        throw e
      })
      if (!saved.all) return setStopped('Chưa lập hóa đơn nào.')
      const ids = list.map((v) => v.p.roomId)
      // What was just saved, under the versions the save answered.
      const billedAs = list.map((v) => ({ p: v.p, row: { ...v.row, base: saved.took.get(v.p.roomId)! } }))
      let res: { count: number }
      try {
        res = await api('POST', `/invoices/import?branchId=${branchId}`, {
          month,
          rows: billedAs.map((v) => importRow(v.p, v.row))
        })
      } catch (e) {
        if (e instanceof ApiError && e.status < 500) {
          setStopped('Chưa lập hóa đơn nào.')
          // Typed values stay for every room, also one that has left the list.
          for (const { p, row } of billedAs) {
            const key = draftKey(month, p.roomId)
            if (!drafts.has(key)) drafts.set(key, { ...row, room: roomOf(p) })
          }
          const onRow = noteRoom(e, list)
          tidy(ids, await reload())
          if (onRow) return
          throw e
        }
        // No answer: the invoices may or may not exist. Reload before another try.
        unsure.current = ids
        const data = await reload().catch(() => null)
        if (data) return found(ids, data)
        throw e
      }
      ids.forEach((id) => drafts.delete(draftKey(month, id)))
      setFlash(`Đã lập ${res.count} hóa đơn.`)
      next.current.top = true
      outdate()
      void client.invalidateQueries({ queryKey: ['incidents'] })
      // Reset, not refetch, as after an Excel import: never show the pre-billing copy.
      await client.resetQueries({ queryKey: invoicesKey(month, branchId) })
    })
  }

  const early = isFutureMonth(month)
  const title = `Ghi số ${monthsText([month], currentMonth())}`
  return (
    <Page
      title={title}
      className={COLUMN}
      right={
        <div className='flex flex-wrap items-center gap-2'>
          <MonthBar />
          <Button variant='outline' className='h-11' asChild>
            <a href='#/hoa-don'>
              <X />
              Đóng
            </a>
          </Button>
        </div>
      }
    >
      {/* A failed refetch keeps the list and the typed values; only a failed first load takes the screen. */}
      <Load query={{ ...q, isError: q.isError && !q.data } as typeof q}>
        {(data) => {
          const rows = walkOrder(
            data.pending.map((p) => ({
              p,
              name: p.roomName,
              floor: data.rooms.find((r) => r.id === p.roomId)?.floor ?? 0
            }))
          ).map(({ p }) => viewOf(p, month))
          const set = (v: RowView, patch: Partial<ReadingRowState>) => {
            keepDraft(draftKey(month, v.p.roomId), v.p, { ...v.row, ...patch })
            setFlash('')
            redraw()
          }
          const complete = rows.filter(ready)
          const held = complete.filter((v) => v.bill.warning)
          const calm = complete.filter((v) => !v.bill.warning).slice(0, MAX_ROWS)
          const changed = rows.some(dirty)
          const sum = complete.reduce((a, v) => a + v.bill.total!, 0)
          const billed = new Set(
            data.invoices.map((i) => i.roomId).filter((id) => !data.pending.some((p) => p.roomId === id))
          ).size
          const all = billed + rows.length
          const done = billed + rows.filter((v) => v.bill.total != null).length
          const progress = billed || done // the bar shows what the line above it says
          const toSend = data.invoices.filter((i) => i.paid < i.total && !i.sentAt).length
          const send = toSend > 0 && !calm.length // nothing ordinary left to bill: sending comes first
          // Typed values with no row to go to stay on a card until the owner throws them away: the room has left the
          // list, or they were typed for a former tenant.
          const left = new Map<
            string,
            { roomId: number; name: string; former?: string; text?: string; typed?: string }
          >()
          for (const [key, d] of drafts) {
            const [m, id, former] = key.split('/')
            const roomId = Number(id)
            const room = data.rooms.find((r) => r.id === roomId)
            // data.rooms holds this branch only
            if (m !== month || (d.room ? d.room.branchId !== branchId : !room)) continue
            if (!former && data.pending.some((p) => p.roomId === roomId)) continue // on its row
            const fees = [...d.fees, ...(d.adding ? [d.adding] : [])]
            const name = d.room?.name ?? room!.name
            left.set(key, { roomId, name, former: former && d.room!.tenant, typed: spell(d.e, d.w, fees) })
          }
          for (const [id, note] of Object.entries(notes)) {
            const roomId = Number(id)
            const key = draftKey(month, roomId)
            if (!data.pending.some((p) => p.roomId === roomId)) left.set(key, { ...left.get(key), roomId, ...note })
          }
          const inputs = (el: HTMLInputElement) => [
            ...el.closest('.rows')!.querySelectorAll<HTMLInputElement>('input[data-k]')
          ]
          return (
            <div className='flex min-h-[calc(100dvh-15rem)] flex-col gap-3 md:min-h-[calc(100dvh-10rem)]'>
              <div className={cn(COLUMN, 'grid gap-2')}>
                <p className='text-sm text-muted-foreground'>
                  {billed ? `Đã lập ${billed}/${all} phòng` : `Đã đủ số ${done}/${all} phòng`}
                </p>
                <div aria-hidden='true' className='h-1.5 overflow-hidden rounded-full bg-muted'>
                  <div
                    data-testid='bar'
                    className='h-full bg-primary'
                    style={{ width: `${all ? (progress / all) * 100 : 0}%` }}
                  />
                </div>
              </div>
              {unpriced(data.settings) && (
                <div className={COLUMN}>
                  <NoPrices what={unpricedName(data.settings)} />
                </div>
              )}
              {flash && (
                <p
                  className={cn(
                    COLUMN,
                    'flex items-center gap-2 rounded-lg border border-brand-200 bg-brand-50 px-3 py-2 text-sm text-brand-800 dark:border-border dark:bg-muted dark:text-foreground'
                  )}
                  role='status'
                >
                  <Check className='size-4 shrink-0' />
                  {flash}
                </p>
              )}
              {[...left].map(([key, { roomId, name, former, text, typed }]) => (
                <Card
                  key={key}
                  role='group'
                  aria-label={former ? `Số đã gõ cho người thuê trước, phòng ${name}` : `Phòng ${name}`}
                  data-room={former ? undefined : roomId} // a former tenant's card must not pass for the room's row
                  className={cn(COLUMN, AMBER_BOX, 'shadow-none')}
                >
                  <h2 className='text-xl font-bold'>{name}</h2>
                  <p className={AMBER_TEXT} role='status'>
                    {former
                      ? `Số này gõ cho người thuê trước (${former}), không tính cho người thuê mới.`
                      : (text ?? 'Phòng này không còn trong danh sách ghi số.')}
                  </p>
                  {typed && (
                    <>
                      <p className={AMBER_TEXT}>{`Đã gõ: ${typed}.`}</p>
                      <Button
                        type='button'
                        variant='outline'
                        className='h-11 justify-self-start'
                        onClick={() => {
                          drafts.delete(key)
                          if (!former) setNotes(({ [roomId]: _, ...rest }) => rest)
                          redraw()
                        }}
                      >
                        Bỏ số đã gõ
                      </Button>
                    </>
                  )}
                </Card>
              ))}
              <fieldset disabled={billing} className={cn(COLUMN, 'rows grid min-w-0 gap-2')} onFocus={reveal}>
                {rows.map((v, i) => (
                  <ReadingRow
                    key={v.p.roomId}
                    view={v}
                    note={notes[v.p.roomId]?.text}
                    problem={tried && dirty(v) ? unsendable(v.row) : ''}
                    asked={asked}
                    busy={busy}
                    last={i === rows.length - 1}
                    onChange={(patch) => set(v, patch)}
                    onEnter={(el) => {
                      const list = inputs(el)
                      const next = list[list.indexOf(el) + 1]
                      if (next) next.focus()
                      else el.blur()
                    }}
                    onSure={() => make(rows, [v])}
                    onTheirs={() =>
                      set(v, { ...rowOf(v.p), monthly: v.row.monthly, days: v.row.days, people: v.row.people })
                    }
                    onMine={() => set(v, { base: versionOf(v.p) })}
                  />
                ))}
                {!rows.length && (
                  <p className='rounded-xl border border-dashed bg-card p-6'>Không còn phòng nào cần ghi số.</p>
                )}
              </fieldset>

              <div className='sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-20 -mx-3 mt-auto grid gap-2 border-t bg-background px-3 py-2 md:bottom-0 md:-mx-4 md:flex md:items-center md:justify-end md:gap-3 md:px-4 md:py-3'>
                <ErrorBox message={error} />
                {early && <p className='text-sm font-medium text-amber-800 dark:text-amber-300'>{futureText(month)}</p>}
                {stopped && (
                  <p className='text-sm font-medium text-amber-800 dark:text-amber-300' role='status'>
                    {stopped}
                  </p>
                )}
                <div className='flex items-baseline justify-between gap-3 text-sm'>
                  <span>
                    {complete.length
                      ? `${complete.length} phòng đủ số${held.length ? `, ${held.length} cần xem lại` : ''}`
                      : rows.length
                        ? 'Chưa phòng nào đủ số'
                        : 'Đã lập hết hóa đơn'}
                  </span>
                  <b data-testid='sum' className='text-base tabular-nums'>
                    {complete.length ? formatMoney(sum) : ''}
                  </b>
                </div>
                {send && (
                  <Button className='h-12' asChild>
                    <a href='#/hoa-don/gui'>
                      <Send />
                      {`Gửi lần lượt ${toSend} hóa đơn`}
                    </a>
                  </Button>
                )}
                {(!send || changed || held.length > 0) && (
                  <div className='grid auto-cols-fr grid-flow-col gap-2 md:flex'>
                    {(!send || changed) && (
                      <Button
                        type='button'
                        variant={send ? 'outline' : 'default'}
                        className='h-12 md:min-w-36'
                        disabled={!changed || busy || early}
                        onClick={() => save(rows)}
                      >
                        Lưu số
                      </Button>
                    )}
                    {(!send || held.length > 0) && (
                      <Button
                        type='button'
                        variant='outline'
                        className='h-12'
                        disabled={(!calm.length && !held.length) || busy || early}
                        onClick={() => {
                          setAsked(true)
                          if (calm.length) make(rows, calm)
                          else show(held[0].p.roomId)
                        }}
                      >
                        {calm.length ? `Lập ${calm.length} hóa đơn` : held.length ? 'Xem phòng cần sửa' : 'Lập hóa đơn'}
                      </Button>
                    )}
                  </div>
                )}
              </div>
            </div>
          )
        }}
      </Load>
    </Page>
  )
}
