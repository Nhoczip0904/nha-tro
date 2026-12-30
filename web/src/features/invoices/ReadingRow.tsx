import { useState, type KeyboardEvent } from 'react'
import { X } from 'lucide-react'
import { byMeter, formatInt, formatMoney, MAX_MONEY, parseReading, parseWhole, waterWords } from '@/lib/calc'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { ErrorBox, ReadingInput, UsageNote } from '@/components/forms'
import { useMonth } from '@/lib/month-store'
import { feeProblem, filled, savedOf, type billOf, type ReadingRowState } from './readings'
import type { PendingBill } from './types'

// Another device saved something else for the room: whose numbers count is the owner's choice.
export function ConflictChoice({
  saved,
  onTheirs,
  onMine
}: {
  saved: PendingBill['saved']
  onTheirs: () => void
  onMine: () => void
}) {
  return (
    <div className={AMBER_BOX}>
      <p className={AMBER_TEXT}>
        {`Máy khác vừa đổi phòng này. Máy kia: ${spell(saved?.newElectric, saved?.newWater, saved?.fees)}.`}
      </p>
      <div className='grid gap-2 sm:grid-cols-2'>
        <Button type='button' className='h-11' onClick={onTheirs}>
          Dùng số của máy kia
        </Button>
        <Button type='button' variant='outline' className='h-11' onClick={onMine}>
          Giữ số của mình
        </Button>
      </div>
    </div>
  )
}

export interface RowView {
  p: PendingBill
  row: ReadingRowState
  bill: ReturnType<typeof billOf>
  conflict: boolean
  own: boolean // monthly fees or days edited in the room's form
}

// Room number and name on the left, the two meters, and on wide screens the sum.
export const ROW_GRID =
  'grid grid-cols-[5.5rem_minmax(0,1fr)_minmax(0,1fr)] items-start gap-x-2 gap-y-2 p-3 md:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)] md:gap-x-3'

export const AMBER_BOX =
  'col-span-full grid gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 dark:bg-amber-950'
export const AMBER_TEXT = 'text-sm text-amber-900 dark:text-amber-200'

// Readings and fees in words: the saved ones (numbers) or the typed ones (text, shown as typed if no number).
type Value = string | number | null | undefined
export const spell = (e: Value, w: Value, fees: { name: string; amount: string | number }[] = []) => {
  const say = (v: Value, format: (n: number) => string) => {
    const n = typeof v === 'string' ? parseWhole(v, MAX_MONEY) : v
    return n == null ? (v ?? '') : format(n)
  }
  return (
    [
      say(e, formatInt) && `điện ${say(e, formatInt)}`,
      say(w, formatInt) && `nước ${say(w, formatInt)}`,
      ...fees.map((f) => `${f.name} ${say(f.amount, formatMoney)}`.trim())
    ]
      .filter(Boolean)
      .join(', ') || 'chưa ghi số'
  )
}

