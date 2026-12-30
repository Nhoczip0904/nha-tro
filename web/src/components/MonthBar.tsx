import { ChevronLeft, ChevronRight } from 'lucide-react'
import { formatMonth } from '@/lib/calc'
import { useMonth } from '@/lib/month-store'
import { useShortcut } from '@/app/shortcuts'
import { Button } from '@/components/ui/button'

// Moves the shared month; pages read it from useMonth and put it in their query keys. ← → work while it is on screen.
export function MonthBar() {
  const { month, step } = useMonth()
  useShortcut('ArrowLeft', () => step(-1))
  useShortcut('ArrowRight', () => step(1))
  return (
    <div className='monthbar inline-flex items-center gap-1 rounded-full border bg-card p-1 shadow-xs'>
      <Button
        type='button'
        variant='ghost'
        size='icon'
        className='size-10 rounded-full'
        aria-label='Tháng trước'
        onClick={() => step(-1)}
      >
        <ChevronLeft />
      </Button>
      <span className='month-text min-w-28 text-center text-sm font-medium'>
        Tháng{' '}
        <output className='month-label font-semibold tabular-nums' aria-live='polite'>
          {formatMonth(month)}
        </output>
      </span>
      <Button
        type='button'
        variant='ghost'
        size='icon'
        className='size-10 rounded-full'
        aria-label='Tháng sau'
        onClick={() => step(1)}
      >
        <ChevronRight />
      </Button>
    </div>
  )
}
