import { useEffect, useRef, useState, type FormEvent } from 'react'
import { api } from '@/lib/api'
import {
  byMeter,
  evaluate,
  formatDate,
  formatInt,
  formatMoney,
  formatMonth,
  lastPaidOn,
  parseReading,
  readFees,
  roundTotal,
  usageWarning,
  waterFixed,
  type Fee,
  type FeeRow
} from '@/lib/calc'
import { Button } from '@/components/ui/button'
import { ErrorBox, Meter, ReadingInput, StaleReload, UsageNote, useAction } from '@/components/forms'
import { FeesEditor } from '@/components/FeesEditor'
import { FeeSwitches, feeText, type FeeSwitchRow } from '@/components/FeeSwitches'
import { confirmDialog } from '@/components/Dialogs'
import { toast } from '@/components/Toast'
import { cn } from '@/lib/utils'
import { headcount } from './readings'
import type { Invoice } from './types'
import { WaterField } from './WaterField'

// The fee types as switches, matched by name; anything else on the invoice stays an editable line.
// A switched-off fee offers the room's own amount; `add` names the ones to switch on for the owner.
function splitFees(fees: Fee[], types: Fee[], roomFees: Fee[], add: Fee[]) {
  const other = [...fees]
  const rows: FeeSwitchRow[] = types.map((t) => {
    const i = other.findIndex((f) => f.name === t.name && f.incidentId == null) // a repair stays its own line
    const mine = i >= 0 ? other.splice(i, 1)[0] : null
    const usual = roomFees.find((f) => f.name === t.name)
    return { name: t.name, amount: (mine ?? usual ?? t).amount, on: !!mine || add.some((f) => f.name === t.name) }
  })
  return { rows, other }
}

