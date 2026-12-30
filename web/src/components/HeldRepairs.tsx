import { formatMoney } from '@/lib/calc'
import type { HeldRepair } from '@/features/invoices/types'

// Repairs the server does not bill by itself: unticked, with the reason. The owner ticks the ones to charge.
export function HeldRepairs({
  held,
  ticked,
  onChange
}: {
  held: HeldRepair[]
  ticked: number[]
  onChange: (ids: number[]) => void
}) {
  if (!held.length) return null
  return (
    <fieldset className='grid gap-1'>
      <legend className='mb-1 text-sm font-medium'>Sửa chữa chưa tính, tích để tính vào hóa đơn này</legend>
      <div className='rounded-lg border'>
        {held.map((x) => (
          <label key={x.id} className='flex min-h-11 items-center gap-3 border-t px-3 py-1 text-sm first:border-t-0'>
            <input
              type='checkbox'
              className='size-5 shrink-0 accent-brand-700'
              checked={ticked.includes(x.id)}
              onChange={(e) => onChange(e.target.checked ? [...ticked, x.id] : ticked.filter((id) => id !== x.id))}
            />
            <span className='min-w-0 flex-1 [overflow-wrap:anywhere]'>
              {x.title}
              <span className='block text-xs text-muted-foreground'>{x.reason}</span>
            </span>
            <span className='font-semibold tabular-nums'>{formatMoney(x.cost)}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}
