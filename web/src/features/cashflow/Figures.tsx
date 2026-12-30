import type { ReactNode } from 'react'
import { addMonth, formatMoney, formatMonth } from '@/lib/calc'
import { cn } from '@/lib/utils'
import { Card } from '@/components/ui/card'
import type { CashflowData } from './types'

// One of the three numbers: a line (label left, amount right) on a phone, a column beside the others from md up.
function Part({
  label,
  amount,
  className,
  amountClass,
  children
}: {
  label: string
  amount: ReactNode
  className?: string
  amountClass?: string
  children?: ReactNode
}) {
  return (
    <div
      className={cn(
        'flex flex-wrap items-baseline justify-between gap-x-3 md:flex-1 md:flex-col md:flex-nowrap md:justify-start',
        className
      )}
    >
      <p className='text-sm text-muted-foreground'>{label}</p>
      <p className={cn('ml-auto font-bold whitespace-nowrap tabular-nums md:ml-0', amountClass)}>{amount}</p>
      <div className='w-full text-sm text-muted-foreground'>{children}</div>
    </div>
  )
}

const Sign = ({ children }: { children: string }) => (
  <span aria-hidden='true' className='hidden self-center text-xl text-muted-foreground md:block'>
    {children}
  </span>
)

// The equation on top: Đã thu − Đã chi = Lãi thực.
export function Figures({ data }: { data: CashflowData }) {
  const loss = data.profit < 0
  const before = addMonth(data.month, -1)
  const prev = data.series.find((p) => p.month === before)
  return (
    <Card
      role='region'
      aria-label='Thu, chi và lãi'
      className='min-w-0 gap-2 px-4 py-4 md:flex-row md:flex-wrap md:items-start md:gap-6 md:px-6'
    >
      <Part label='Đã thu' amount={formatMoney(data.collected)} amountClass='md:text-2xl'>
        {data.outstanding > 0 && <p>{`Khách còn nợ ${formatMoney(data.outstanding)}, chưa tính`}</p>}
        {data.depositKept > 0 && <p>{`Có ${formatMoney(data.depositKept)} giữ lại từ tiền cọc`}</p>}
      </Part>
      <Sign>−</Sign>
      <Part
        label='Đã chi'
        amount={
          <>
            <span aria-hidden='true' className='md:hidden'>
              −{' '}
            </span>
            {formatMoney(data.spent)}
          </>
        }
        amountClass='md:text-2xl'
      >
        {/* every branch together lists only the shared items, so a count would be short there */}
        {data.branches === null && data.items.length > 0 && <p>{`${data.items.length} khoản`}</p>}
      </Part>
      <Sign>=</Sign>
      <Part
        label={loss ? 'Lỗ' : 'Lãi thực'}
        amount={formatMoney(data.profit)}
        amountClass={cn('text-2xl md:text-3xl', loss ? 'text-owe-text' : 'text-brand-700 dark:text-primary')}
        className='border-t pt-2 md:border-t-0 md:pt-0'
      >
        {prev && (prev.collected !== 0 || prev.spent !== 0) && (
          <p>{`Tháng ${formatMonth(before)} ${prev.profit < 0 ? 'lỗ' : 'lãi'} ${formatMoney(Math.abs(prev.profit))}`}</p>
        )}
      </Part>
    </Card>
  )
}