// Edit one invoice in the side panel: old and new readings, the new total beside the old one, delete at the bottom.
// The server only takes readings and fees, so prices and rent are shown, not edited.
export function EditPanel({
  inv,
  types,
  roomFees,
  add,
  onClose,
  onSaved,
  onDeleted,
  onReload
}: {
  inv: Invoice
  types: Fee[]
  roomFees: Fee[]
  add: Fee[]
  onClose: () => void
  onSaved: () => Promise<void>
  onDeleted: () => Promise<void>
  onReload: () => Promise<void> // refetch, then draw this form anew
}) {
  const owner = `phòng ${inv.roomName}`
  const [split] = useState(() => splitFees(inv.fees, types, roomFees, add))
  // as the form opened: a later refetch must not let typed-over values pass for current ones
  const [version] = useState(inv.version)
  const [e, setE] = useState(String(inv.newElectric))
  const [w, setW] = useState(String(inv.newWater))
  const metered = byMeter(inv.waterMode) // an invoice keeps its own way of billing water
  const [people, setPeople] = useState(String(inv.waterPeople))
  const heads = inv.waterMode === 'person' ? headcount(people) : null
  const [monthly, setMonthly] = useState(split.rows)
  const [initialExtra] = useState<FeeRow[]>(() =>
    split.other.map((f) => ({ name: f.name, amount: formatInt(f.amount), incidentId: f.incidentId }))
  )
  const [extra, setExtra] = useState(initialExtra)
  const { busy, error, stale, run } = useAction()
  const form = useRef<HTMLFormElement>(null)
  const submitBtn = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    ;(add.length
      ? submitBtn.current
      : (form.current?.querySelector<HTMLElement>('input:enabled') ?? submitBtn.current)
    )?.focus()
  }, [add.length])

  const place = (f: { name: string }) => {
    const i = inv.fees.findIndex((x) => x.name === f.name)
    return i < 0 ? inv.fees.length : i
  } // keep the order already on the slip
  const base = {
    rent: inv.rent,
    oldElectric: inv.oldElectric,
    oldWater: inv.oldWater,
    electricPrice: inv.electricPrice,
    waterPrice: inv.waterPrice,
    waterMode: inv.waterMode,
    waterFixed: waterFixed(inv.waterMode ?? 'meter', inv.waterPrice, heads, inv.days, inv.monthDays)
  }
  const all = [...monthly.filter((m) => m.on).map((m) => ({ name: m.name, amount: feeText(m) })), ...extra].sort(
    (a, b) => place(a) - place(b)
  )
  const r =
    inv.waterMode === 'person' && heads == null
      ? { total: null, problem: 'Số người từ 1 đến 99.' }
      : evaluate(base, e, w, all)
  // As the server does it: an invoice from before the rule (no rounding recorded) is never rounded.
  const total = r.total == null || inv.rounding == null ? r.total : roundTotal(r.total)
  const rounding = total == null ? 0 : total - r.total!
  const [ne, nw] = [parseReading(e), parseReading(w)]
  const warning =
    inv.isLatest &&
    usageWarning(
      inv.previous,
      ne == null ? null : ne - inv.oldElectric,
      !metered || nw == null ? null : nw - inv.oldWater,
      inv.days
    )
  const removed = inv.fees.filter(
    (f) =>
      f.incidentId != null && !extra.some((x) => x.incidentId === f.incidentId && (x.name.trim() || x.amount.trim()))
  )

  const submit = (ev: FormEvent) => {
    ev.preventDefault()
    if (r.total == null || busy) return
    void run(async () => {
      const saved = await api<Invoice>('PUT', `/invoices/${inv.id}`, {
        version,
        newElectric: parseReading(e),
        newWater: metered ? parseReading(w) : null,
        ...(heads != null && { waterPeople: heads }),
        // The key on every line, or the server refuses an invoice that has repairs.
        fees: readFees(all).fees!.map((f) => ({ ...f, incidentId: f.incidentId ?? null }))
      })
      await onSaved()
      toast(`Đã sửa hóa đơn phòng ${inv.roomName}: ${formatMoney(saved.total)}.`)
    })
  }

  const askDelete = async () => {
    const ok = await confirmDialog({
      title: `Xóa hóa đơn phòng ${inv.roomName} tháng ${formatMonth(inv.month)}?`,
      body: inv.closing
        ? 'Hóa đơn trả phòng bị xóa hẳn và không lập lại được. Hóa đơn tiếp theo của phòng sẽ tính từ ngày 1 hoặc từ ngày người thuê vào ở.'
        : `Hóa đơn bị xóa hẳn và không khôi phục được. Bạn có thể lập lại bằng cách nhập số điện${metered ? ' nước' : ''} mới.`,
      okText: 'Xóa hóa đơn'
    })
    if (!ok) return
    void run(async () => {
      await api('DELETE', `/invoices/${inv.id}`)
      await onDeleted()
    })
  }

  return (
    <form ref={form} className='grid gap-4' onSubmit={submit}>
      <p className='text-sm text-muted-foreground'>{`${inv.tenantName}, tháng ${formatMonth(inv.month)}. Giữ giá điện nước lúc lập hóa đơn.`}</p>
      {inv.paid > 0 && (
        <p className='rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200'>{`Khách đã trả ${formatMoney(inv.paid)} (lần cuối ngày ${formatDate(lastPaidOn(inv.payments))}). Tăng hóa đơn thì phần thêm còn nợ; không giảm được xuống dưới số đã trả.`}</p>
      )}
      {!inv.isLatest && (
        <p className='text-sm text-muted-foreground'>
          {metered
            ? 'Phòng đã có hóa đơn tháng sau nên không đổi được số điện nước, chỉ sửa được phí.'
            : `Phòng đã có hóa đơn tháng sau nên không đổi được số điện, chỉ sửa được phí${inv.waterMode === 'person' ? ' và số người' : ''}.`}
        </p>
      )}
      <div className={cn('grid gap-3', inv.waterMode !== 'none' && 'grid-cols-2')}>
        <Meter kind='Điện' unit='kWh' old={inv.oldElectric}>
          <ReadingInput
            name='newElectric'
            label='Số điện mới'
            value={e}
            disabled={!inv.isLatest}
            onChange={(ev) => setE(ev.target.value)}
          />
        </Meter>
        {metered ? (
          <Meter kind='Nước' unit='m³' old={inv.oldWater}>
            <ReadingInput
              name='newWater'
              label='Số nước mới'
              value={w}
              disabled={!inv.isLatest}
              onChange={(ev) => setW(ev.target.value)}
            />
          </Meter>
        ) : (
          <WaterField mode={inv.waterMode} price={inv.waterPrice} people={people} onPeople={setPeople} />
        )}
      </div>
      <UsageNote text={warning ? warning.line : undefined} />
      <dl className='grid gap-1 text-sm text-muted-foreground'>
        <div className='flex justify-between'>
          <dt>{inv.waterMode === 'none' ? 'Giá điện' : 'Giá điện / nước'}</dt>
          <dd className='tabular-nums'>{`${formatInt(inv.electricPrice)}${inv.waterMode === 'none' ? '' : ` / ${formatInt(inv.waterPrice)}`} đ`}</dd>
        </div>
        <div className='flex justify-between'>
          <dt>Tiền phòng</dt>
          <dd className='tabular-nums'>{formatMoney(inv.rent)}</dd>
        </div>
        {!!rounding && (
          <div className='flex justify-between'>
            <dt>Làm tròn</dt>
            <dd className='tabular-nums'>{formatMoney(rounding)}</dd>
          </div>
        )}
      </dl>
      <fieldset className='grid'>
        <legend className='text-sm font-semibold'>Các khoản phí của hóa đơn này</legend>
        <FeeSwitches rows={monthly} owner={owner} onChange={setMonthly} />
        <FeesEditor initial={initialExtra} label={owner} onChange={setExtra} max={40 - split.rows.length} />
        {removed.map((f) => (
          <p key={f.incidentId} role='status' className='mt-2 text-sm text-amber-800 dark:text-amber-300'>
            {`Đã bỏ dòng sửa chữa "${f.name}": khoản này sẽ được tính lại vào hóa đơn sau.`}
          </p>
        ))}
      </fieldset>
      <p className='flex flex-wrap items-baseline justify-between gap-2 rounded-lg bg-muted/50 px-3 py-2'>
        <span className='font-semibold'>Tổng mới</span>
        <span className='flex items-baseline gap-2'>
          <s className='text-sm text-muted-foreground tabular-nums'>{formatMoney(inv.total)}</s>
          <output className='total text-2xl font-bold tabular-nums' aria-live='polite'>
            {total == null ? '' : formatMoney(total)}
          </output>
        </span>
      </p>
      <p className='text-sm text-amber-800 empty:hidden dark:text-amber-300' role='status'>
        {r.problem || ''}
      </p>
      <ErrorBox message={error} />
      <StaleReload show={stale} onReload={() => run(onReload)} />
      <div className='grid grid-cols-2 gap-2'>
        <Button ref={submitBtn} type='submit' disabled={r.total == null || busy}>
          Lưu thay đổi
        </Button>
        <Button type='button' variant='outline' onClick={onClose}>
          Hủy
        </Button>
      </div>
      {!inv.canDelete && (
        <p className='text-xs text-muted-foreground'>Chỉ xóa được hóa đơn mới nhất của phòng, khi chưa thu.</p>
      )}
      {inv.canDelete && (
        <Button
          type='button'
          variant='ghost'
          className='text-destructive hover:text-destructive'
          disabled={busy}
          onClick={() => {
            void askDelete()
          }}
        >
          Xóa hóa đơn<span className='sr-only'>{` ${owner}`}</span>
        </Button>
      )}
    </form>
  )
}
