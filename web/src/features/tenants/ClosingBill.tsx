import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { FeesEditor } from '@/components/FeesEditor'
import { HeldRepairs } from '@/components/HeldRepairs'
import { Meter, ReadingInput } from '@/components/forms'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { api } from '@/lib/api'
import {
  byMeter,
  daysText,
  evaluate,
  formatMoney,
  parseReading,
  prorate,
  readFees,
  roundTotal,
  today,
  waterFixed,
  type Fee,
  type FeeRow,
  type WaterMode
} from '@/lib/calc'
import { cn } from '@/lib/utils'
import { AMBER_BOX, AMBER_TEXT, spell } from '@/features/invoices/ReadingRow'
import { headcount, savedOf } from '@/features/invoices/readings'
import type { HeldRepair, PendingBill, Repair } from '@/features/invoices/types'
import { WaterField } from '@/features/invoices/WaterField'

interface Pend {
  roomId: number
  monthlyRent: number
  oldElectric: number
  oldWater: number
  electricPrice: number // the room's own branch prices
  waterPrice: number
  waterMode?: WaterMode // left out: by the meter
  people?: number // who live there now
  fees: Fee[]
  days: number
  monthDays: number
  incidents?: Repair[]
  heldIncidents?: HeldRepair[]
  saved?: PendingBill['saved'] // noted down for the month; billing the room deletes it
}
interface Wanted {
  bill: {
    newElectric: number | null
    newWater: number | null
    waterMode?: WaterMode
    waterPeople?: number
    fees: Fee[]
    incidentIds?: number[]
  }
  total: number
}

