import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { Minus, Plus } from 'lucide-react'
import { toast as sonner } from 'sonner'
import { api, ApiError } from '@/lib/api'
import {
  byMeter,
  daysText,
  formatMoney,
  futureText,
  isFutureMonth,
  MAX_MONEY,
  parseReading,
  parseWhole,
  readFees,
  type FeeRow
} from '@/lib/calc'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { ErrorBox, Meter, ReadingInput, UsageNote, useAction } from '@/components/forms'
import { FeesEditor } from '@/components/FeesEditor'
import { HeldRepairs } from '@/components/HeldRepairs'
import { FeeSwitches, feeText, type FeeSwitchRow } from '@/components/FeeSwitches'
import { toast } from '@/components/Toast'
import { draftKey, drafts } from './drafts'
import { ConflictChoice } from './ReadingRow'
import { billFor, draftFor, filled, keepDraft, roomOf, rowOf, sameAsSaved, savedOf, versionOf } from './readings'
import type { Invoice, PendingBill, Prices } from './types'
import { WaterField } from './WaterField'

interface State {
  e: string
  w: string
  days: string
  people: string
  monthly: FeeSwitchRow[]
  extra: FeeRow[]
}

// One room's readings, monthly fees and extras. `month` is fixed when the form is drawn: the month bar may move on before the user presses Lập.
// onSaved(inv, next): next is true for "Lập & phòng kế".
export function PendingForm({
  p,
  prices,
  month,
  onSaved,
  reload
}: {
  p: PendingBill
  prices: Prices
  month: string
  onSaved: (inv: Invoice, next: boolean) => Promise<void>
  reload?: () => Promise<void> // after the server refused because the room changed
}) {
  const key = draftKey(month, p.roomId)
  const owner = `phòng ${p.roomName}`
  const [s, setS] = useState<State>(() => {
    const d = draftFor(month, p)
    const row = rowOf(p, d) // typed, else saved
    return {
      e: row.e,
      w: row.w,
      days: d?.days ?? String(p.days),
      people: row.people ?? String(p.people),
      // The room's monthly fees, changeable for this invoice only.
      monthly: p.fees.map((f) => {
        const x = d?.monthly.find((m) => m.name === f.name)
        return { ...f, on: x?.on ?? true, text: x?.text ?? undefined }
      }),
      extra: [...row.fees, ...(filled(row.adding) ? [row.adding] : [])]
    }
  })
  const { busy, error, run } = useAction()
  const [asking, setAsking] = useState<{ next: boolean } | null>(null) // Lập pressed on an unusual reading
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => {
    form.current?.querySelector<HTMLElement>('input[name=newElectric]')?.focus()
  }, [])

  // The form as the readings page holds a room; `base` is the saved version its values started from.
  const asRow = (next: State) => {
    const changed = next.monthly
      .map(({ name, on, text }, i) => ({
        name,
        on,
        text: text != null && parseWhole(text, MAX_MONEY) === p.fees[i].amount ? null : (text ?? null)
      })) // an unedited amount follows the room's
      .filter((r) => !r.on || r.text !== null)
    const days = next.days !== String(p.days) ? next.days : undefined
    const people = prices.waterMode === 'person' && next.people !== String(p.people) ? next.people : undefined
    const { base } = rowOf(p, draftFor(month, p))
    const adding = { name: '', amount: '' }
    return { e: next.e, w: next.w, fees: next.extra, adding, monthly: changed, days, people, base }
  }
  const change = (patch: Partial<State>) => {
    const next = { ...s, ...patch }
    setS(next)
    setAsking(null)
    keepDraft(key, p, asRow(next))
  }

  // Another device saved something else since these values were typed: nothing is billed until the owner chooses.
  const draft = draftFor(month, p)
  const row = rowOf(p, draft)
  const conflict = !!draft && row.base !== versionOf(p) && !sameAsSaved(p, row)
  const [round, setRound] = useState(0) // bumped by a choice: redraws, and resets the fee rows
  const choose = (theirs: boolean) => {
    const mine = asRow(s)
    const { e, w, fees } = theirs ? rowOf(p) : mine
    if (theirs) setS({ ...s, e, w, extra: fees })
    setRound(round + 1)
    setAsking(null)
    keepDraft(key, p, { ...mine, e, w, fees, base: versionOf(p) })
  }

  const monthlyOn = s.monthly.filter((r) => r.on).map((r) => ({ name: r.name, amount: feeText(r) }))
  const [ticked, setTicked] = useState<number[]>([])
  const held = p.heldIncidents ?? []
  // The preview counts what the server will add, and the ids say which ones: the billable ones and the ticked ones.
  const repairs = [...(p.incidents ?? []), ...held.filter((x) => ticked.includes(x.id))]
  const metered = byMeter(prices.waterMode)
  const r = billFor(p, prices, {
    e: s.e,
    w: s.w,
    days: s.days,
    people: s.people,
    monthly: monthlyOn,
    extra: s.extra,
    repairs
  })
  const { d, scaled, rent, total, warning } = r
  const charged = d == null ? null : readFees([...scaled, ...s.extra])
  const chargedFees = charged?.fees
  const feeSum = chargedFees ? chargedFees.reduce((a, f) => a + f.amount, 0) : null

  const early = isFutureMonth(month)
  const send = (next: boolean, sure = false) => {
    if (total == null || busy || conflict || early) return
    if (warning && !sure) return setAsking({ next })
    const sent = asRow(s)
    void run(async () => {
      let inv: Invoice
      try {
        inv = await api<Invoice>('POST', '/invoices', {
          roomId: p.roomId,
          month,
          tenantId: p.tenantId,
          readingVersion: sent.base,
          newElectric: parseReading(s.e),
          newWater: parseReading(s.w),
          waterMode: p.waterMode, // as shown: the server refuses when it has changed since
          ...(r.people != null && { waterPeople: r.people }),
          monthlyFees: readFees(monthlyOn).fees,
          fees: readFees(s.extra).fees,
          ...((p.incidents || p.heldIncidents) && { incidentIds: repairs.map((x) => x.id) }),
          ...(d !== p.days && { days: d })
        })
      } catch (e) {
        // 409 naming the room: its tenant or saved reading changed. Keep the typed values and read the room again.
        if (!(e instanceof ApiError) || e.status !== 409 || e.roomId == null) throw e
        drafts.set(key, { ...sent, room: roomOf(p) })
        const kept = e.message.includes('đã đổi khách') ? ' Số đã gõ vẫn còn ở trang Ghi số.' : ''
        sonner.error(e.message + kept, { duration: 5000 }) // the reload may redraw this form, and the error box with it
        await reload?.()
        throw e
      }
      drafts.delete(key)
      toast(`Đã lập hóa đơn phòng ${p.roomName}: ${formatMoney(inv.total)}.`)
      await onSaved(inv, next)
    })
  }
  const submit = (ev: FormEvent) => {
    ev.preventDefault()
    send(false)
  }
  const enterToWater = (ev: KeyboardEvent<HTMLInputElement>) => {
    if (ev.key !== 'Enter' || !metered) return // without a water field Enter submits the form
    ev.preventDefault()
    ;(ev.currentTarget.form?.elements.namedItem('newWater') as HTMLInputElement | null)?.focus()
  }
  const field = warning?.meter === 'water' ? 'newWater' : 'newElectric'
  const lookAgain = () => {
    setAsking(null)
    const input = form.current?.elements.namedItem(field) as HTMLInputElement | null
    input?.focus()
    input?.select()
  }
  const step = (delta: number) => change({ days: String(Math.min(p.days, Math.max(1, (d ?? p.days) + delta))) })

  return (
    <form ref={form} className='grid gap-4' data-room={p.roomId} onSubmit={submit}>
      <div className={cn('grid gap-3', prices.waterMode !== 'none' && 'grid-cols-2')}>
        <Meter kind='Điện' unit='kWh' old={p.oldElectric}>
          <ReadingInput
            name='newElectric'
            label={`Số điện mới, ${owner}`}
            data-k={`e-${p.roomId}`}
            enterKeyHint={metered ? 'next' : 'done'}
            value={s.e}
            onChange={(ev) => change({ e: ev.target.value })}
            onKeyDown={enterToWater}
          />
          <span className='text-right text-xs text-muted-foreground tabular-nums'>
            {r.used.electric != null && `dùng ${r.used.electric}`}
          </span>
        </Meter>
        {metered ? (
          <Meter kind='Nước' unit='m³' old={p.oldWater}>
            <ReadingInput
              name='newWater'
              label={`Số nước mới, ${owner}`}
              data-k={`w-${p.roomId}`}
              enterKeyHint='done'
              value={s.w}
              onChange={(ev) => change({ w: ev.target.value })}
            />
            <span className='text-right text-xs text-muted-foreground tabular-nums'>
              {r.used.water != null && `dùng ${r.used.water}`}
            </span>
          </Meter>
        ) : (
          <WaterField
            mode={prices.waterMode}
            price={prices.waterPrice}
            people={s.people}
            onPeople={(people) => change({ people })}
            label={`Nước, số người, ${owner}`}
          />
        )}
      </div>
      <UsageNote text={warning?.line} />
      {conflict && <ConflictChoice saved={savedOf(p)} onTheirs={() => choose(true)} onMine={() => choose(false)} />}

      {p.days > 1 && (
        <div className='flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2'>
          <label htmlFor={`days-${p.roomId}`} className='text-sm font-medium'>
            <span className='sr-only'>{`Số ngày tính tiền phòng và phí hằng tháng (tối đa ${p.days}/${p.monthDays})`}</span>
            <span aria-hidden='true'>Số ngày ở</span>
          </label>
          <div className='flex items-center gap-1'>
            <Button type='button' variant='outline' size='icon' aria-label='Bớt một ngày' onClick={() => step(-1)}>
              <Minus />
            </Button>
            <Input
              id={`days-${p.roomId}`}
              name='days'
              type='number'
              min={1}
              max={p.days}
              step={1}
              inputMode='numeric'
              className='w-16 text-center tabular-nums'
              value={s.days}
              onChange={(ev) => change({ days: ev.target.value })}
            />
            <Button type='button' variant='outline' size='icon' aria-label='Thêm một ngày' onClick={() => step(1)}>
              <Plus />
            </Button>
            <span className='text-sm text-muted-foreground'>{`/${p.monthDays} ngày`}</span>
          </div>
        </div>
      )}

      <fieldset className='grid'>
        <legend className='text-sm font-semibold'>Phí hằng tháng</legend>
        <p className='mb-1 text-xs text-muted-foreground'>Sửa phí ở đây chỉ áp dụng cho hóa đơn này.</p>
        <FeeSwitches rows={s.monthly} owner={owner} onChange={(monthly) => change({ monthly })} />
        <FeesEditor key={round} initial={s.extra} label={owner} onChange={(extra) => change({ extra })} />
      </fieldset>

      <HeldRepairs held={held} ticked={ticked} onChange={setTicked} />

      <dl className='grid gap-1 rounded-lg bg-muted/50 px-3 py-2 text-sm'>
        <div className='flex justify-between'>
          <dt>{d != null && d < p.monthDays ? `Tiền phòng (${daysText(d, p.monthDays)})` : 'Tiền phòng'}</dt>
          <dd className='tabular-nums'>{formatMoney(rent)}</dd>
        </div>
        {(prices.waterMode === 'person' || prices.waterMode === 'room') && (
          <div className='flex justify-between'>
            <dt>Nước</dt>
            <dd className='tabular-nums'>{formatMoney(r.water)}</dd>
          </div>
        )}
        <div className='flex justify-between'>
          <dt>Phí</dt>
          <dd className='tabular-nums'>{feeSum == null ? 'Xem lại phí' : formatMoney(feeSum)}</dd>
        </div>
        {repairs.map((x) => (
          <div key={x.id} className='flex justify-between gap-3'>
            <dt className='min-w-0 [overflow-wrap:anywhere]'>{`Sửa chữa: ${x.title}`}</dt>
            <dd className='tabular-nums'>{formatMoney(x.cost)}</dd>
          </div>
        ))}
        {!!r.rounding && (
          <div className='flex justify-between'>
            <dt>Làm tròn</dt>
            <dd className='tabular-nums'>{formatMoney(r.rounding)}</dd>
          </div>
        )}
        <div className='flex items-baseline justify-between border-t pt-2'>
          <dt className='font-semibold'>Tạm tính</dt>
          <dd>
            <output className='total text-2xl font-bold tabular-nums' aria-live='polite'>
              {total == null ? '' : formatMoney(total)}
            </output>
          </dd>
        </div>
      </dl>
      <p className='text-sm text-amber-800 empty:hidden dark:text-amber-300' role='status'>
        {r.problem || (total == null ? `Nhập số điện${metered ? ' và số nước' : ''} để lập hóa đơn.` : '')}
      </p>
      {early && <p className='text-sm font-medium text-amber-800 dark:text-amber-300'>{futureText(month)}</p>}
      <ErrorBox message={error} />
      {warning && asking ? (
        <div className='grid gap-2'>
          <p id={`ask-${p.roomId}`} className='text-sm font-medium'>{`${warning.short}, vẫn lập?`}</p>
          <div className='grid grid-cols-2 gap-2'>
            <Button type='button' autoFocus aria-describedby={`ask-${p.roomId}`} disabled={busy} onClick={lookAgain}>
              Xem lại số
            </Button>
            <Button
              type='button'
              variant='outline'
              disabled={busy}
              onClick={(ev) => ev.detail < 2 && send(asking.next, true)}
            >
              Vẫn lập
            </Button>
          </div>
        </div>
      ) : (
        <div className='grid gap-2 sm:grid-cols-2'>
          <Button type='submit' disabled={total == null || busy || conflict || early}>
            Lập hóa đơn<span className='sr-only'>{` ${owner}`}</span>
          </Button>
          <Button
            type='button'
            variant='outline'
            disabled={total == null || busy || conflict || early}
            onClick={() => send(true)}
          >
            Lập &amp; phòng kế ›
          </Button>
        </div>
      )}
      <p className='text-xs text-muted-foreground'>{`Enter: ${metered ? 'sang ô nước, rồi lập' : 'lập hóa đơn'}. Esc: đóng.`}</p>
    </form>
  )
}
