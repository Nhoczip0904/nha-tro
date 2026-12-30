import type { Branch } from '@/lib/branch-store'
import { formatCompactMoney, formatMoney, formatMonth } from '@/lib/calc'
import { useMonth } from '@/lib/month-store'
import { cn } from '@/lib/utils'
import { BarChart } from '@/components/BarChart'
import { ErrorBox } from '@/components/forms'
import { Button } from '@/components/ui/button'
import { Figures } from './Figures'
import { ItemsTable, usePowerBillOpener } from './ItemsTable'
import type { CashflowData, CashPoint } from './types'

// The profit of each month under the chart, in millions.
function Profits({ series, month }: { series: CashPoint[]; month: string }) {
  return (
    <ul aria-label='Lãi từng tháng' className='grid grid-cols-3 gap-2 sm:grid-cols-4 lg:grid-cols-6'>
      {series.map((p) => (
        <li
          key={p.month}
          className={cn('rounded-lg border bg-card px-2 py-1.5 text-center', p.month === month && 'border-primary')}
        >
          <span className='block text-xs text-muted-foreground'>{formatMonth(p.month)}</span>
          <span className={cn('block text-sm font-semibold tabular-nums', p.profit < 0 && 'text-owe-text')}>
            {`${p.profit < 0 ? '-' : ''}${formatCompactMoney(Math.abs(p.profit))}`}
          </span>
        </li>
      ))}
    </ul>
  )
}

export function BranchMonth({
  data,
  branchId,
  branches,
  refresh
}: {
  data: CashflowData
  branchId: number
  branches: Branch[]
  refresh: () => Promise<CashflowData | undefined>
}) {
  const power = usePowerBillOpener(data.month, refresh)
  return (
    <>
      <Figures data={data} />
      {data.powerMissing && (
        <div className='grid gap-2'>
          <div className='flex flex-wrap items-center gap-3 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200'>
            <p role='status' className='flex-[1_1_220px] font-semibold'>
              {`Chưa có tiền điện tháng này, nên ${data.profit < 0 ? 'lỗ đang thấp' : 'lãi đang cao'} hơn thật.`}
            </p>
            <Button
              type='button'
              variant='outline'
              className='h-11 flex-auto text-foreground md:flex-none'
              disabled={power.busy}
              onClick={() => power.open(branchId)}
            >
              Nhập hóa đơn điện
            </Button>
          </div>
          <ErrorBox message={power.error} />
        </div>
      )}
      <section className='grid min-w-0 gap-2'>
        <h2 className='text-base font-semibold'>Các khoản đã chi</h2>
        <ItemsTable items={data.items} month={data.month} branches={branches} refresh={refresh} />
      </section>
      {data.series.some((p) => p.collected || p.spent) && (
        <div className='grid min-w-0 gap-2'>
          <BarChart
            title='Thu chi 12 tháng'
            rows={data.series}
            series={[
              { key: 'collected', label: 'Đã thu', color: 'var(--bar)' },
              { key: 'spent', label: 'Đã chi', color: 'var(--spent)' }
            ]}
            tick={formatCompactMoney}
            tip={formatMoney}
            onSelect={(i) => useMonth.setState({ month: data.series[i]!.month })}
          />
          <Profits series={data.series} month={data.month} />
        </div>
      )}
    </>
  )
}