// The "Hóa đơn trả phòng" part of the move-out forms (one person, or the whole room). Only a preview: old readings and days come from the month's pending list, the server decides.
// required: the form takes no empty date. badDate: a date the server would refuse; nothing is worked out for it.
// read() gives null when no bill is wanted or possible, else { bill, total }; it throws a Vietnamese message when the form is not ready.
export function useClosingBill(
  p: { roomId: number | null; roomName: string | null },
  when: string,
  enabled: boolean,
  required = false
) {
  const [on, setOn] = useState(true)
  const [e, setE] = useState('')
  const [w, setW] = useState('')
  const [people, setPeople] = useState<string | null>(null) // null: who lives there now
  const [feeRows, setFeeRows] = useState<FeeRow[]>([])
  const [ticked, setTicked] = useState<number[]>([]) // withheld repairs the owner charges
  const date = when || today()
  const month = date.slice(0, 7)
  const badDate =
    required && !when
      ? 'Chọn ngày trả phòng.'
      : date > today()
        ? 'Ngày trả phòng không được ở tương lai.'
        : date < '2000-01-01'
          ? 'Ngày trả phòng không hợp lệ.'
          : ''
  const pending = useQuery({
    queryKey: ['tenants', 'pending', month],
    enabled: enabled && !badDate,
    queryFn: async () => (await api<{ pending: Pend[] }>('GET', `/invoices?month=${month}`)).pending
  })

  // A failed read is tried again when the date changes, as the old form did.
  useEffect(() => {
    if (!enabled) return
    if (pending.isError) void pending.refetch()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date])

  type Info = { state: 'loading' | 'none' | 'error' | 'date'; text: string } | { state: 'ok'; pend: Pend; days: number }
  let info: Info
  if (badDate) {
    info = { state: 'date', text: badDate }
  } else if (pending.isError) {
    info = { state: 'error', text: `Không tải được số cũ. ${pending.error.message}` }
  } else if (!pending.data) {
    info = { state: 'loading', text: 'Đang tải số cũ…' }
  } else {
    const pend = pending.data.find((x) => x.roomId === p.roomId)
    const days = pend ? Number(date.slice(8)) - (pend.monthDays - pend.days) : 0 // the bill starts where the month's pending period starts
    info = !pend
      ? {
          state: 'none',
          text: 'Tháng này phòng đã có hóa đơn hoặc không còn ngày để tính nên không lập được hóa đơn trả phòng.'
        }
      : days < 1
        ? { state: 'none', text: 'Ngày trả phòng nằm trong khoảng đã có hóa đơn trả phòng trước đó.' }
        : { state: 'ok', pend, days }
  }

  let now: { total: number | null; problem: string | null } = { total: null, problem: null }
  let body
  // The server bills these by itself; one reported after the move-out day stays for later.
  const byThen = (x: Repair) => x.reportedOn <= date
  const held = info.state === 'ok' ? (info.pend.heldIncidents ?? []).filter(byThen) : []
  const repairs =
    info.state === 'ok'
      ? [...(info.pend.incidents ?? []).filter(byThen), ...held.filter((x) => ticked.includes(x.id))]
      : []
  const repairSum = repairs.reduce((a, x) => a + x.cost, 0)
  let total: number | null = null
  let rounding = 0
  let heads: number | null = null
  if (info.state !== 'ok') {
    body = (
      <p className='text-sm text-muted-foreground' role='status'>
        {info.state === 'date' ? 'Chọn ngày trả phòng hợp lệ để xem tạm tính.' : info.text}
      </p>
    )
  } else {
    const { pend, days } = info
    const rent = prorate(pend.monthlyRent, days, pend.monthDays)
    const monthly = pend.fees
      .map((f) => ({ name: f.name, amount: prorate(f.amount, days, pend.monthDays) }))
      .filter((f) => f.amount > 0)
    const fixed = monthly.reduce((a, f) => a + f.amount, 0)
    const mode = pend.waterMode
    const typedPeople = people ?? String(pend.people)
    if (mode === 'person') heads = headcount(typedPeople)
    const water = waterFixed(mode ?? 'meter', pend.waterPrice, heads, days, pend.monthDays)
    now =
      mode === 'person' && heads == null
        ? { total: null, problem: 'Số người từ 1 đến 99.' }
        : evaluate(
            {
              rent,
              oldElectric: pend.oldElectric,
              oldWater: pend.oldWater,
              electricPrice: pend.electricPrice,
              waterPrice: pend.waterPrice,
              waterMode: mode,
              waterFixed: water
            },
            e,
            w,
            [...monthly.map((f) => ({ name: f.name, amount: String(f.amount) })), ...feeRows]
          )
    if (now.total != null) {
      total = roundTotal(now.total + repairSum)
      rounding = total - now.total - repairSum
    }
    const saved = savedOf(pend)
    const noted = saved ? spell(saved.newElectric, saved.newWater, saved.fees) : ''
    body = (
      <>
        {noted && (
          <div className={AMBER_BOX}>
            <p className={AMBER_TEXT}>{`Đã ghi trước: ${noted}. Chưa tính vào đây.`}</p>
          </div>
        )}
        <div className={cn('grid gap-3', mode !== 'none' && 'sm:grid-cols-2')}>
          <Meter kind='Điện' unit='kWh' old={pend.oldElectric}>
            <ReadingInput
              name='newElectric'
              label='Số điện mới lúc trả phòng'
              value={e}
              onChange={(ev) => setE(ev.target.value)}
            />
          </Meter>
          {byMeter(mode) ? (
            <Meter kind='Nước' unit='m³' old={pend.oldWater}>
              <ReadingInput
                name='newWater'
                label='Số nước mới lúc trả phòng'
                enterKeyHint='done'
                value={w}
                onChange={(ev) => setW(ev.target.value)}
              />
            </Meter>
          ) : (
            <WaterField
              mode={mode}
              price={pend.waterPrice}
              people={typedPeople}
              onPeople={setPeople}
              label='Nước, số người lúc trả phòng'
            />
          )}
        </div>
        <FeesEditor initial={feeRows} label={`phòng ${p.roomName}`} onChange={setFeeRows} />
        <p className='text-sm text-muted-foreground'>
          {`Tiền phòng ${daysText(days, pend.monthDays) || 'cả tháng'}: ${formatMoney(rent)}${mode === 'person' || mode === 'room' ? `. Nước: ${formatMoney(water)}` : ''}${fixed ? `. Phí hằng tháng: ${formatMoney(fixed)}` : ''}.`}
        </p>
        <HeldRepairs held={held} ticked={ticked} onChange={setTicked} />
        {repairs.length > 0 && (
          <p className='text-sm text-muted-foreground'>
            {`Sửa chữa tính thêm: ${repairs.map((x) => `${x.title} ${formatMoney(x.cost)}`).join(', ')}.`}
          </p>
        )}
        {!!rounding && <p className='text-sm text-muted-foreground'>{`Làm tròn: ${formatMoney(rounding)}.`}</p>}
        <p className='flex items-baseline justify-between gap-3 rounded-lg bg-brand-50 px-4 py-3 dark:bg-muted'>
          <span className='text-sm font-medium'>Tạm tính</span>
          <output className='total text-xl font-bold tabular-nums' aria-live='polite'>
            {total == null ? '' : formatMoney(total)}
          </output>
        </p>
        <p className='text-sm text-muted-foreground empty:hidden' role='status'>
          {now.problem || ''}
        </p>
      </>
    )
  }

  const el = (
    <fieldset className='grid gap-3 rounded-xl border border-violet-300 bg-violet-50/50 p-4 dark:border-violet-500/40 dark:bg-violet-500/5'>
      <legend className='px-1 text-sm font-semibold'>Hóa đơn trả phòng</legend>
      <div className='flex items-center gap-3'>
        <Switch id='closing-on' checked={on} onCheckedChange={setOn} />
        <Label htmlFor='closing-on'>Lập hóa đơn trả phòng cùng lúc</Label>
      </div>
      <div className='closing grid gap-3' hidden={!on}>
        {body}
      </div>
    </fieldset>
  )
  const read = (): Wanted | null => {
    if (!on || info.state === 'none') return null
    if (info.state === 'date') throw new Error(info.text)
    if (info.state !== 'ok') {
      throw new Error(
        info.state === 'loading'
          ? 'Đang tải số cũ, đợi một chút.'
          : `${info.text} Tắt phần hóa đơn trả phòng để vẫn trả phòng.`
      )
    }
    const metered = byMeter(info.pend.waterMode)
    if (total == null) {
      throw new Error(now.problem || `Nhập số điện${metered ? ', nước' : ''} mới, hoặc tắt phần hóa đơn trả phòng.`)
    }
    const incidentIds = (info.pend.incidents || info.pend.heldIncidents) && repairs.map((x) => x.id)
    return {
      bill: {
        newElectric: parseReading(e),
        newWater: metered ? parseReading(w) : null,
        waterMode: info.pend.waterMode, // as shown: the server refuses when it has changed since
        ...(heads != null && { waterPeople: heads }),
        fees: readFees(feeRows).fees ?? [],
        ...(incidentIds && { incidentIds })
      },
      total
    }
  }
  // The bill this move-out will make, for the deposit's estimate: undefined when none, null while not typed.
  return { el, read, total: !on || info.state === 'none' ? undefined : total, badDate: !!badDate }
}
