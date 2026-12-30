import { floorName, groupFloors, type RoomState } from '@/lib/calc'
import { cn } from '@/lib/utils'
import { tileClass } from '@/components/StatusBadge'
import { TileFace } from '@/components/TileFace'
import { draftKey, drafts } from './drafts'

// The rooms by floor, top floor first. A floor's tiles wrap inside its own row, so a long floor never scrolls sideways. Tiles are large on purpose: older eyes.
export function RoomMap({
  rooms,
  month,
  selected,
  closing,
  onPick
}: {
  rooms: RoomState[]
  month: string
  selected: number | null
  closing: Set<number> // rooms with a closing invoice this month
  onPick: (id: number) => void
}) {
  return (
    <div className='grid gap-3 md:gap-1.5'>
      {groupFloors(rooms).map(({ floor, rooms: list }) => (
        <div key={floor} className='flex items-start gap-3 md:items-center md:gap-2'>
          <span className='w-12 shrink-0 pt-3 text-sm font-medium text-muted-foreground md:w-10 md:pt-0 md:text-right'>
            <span className='md:sr-only'>{floorName(floor)}</span>
            <span aria-hidden='true' className='hidden md:inline'>
              {floor === 0 ? 'Trệt' : `T${floor}`}
            </span>
          </span>
          <div className='flex min-w-0 flex-1 flex-wrap gap-2 p-1 md:gap-1.5 md:p-0'>
            {list.map((r) => {
              const draft = drafts.has(draftKey(month, r.id))
              return (
                <button
                  key={r.id}
                  type='button'
                  data-tile={r.id}
                  data-state={r.state}
                  data-draft={draft || undefined}
                  aria-pressed={selected === r.id}
                  title={r.who ?? undefined}
                  onClick={() => onPick(r.id)}
                  className={cn(
                    'relative flex h-[52px] min-w-16 flex-col items-center justify-center gap-0.5 rounded-[10px] border px-2 leading-none outline-none transition focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2',
                    tileClass(r),
                    selected === r.id && 'ring-2 ring-brand-500 ring-offset-2'
                  )}
                >
                  <TileFace room={r} />
                  {closing.has(r.id) && (
                    <span
                      aria-hidden='true'
                      className='absolute -top-1 -right-1 size-3 rounded-full bg-closing ring-1 ring-background'
                    />
                  )}
                  {draft && (
                    <span
                      aria-hidden='true'
                      className='absolute -right-1 -bottom-1 size-3 rounded-full bg-brand-500 ring-1 ring-background'
                    />
                  )}
                </button>
              )
            })}
          </div>
        </div>
      ))}
    </div>
  )
}
