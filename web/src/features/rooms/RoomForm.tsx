import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { api, type ApiError } from '@/lib/api'
import {
  floorFromName,
  floorName,
  formatInt,
  formatMoney,
  MAX_FLOOR,
  MAX_MONEY,
  MAX_READING,
  parseReading,
  parseWhole,
  type WaterMode
} from '@/lib/calc'
import { WATER_MODES } from '@/lib/water'
import { cn } from '@/lib/utils'
import { ErrorBox, Field, NumberInput, selectClass, StaleReload, useAction } from '@/components/forms'
import { feeText, FeeSwitches, type FeeSwitchRow } from '@/components/FeeSwitches'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { openPanel } from '@/components/Dialogs'
import { DepositSection } from './deposit'
import type { FeeItem, RoomRow } from './types'

interface PickRow extends FeeSwitchRow {
  id: number
  standard: number
}

const PER = { meter: 'mỗi m³', person: 'mỗi người', room: 'mỗi phòng' }
const waterText = (mode: WaterMode, price: number) =>
  mode === 'none' ? 'không thu riêng' : `${formatMoney(price)} ${PER[mode]}`

// value() is what the server stores; an amount equal to the fee's own follows it.
function FeePicker({ rows, onChange }: { rows: PickRow[]; onChange: (rows: PickRow[]) => void }) {
  const now = rows.map((r) => ({ ...r, n: parseWhole(feeText(r), MAX_MONEY) ?? 0 }))
  return (
    <fieldset className='fee-picks rounded-xl border bg-card px-4 py-3'>
      <legend className='field-label px-1 text-sm font-medium'>Phí hằng tháng của phòng này</legend>
      {rows.length ? (
        <>
          <FeeSwitches rows={rows} owner='phòng này' onChange={onChange} />
          <p className='fee-sum flex justify-between border-t pt-2 text-sm'>
            Cộng phí mỗi tháng{' '}
            <output className='strong num'>{formatMoney(now.reduce((a, r) => a + (r.on ? r.n : 0), 0))}</output>
          </p>
        </>
      ) : (
        <p className='hint text-sm text-muted-foreground'>Chưa có loại phí nào.</p>
      )}
      <p className='hint text-sm text-muted-foreground'>
        <a href='#/cai-dat' target='_blank' rel='noopener'>
          Thêm hoặc đổi tên loại phí (mở tab mới)
        </a>
      </p>
    </fieldset>
  )
}

