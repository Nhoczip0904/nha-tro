import { Minus, Plus } from 'lucide-react'
import { formatInt, formatMoney, type WaterMode } from '@/lib/calc'
import { Icon } from '@/lib/icons'
import { MAX_PEOPLE } from '@/lib/water'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { headcount } from './readings'

const Title = ({ text }: { text: string }) => (
  <span className='inline-flex items-center gap-1.5 text-sm font-medium'>
    <Icon name='drop' size={16} />
    {text}
  </span>
)

// What stands where the water reading would be when no meter counts it. Nothing at all when water is not billed.
export function WaterField({
  mode,
  price,
  people,
  onPeople,
  label = 'Nước, số người'
}: {
  mode: WaterMode | undefined
  price: number
  people: string // as typed
  onPeople: (people: string) => void
  label?: string // the accessible name of the number
}) {
  if (mode === 'room') {
    return (
      <div className='grid min-w-0 content-start gap-1'>
        <Title text='Nước' />
        <span className='text-sm text-muted-foreground tabular-nums'>{`Cố định ${formatMoney(price)} mỗi tháng`}</span>
      </div>
    )
  }
  if (mode !== 'person') return null
  const n = headcount(people)
  const step = (delta: number) => onPeople(String(n == null ? 1 : Math.min(MAX_PEOPLE, Math.max(1, n + delta))))
  const button = (name: string, delta: number, icon: React.ReactNode) => (
    <Button
      type='button'
      variant='outline'
      size='icon'
      className='size-11 shrink-0'
      aria-label={name}
      onClick={() => step(delta)}
    >
      {icon}
    </Button>
  )
  return (
    <div className='grid min-w-0 content-start gap-1'>
      <Title text='Nước, số người' />
      <div className='flex items-center gap-1'>
        {button('Bớt một người', -1, <Minus />)}
        <Input
          name='waterPeople'
          type='number'
          min={1}
          max={MAX_PEOPLE}
          step={1}
          inputMode='numeric'
          aria-label={label}
          className='h-11 w-14 min-w-0 px-1 text-center text-lg font-semibold tabular-nums'
          value={people}
          onChange={(e) => onPeople(e.target.value)}
        />
        {button('Thêm một người', 1, <Plus />)}
      </div>
      <span className='text-xs text-muted-foreground tabular-nums empty:hidden'>
        {n != null && `${n} người × ${formatInt(price)} đ`}
      </span>
    </div>
  )
}
