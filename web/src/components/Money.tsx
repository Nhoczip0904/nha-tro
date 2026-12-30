import { formatMoney } from '@/lib/calc'
import { cn } from '@/lib/utils'

// An amount as "1.500.000 đ" with equal-width digits so columns line up.
export const Money = ({ value, className }: { value: number; className?: string }) => (
  <span className={cn('money tabular-nums', className)}>{formatMoney(value)}</span>
)