function RoomForm({
  room,
  branchId,
  items,
  close,
  onSaved
}: {
  room: RoomRow | null
  branchId: number
  items: FeeItem[]
  close: () => void
  onSaved: () => Promise<void> | void
}) {
  const r = room ?? {
    name: '',
    monthlyRent: 0,
    initialElectric: 0,
    initialWater: 0,
    isActive: true,
    hasInvoices: false,
    floor: 0,
    waterMode: null,
    waterPrice: null
  }
  const [name, setName] = useState(r.name)
  const [floor, setFloor] = useState(r.floor)
  const [picked, setPicked] = useState(false) // a new room's floor follows its name until the owner picks one
  const [rent, setRent] = useState(formatInt(r.monthlyRent))
  const [ie, setIe] = useState(formatInt(r.initialElectric))
  const [iw, setIw] = useState(formatInt(r.initialWater))
  const savedPrice = (mode: WaterMode | '') => (mode && mode === r.waterMode ? formatInt(r.waterPrice ?? 0) : '')
  const [own, setOwn] = useState<WaterMode | ''>(r.waterMode ?? '') // '': as the branch
  const [wp, setWp] = useState(() => savedPrice(r.waterMode ?? ''))
  const [start, setStart] = useState('')
  const settings = useQuery({
    queryKey: ['settings', branchId, 'room-form'], // not the settings page's key: its data has another shape
    queryFn: () => api<{ waterPrice: number; waterMode: WaterMode }>('GET', `/settings?branchId=${branchId}`)
  })
  const branch = settings.data
  const [needs, setNeeds] = useState(!!room?.needsWaterStart)
  const mode = own || branch?.waterMode
  const before = room?.waterMode || branch?.waterMode
  const askStart = needs && mode === 'meter' // until the next bill by the meter, so a mistyped number can be put right
  const mustStart = before !== 'meter' // an unknown `before` must too
  const priceLabel = WATER_MODES.find((w) => w.mode === own)?.priceLabel
  const [active, setActive] = useState(r.isActive)
  const [fees, setFees] = useState<PickRow[]>(() =>
    items.map((f) => {
      const mine = room ? room.fees.find((x) => x.feeId === f.id) : f
      return { id: f.id, name: f.name, standard: f.amount, amount: mine?.amount ?? f.amount, on: !!mine }
    })
  )
  const { busy, error, stale, run } = useAction()
  const reopen = () =>
    run(async () => {
      const [rooms, types] = await Promise.all([
        api<RoomRow[]>('GET', `/rooms?branchId=${branchId}`),
        api<FeeItem[]>('GET', `/fees?branchId=${branchId}`)
      ])
      const now = rooms.find((x) => x.id === room?.id)
      void onSaved() // the page behind the form
      // over this one, so focus still returns to what opened it
      if (now) openRoomForm(now, types, onSaved, branchId)
      else close()
    })

  const submit = (ev: React.FormEvent) => {
    ev.preventDefault()
    run(async () => {
      const body = {
        name: name.trim(),
        floor,
        fees: fees.map((f) => {
          const n = parseWhole(feeText(f), MAX_MONEY) ?? 0
          return { feeId: f.id, on: f.on, amount: !f.on || n === f.standard ? null : n }
        }),
        monthlyRent: parseWhole(rent, MAX_MONEY),
        initialElectric: parseReading(ie),
        initialWater: parseReading(iw),
        waterMode: own || null,
        waterPrice: !own ? null : own === 'none' ? 0 : parseWhole(wp, MAX_MONEY),
        waterStart: askStart ? parseReading(start) : null,
        isActive: active
      }
      try {
        await (room
          ? api('PUT', `/rooms/${room.id}`, { ...body, version: room.version })
          : api('POST', `/rooms?branchId=${branchId}`, body))
      } catch (e) {
        // the branch's way or the room's newest bill may have changed elsewhere: read both, so the field can appear
        if (room && (e as ApiError).status === 409) {
          const [, rooms] = await Promise.all([
            settings.refetch(),
            api<RoomRow[]>('GET', `/rooms?branchId=${branchId}`).catch(() => [])
          ])
          if (rooms.some((x) => x.id === room.id && x.needsWaterStart)) setNeeds(true)
        }
        throw e
      }
      await onSaved() // before closing: a form opened next must get the saved version
      close()
    })
  }

  return (
    <form onSubmit={submit} className='grid gap-4'>
      <div className='pair grid gap-3 sm:grid-cols-2'>
        <Field label='Tên phòng'>
          <Input
            name='name'
            required
            maxLength={50}
            autoComplete='off'
            value={name}
            onChange={(e) => {
              // the same count as the server's: trimmed, and an unchanged longer name from before the limit passes
              const typed = e.target.value.trim()
              e.target.setCustomValidity(typed.length > 30 && typed !== r.name ? 'Tên phòng tối đa 30 ký tự.' : '')
              setName(e.target.value)
              if (!room && !picked) setFloor(floorFromName(e.target.value))
            }}
          />
        </Field>
        <Field label='Tầng'>
          <select
            className='h-10 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30'
            name='floor'
            value={floor}
            onChange={(e) => {
              setFloor(Number(e.target.value))
              setPicked(true)
            }}
          >
            {Array.from({ length: MAX_FLOOR + 1 }, (_, n) => (
              <option key={n} value={n}>
                {floorName(n)}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <Field label='Tiền thuê mỗi tháng (đ)'>
        <NumberInput name='monthlyRent' value={r.monthlyRent} max={MAX_MONEY} onChange={setRent} />
      </Field>
      <div className={cn('pair grid gap-3', priceLabel && 'sm:grid-cols-2')}>
        <Field label='Tính tiền nước'>
          <select
            className={cn(selectClass, 'h-11')}
            name='waterMode'
            value={own}
            onChange={(e) => {
              const next = e.target.value as WaterMode | ''
              setOwn(next)
              setWp(savedPrice(next))
            }}
          >
            <option value=''>
              {branch?.waterMode ? `Như cả nhà (${waterText(branch.waterMode, branch.waterPrice)})` : 'Như cả nhà'}
            </option>
            {WATER_MODES.map((w) => (
              <option key={w.mode} value={w.mode}>
                {w.name}
              </option>
            ))}
          </select>
        </Field>
        {priceLabel && (
          <Field label={priceLabel}>
            <NumberInput key={own} name='waterPrice' value={wp} max={MAX_MONEY} onChange={setWp} className='h-11' />
          </Field>
        )}
      </div>
      {askStart && (
        <Field
          label='Số nước đang có trên đồng hồ (m³)'
          hint={
            mustStart
              ? 'Để không tính nhầm phần nước đã dùng trước đó.'
              : 'Chỉ nhập khi cần sửa số đã gõ lúc đổi về đồng hồ.'
          }
        >
          <NumberInput
            name='waterStart'
            value={start}
            max={MAX_READING}
            onChange={setStart}
            required={mustStart}
            className='h-11'
          />
        </Field>
      )}
      <FeePicker rows={fees} onChange={setFees} />
      {r.hasInvoices ? (
        <p className='hint text-sm text-muted-foreground'>
          {`Đồng hồ lúc đầu: điện ${formatInt(r.initialElectric)}, nước ${formatInt(r.initialWater)}. Phòng đã có hóa đơn nên không sửa được số này.`}
        </p>
      ) : (
        <div className='pair grid gap-3 sm:grid-cols-2'>
          <Field label='Số điện ban đầu (kWh)'>
            <NumberInput name='initialElectric' value={r.initialElectric} max={MAX_READING} onChange={setIe} />
          </Field>
          {/* whatever the way: a later switch to the meter bills from it */}
          <Field label='Số nước ban đầu (m³)'>
            <NumberInput name='initialWater' value={iw} max={MAX_READING} onChange={setIw} />
          </Field>
        </div>
      )}
      <label className='check flex min-h-10 items-center gap-2.5 text-sm font-medium'>
        <input
          className='size-4 accent-brand-700'
          type='checkbox'
          checked={active}
          onChange={(e) => setActive(e.target.checked)}
        />
        Phòng đang cho thuê
      </label>
      <ErrorBox message={error} />
      <StaleReload show={stale} onReload={reopen} />
      <div className='actions flex gap-2'>
        <Button type='submit' disabled={busy}>
          Lưu phòng
        </Button>
        <Button variant='outline' type='button' onClick={close}>
          Hủy
        </Button>
      </div>
    </form>
  )
}

export function openRoomForm(
  room: RoomRow | null,
  items: FeeItem[],
  onSaved: () => Promise<void> | void,
  branchId = room?.branchId ?? 0
) {
  const modal = openPanel(
    room ? `Sửa phòng ${room.name}` : 'Thêm phòng',
    <>
      <RoomForm
        key={room?.id ?? 'new'}
        room={room}
        branchId={branchId}
        items={items}
        close={() => modal.close()}
        onSaved={onSaved}
      />
      {room && <DepositSection key={`deposit-${room.id}`} roomId={room.id} tenants={room.tenants} />}
    </>
  )
}
