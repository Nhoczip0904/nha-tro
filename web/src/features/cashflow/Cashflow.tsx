import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { branchQuery, useBranch, useBranches } from '@/lib/branch-store'
import { isFutureMonth } from '@/lib/calc'
import { useMonth } from '@/lib/month-store'
import { Page } from '@/app/Page'
import { Load } from '@/components/Load'
import { MonthBar } from '@/components/MonthBar'
import { Icon } from '@/lib/icons'
import { Button } from '@/components/ui/button'
import { AllBranches } from './AllBranches'
import { BranchMonth } from './BranchMonth'
import { openExpenseForm } from './ExpenseForm'
import type { CashflowData } from './types'

// What came in, what went out and what is left: of one branch, or of all of them.
export function Cashflow() {
  const month = useMonth((s) => s.month)
  const branchId = useBranch((s) => s.branchId)
  const branches = useBranches().data ?? []
  const query = useQuery({
    queryKey: ['cashflow', month, branchId],
    queryFn: () => api<CashflowData>('GET', branchQuery(`/cashflow?month=${month}`, branchId))
  })
  const refresh = async () => (await query.refetch({ throwOnError: true })).data
  return (
    <Page
      title='Thu chi'
      right={
        <div className='flex flex-wrap items-center gap-2'>
          <MonthBar />
          <Button
            type='button'
            className='h-11'
            disabled={isFutureMonth(month)}
            onClick={() => openExpenseForm({ month, branchId, branches, refresh })}
          >
            <Icon name='plus' /> Thêm khoản chi
          </Button>
        </div>
      }
    >
      <Load query={query} className='grid gap-4'>
        {(data) =>
          branchId === null ? (
            <AllBranches data={data} branches={branches} refresh={refresh} />
          ) : (
            <BranchMonth data={data} branchId={branchId} branches={branches} refresh={refresh} />
          )
        }
      </Load>
    </Page>
  )
}