export function ReadingRow({
  view: { p, row, bill, conflict, own },
  note,
  problem,
  asked,
  busy,
  last,
  onChange,
  onEnter,
  onSure,
  onTheirs,
  onMine
}: {
  view: RowView
  note?: string // what the server said about this room
  problem: string // why the row could not be sent
  asked: boolean // Lập was pressed: an unusual reading now needs an answer
  busy: boolean
  last: boolean
  onChange: (patch: Partial<ReadingRowState>) => void
  onEnter: (input: HTMLInputElement) => void
  onSure: () => void
  onTheirs: () => void
  onMine: () => void
}) {
  const [open, setOpen] = useState(false)
  const [refused, setRefused] = useState('') // why Thêm did not take the fee
  const setRoom = useMonth((s) => s.setRoom)
  const who = `phòng ${p.roomName}`
  const adding = open || filled(row.adding)
  const warning = bill.warning
  const metered = byMeter(p.waterMode)

  const add = () => {
    const why = feeProblem([row.adding]) || feeProblem([...row.fees.filter(filled), row.adding])
    setRefused(why)
    if (why) return
    onChange({ fees: [...row.fees, row.adding], adding: { name: '', amount: '' } })
    setOpen(false)
  }
  const addOnEnter = (e: KeyboardEvent) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    add()
  }
  const type = (patch: Partial<ReadingRowState['adding']>) => {
    setRefused('')
    onChange({ adding: { ...row.adding, ...patch } })
  }

  const meter = (kind: 'Điện' | 'Nước') => {
    const electric = kind === 'Điện'
    const typed = electric ? row.e : row.w
    const old = electric ? p.oldElectric : p.oldWater
    const v = parseReading(typed)
    const low = v != null && v < old
    const odd = low || warning?.meter === (electric ? 'electric' : 'water')
    return (
      <div className='grid min-w-0 gap-1'>
        <div className='flex flex-wrap items-baseline justify-between gap-x-1 text-sm'>
          <span className='font-semibold'>{kind}</span>
          <span className='text-muted-foreground tabular-nums'>{`cũ ${formatInt(old)}`}</span>
        </div>
        <ReadingInput
          name={electric ? 'newElectric' : 'newWater'}
          label={`Số ${kind.toLowerCase()} mới ${who}`}
          data-k={`${electric ? 'e' : 'w'}-${p.roomId}`}
          placeholder=''
          enterKeyHint={last && !(electric && metered) ? 'done' : 'next'}
          className={cn('h-12 scroll-mt-20 scroll-mb-56 md:text-lg', odd && 'border-amber-700 dark:border-amber-400')}
          value={typed}
          onChange={(e) => onChange(electric ? { e: e.target.value } : { w: e.target.value })}
          onKeyDown={(e) => {
            if (e.key !== 'Enter') return
            e.preventDefault()
            onEnter(e.currentTarget)
          }}
        />
        <span className={cn('text-right text-sm tabular-nums', low ? AMBER_TEXT : 'text-muted-foreground')}>
          {v != null && (low ? 'nhỏ hơn số cũ' : `dùng ${formatInt(v - old)}`)}
        </span>
      </div>
    )
  }

  return (
    <Card role='group' aria-label={`Phòng ${p.roomName}`} data-room={p.roomId} className={cn(ROW_GRID, 'shadow-none')}>
      <div className='grid min-w-0 content-start justify-items-start'>
        <h2 className='text-xl font-bold [overflow-wrap:anywhere]'>{p.roomName}</h2>
        <p className='text-sm text-muted-foreground [overflow-wrap:anywhere]'>{p.tenantName}</p>
        <Button
          type='button'
          variant='link'
          className='h-11 px-0 font-semibold has-[>svg]:px-0'
          aria-expanded={adding}
          onClick={() => setOpen(!open)}
        >
          + Phí phụ<span className='sr-only'>{` ${who}`}</span>
        </Button>
      </div>
      {meter('Điện')}
      {metered ? (
        meter('Nước')
      ) : (
        <div className='grid min-w-0 content-start gap-1 text-sm'>
          {p.waterMode !== 'none' && (
            <>
              <span className='font-semibold'>Nước</span>
              <span className='text-muted-foreground'>{waterWords(p.waterMode, bill.people)}</span>
            </>
          )}
        </div>
      )}
      <div className='hidden justify-items-end gap-2 md:grid'>
        <span className='text-sm font-semibold'>Tạm tính</span>
        <span className='text-lg font-bold tabular-nums'>{bill.total == null ? '' : formatMoney(bill.total)}</span>
      </div>

      {row.fees.some(filled) && (
        <ul className='col-span-full flex flex-wrap gap-2'>
          {row.fees.map(
            (f, i) =>
              filled(f) && (
                <li key={i} className='flex min-w-0 items-center gap-1 rounded-lg bg-muted pl-3 text-sm'>
                  <span className='min-w-0 [overflow-wrap:anywhere]'>
                    {f.name}{' '}
                    <b className='tabular-nums'>
                      {parseWhole(f.amount, MAX_MONEY) == null
                        ? f.amount
                        : formatMoney(parseWhole(f.amount, MAX_MONEY)!)}
                    </b>
                  </span>
                  <Button
                    type='button'
                    variant='ghost'
                    size='icon'
                    className='size-11'
                    aria-label={`Bỏ phí ${f.name}`}
                    onClick={() => onChange({ fees: row.fees.filter((_, k) => k !== i) })}
                  >
                    <X />
                  </Button>
                </li>
              )
          )}
        </ul>
      )}

      {adding && (
        <div className='col-span-full grid grid-cols-[minmax(0,1fr)_7rem_auto] gap-2'>
          <Input
            aria-label={`Tên phí phụ ${who}`}
            placeholder='Tên khoản phí'
            maxLength={100}
            autoComplete='off'
            className='h-12 scroll-mb-56'
            value={row.adding.name}
            onChange={(e) => type({ name: e.target.value })}
            onKeyDown={addOnEnter}
          />
          <Input
            aria-label={`Số tiền phí phụ ${who}`}
            placeholder='Số tiền'
            inputMode='numeric'
            autoComplete='off'
            className='h-12 scroll-mb-56 text-right tabular-nums'
            value={row.adding.amount}
            onChange={(e) => type({ amount: e.target.value })}
            onKeyDown={addOnEnter}
          />
          <Button type='button' variant='outline' className='h-12' onClick={add}>
            Thêm
          </Button>
        </div>
      )}

      {warning && (
        <div className={AMBER_BOX}>
          <div className={AMBER_TEXT}>
            <UsageNote text={warning.line} />
          </div>
          {asked && !conflict && !own && bill.total != null && (
            <div className='grid grid-cols-2 gap-2'>
              <Button
                type='button'
                className='h-11'
                onClick={(e) => {
                  const card = e.currentTarget.closest('[data-room]')
                  const name = warning.meter === 'water' ? 'newWater' : 'newElectric'
                  const input = card?.querySelector<HTMLInputElement>(`input[name=${name}]`)
                  input?.focus()
                  input?.select()
                }}
              >
                Sửa số
              </Button>
              <Button type='button' variant='outline' className='h-11' disabled={busy} onClick={onSure}>
                Đúng, vẫn lập
              </Button>
            </div>
          )}
        </div>
      )}

      {conflict && <ConflictChoice saved={savedOf(p)} onTheirs={onTheirs} onMine={onMine} />}

      {(own || !!p.heldIncidents?.length) && (
        <div className={cn(AMBER_BOX, 'flex flex-wrap items-center justify-between')}>
          <p className={cn(AMBER_TEXT, 'min-w-0 flex-1')}>
            {own
              ? row.people === undefined
                ? 'Đang sửa phí tháng hoặc số ngày, lập ở form của phòng.'
                : 'Đang sửa số người, lập ở form của phòng.'
              : 'Có khoản sửa chữa chưa rõ ai trả, chưa tính vào đây.'}
          </p>
          <Button variant='outline' className='h-11' asChild>
            <a href='#/hoa-don' onClick={() => setRoom(p.roomId)}>
              Mở phòng
            </a>
          </Button>
        </div>
      )}

      <div className='col-span-full empty:hidden'>
        <ErrorBox message={refused || problem || note || ''} />
      </div>
    </Card>
  )
}
