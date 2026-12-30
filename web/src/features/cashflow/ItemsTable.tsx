import { useEffect, useRef } from 'react'
import { api } from '@/lib/api'
import { useBranch, type Branch } from '@/lib/branch-store'
import { formatMoney, shortDate } from '@/lib/calc'
import { useMonth } from '@/lib/month-store'
import { ErrorBox, useAction } from '@/components/forms'
import { usePhone } from '@/components/media'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { openPowerBillForm, type PowerBillData } from '@/features/invoices/PowerBill'
import { useCareTarget } from '@/features/care/target'
import { openExpenseForm } from './ExpenseForm'
import type { CashflowData, CashItem } from './types'

type Refresh = () => Promise<CashflowData | undefined>

// The invoices screen's power bill form, opened from here: a save or a reload also refreshes this page.
export function usePowerBillOpener(month: string, refresh: Refresh) {
  const { busy, error, run } = useAction()
  const here = useRef(true)
  useEffect(() => {
    here.current = true
    return () => {
      here.current = false
    }
  }, [])
  const open = (branchId: number) =>
    run(async () => {
      // what is on screen at the click; a slow answer must not pop up over another page, month or branch
      const screen = () => `${useMonth.getState().month} ${useBranch.getState().branchId}`
      const asked = screen()
      const load = () => api<PowerBillData>('GET', `/power-bill?branchId=${branchId}&month=${month}`)
      const bill = await load()
      if (!here.current || screen() !== asked) return
      openPowerBillForm({ month, branchId }, bill, async () => {
        await refresh()
        return load()
      })
    })
  return { busy, error, open }
}

const sourceText = (i: CashItem) =>
  i.source === 'power'
    ? 'Từ hóa đơn điện lực'
    : i.source === 'repair'
      ? 'Từ sự cố'
      : i.repeats
        ? 'Lặp hằng tháng'
        : 'Nhập tay'

const Source = ({ item }: { item: CashItem }) =>
  item.source === 'expense' && !item.repeats ? (
    <span className='text-muted-foreground'>{sourceText(item)}</span>
  ) : (
    <Badge variant='secondary'>{sourceText(item)}</Badge>
  )

const Name = ({ item }: { item: CashItem }) => (
  <>
    <span className='block font-semibold'>{item.name}</span>
    {item.note && item.note !== item.name && <span className='block text-muted-foreground'>{item.note}</span>}
  </>
)

// The expenses: a table, a list on phones. "Sửa" opens the place each one is kept in.
export function ItemsTable({
  items,
  month,
  branches,
  refresh
}: {
  items: CashItem[]
  month: string
  branches: Branch[]
  refresh: Refresh
}) {
  const phone = usePhone()
  const power = usePowerBillOpener(month, refresh)

  const edit = (item: CashItem) => {
    const label = (
      <>
        Sửa <span className='sr-only'>{item.name}</span>
      </>
    )
    if (item.source === 'repair') {
      return (
        <Button asChild variant='outline' className='h-11'>
          <a
            href='#/phong'
            onClick={(e) => {
              if (e.ctrlKey || e.metaKey || e.shiftKey) return
              useCareTarget.setState({ target: { section: 'repairs', roomIds: [item.roomId!] } })
            }}
          >
            {label}
          </a>
        </Button>
      )
    }
    return (
      <Button
        type='button'
        variant='outline'
        className='h-11'
        disabled={item.source === 'power' && power.busy}
        onClick={() =>
          item.source === 'power'
            ? power.open(item.branchId!)
            : openExpenseForm({ month, branchId: item.branchId, branches, item, refresh })
        }
      >
        {label}
      </Button>
    )
  }

  if (!items.length) {
    return (
      <p className='rounded-xl border border-dashed bg-card p-6 text-muted-foreground'>
        Chưa ghi khoản chi nào trong tháng này.
      </p>
    )
  }
  const key = (i: CashItem) => `${i.source}-${i.id ?? i.branchId}`
  return (
    <div className='grid min-w-0 gap-2'>
      <Card className='gap-0 py-0'>
        {phone ? (
          <ul className='divide-y'>
            {items.map((i) => (
              <li key={key(i)} className='flex items-center gap-2 px-3 py-2 text-sm'>
                <div className='min-w-0 flex-1 [overflow-wrap:anywhere]'>
                  <Name item={i} />
                  <span className='block text-muted-foreground'>
                    {i.source === 'expense' && !i.repeats ? i.date && shortDate(i.date) : sourceText(i)}
                  </span>
                </div>
                <span className='font-semibold whitespace-nowrap tabular-nums'>{formatMoney(i.amount)}</span>
                {edit(i)}
              </li>
            ))}
          </ul>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className='px-4'>Khoản chi</TableHead>
                <TableHead>Ngày</TableHead>
                <TableHead>Nguồn</TableHead>
                <TableHead className='text-right'>Số tiền</TableHead>
                <TableHead className='px-4'>
                  <span className='sr-only'>Sửa</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((i) => (
                <TableRow key={key(i)}>
                  <TableCell className='px-4 whitespace-normal [overflow-wrap:anywhere]'>
                    <Name item={i} />
                  </TableCell>
                  <TableCell className='tabular-nums'>{i.date && shortDate(i.date)}</TableCell>
                  <TableCell>
                    <Source item={i} />
                  </TableCell>
                  <TableCell className='text-right font-semibold tabular-nums'>{formatMoney(i.amount)}</TableCell>
                  <TableCell className='px-4 text-right'>{edit(i)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </Card>
      <ErrorBox message={power.error} />
    </div>
  )
}
