import { Check } from 'lucide-react'
import { formatMoney, formatShortMoney, type RoomState } from '@/lib/calc'
import { cn } from '@/lib/utils'
import { NOTED_TEXT, STATUS_TEXT } from './StatusBadge'

// What a room tile says, the same on the invoice map and on the overview: the name, a short line or two, and the same
// facts in words for a screen reader. full: also write "Trống" / "Không cần lập", where no legend explains the look.
export function TileFace({
  room: r,
  vacant = r.state === 'vacant', // the overview keeps a vacant room that still owes: both facts show
  full,
  nameClass
}: {
  room: Pick<RoomState, 'name' | 'state' | 'amount' | 'who' | 'noted'>
  vacant?: boolean
  full?: boolean
  nameClass?: string
}) {
  const owed = r.state === 'owe' ? (r.amount ?? 0) : null
  const status = [
    vacant && STATUS_TEXT.vacant.toLowerCase(),
    owed != null && `còn nợ ${formatMoney(owed)}`,
    !vacant && owed == null && (r.noted ? NOTED_TEXT : STATUS_TEXT[r.state]).toLowerCase()
  ].filter(Boolean)
  const line = 'text-[11px] font-medium'
  return (
    <>
      <span className={cn('text-[15px] font-bold', nameClass)}>{r.name}</span>
      {full && vacant && (
        <span aria-hidden='true' className={cn(line, 'text-muted-foreground')}>
          Trống
        </span>
      )}
      {owed != null && (
        <span aria-hidden='true' className={cn(line, 'text-owe-text')}>{`nợ ${formatShortMoney(owed)}`}</span>
      )}
      {!vacant && r.state === 'todo' && (
        <span
          aria-hidden='true'
          className={cn(line, r.noted ? 'text-brand-800 dark:text-brand-300' : 'text-[#3A6FB8] dark:text-[#6FA6EE]')}
        >
          {r.noted ? NOTED_TEXT : 'Nhập số'}
        </span>
      )}
      {!vacant && r.state === 'paid' && (
        <span aria-hidden='true' className={cn(line, 'inline-flex items-center gap-0.5')}>
          <Check className='size-3' />
          đã thu
        </span>
      )}
      {full && !vacant && r.state === 'none' && (
        <span aria-hidden='true' className={line}>
          {STATUS_TEXT.none}
        </span>
      )}
      <span className='sr-only'>{`, ${[r.who, ...status].filter(Boolean).join(', ')}`}</span>
    </>
  )
}
