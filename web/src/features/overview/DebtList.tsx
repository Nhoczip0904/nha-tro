import { useState, type MouseEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Money } from '@/components/Money'
import { formatInt, monthsText, today } from '@/lib/calc'
import { useBranch, type Branch } from '@/lib/branch-store'
import { useMonth } from '@/lib/month-store'
import { cn } from '@/lib/utils'
import { normalPhone } from '@/lib/phone'
import { CollectForm } from '@/features/invoices/CollectForm'
import { debtKey, type Debt } from '@/features/invoices/types'

const SHOWN = 5

// One person who owes, whatever the month; the collect form opens right under the row. Oldest debt first (the server's order).
function Row({
  d,
  where,
  open,
  onToggle,
  onDone,
  rowClass,
  linkClass
}: {
  d: Debt
  where?: string // the branch's name, under "Tất cả"
  open: boolean
  onToggle: () => void
  onDone: () => void
  rowClass: string
  linkClass: string
}) {
  const months = d.months.map((m) => m.month)
  const call = normalPhone(d.phone)
  const whose = [d.roomName, where, d.tenantName].filter(Boolean).join(' ')
  // To the oldest month still owed, in the room's own branch.
  const see = (e: MouseEvent) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return
    if (useBranch.getState().branchId === null) useBranch.getState().enter(d.branchId)
    useMonth.setState({ month: months[0], room: d.roomId })
  }
  const count = new Set(months).size
  const which = monthsText(months, today().slice(0, 7))
  return (
    <li className={cn(rowClass, 'flex-wrap')} data-debt={debtKey(d)}>
      <span aria-hidden='true' className='size-2.5 shrink-0 rounded-full bg-owe' />
      <span className='min-w-0 flex-1 [overflow-wrap:anywhere]'>
        <a href='#/hoa-don' onClick={see} className='inline-flex min-h-11 items-center font-semibold hover:underline'>
          {`Phòng ${d.roomName}, ${d.tenantName}`}
        </a>
        {where && <span className='text-muted-foreground'>{` · ${where}`}</span>}
        <span className='block text-sm text-muted-foreground'>
          {`Nợ ${count > 1 ? `${formatInt(count)} tháng: ` : ''}${which}${d.partlyPaid ? ', đã trả một phần' : ''}`}
          {d.phone && <span className='tabular-nums'>{` · ${d.phone}`}</span>}
        </span>
      </span>
      <Money value={d.total} className='font-semibold text-owe-text' />
      <span className='flex basis-full justify-end gap-2 sm:basis-auto'>
        {call && (
          <a href={`tel:${call}`} className={linkClass}>
            Gọi <span className='sr-only'>{whose}</span>
          </a>
        )}
        <Button type='button' className='h-11' aria-expanded={open} data-collect onClick={onToggle}>
          Thu tiền <span className='sr-only'>{whose}</span>
        </Button>
      </span>
      {open && <CollectForm debt={d} onDone={onDone} onCancel={onToggle} />}
    </li>
  )
}

export function DebtRows({
  debts,
  branches,
  onDone,
  rowClass,
  linkClass
}: {
  debts: Debt[]
  branches?: Branch[]
  onDone: () => void
  rowClass: string
  linkClass: string
}) {
  const [open, setOpen] = useState('')
  const [all, setAll] = useState(false)
  const shown = all ? debts : debts.filter((d, i) => i < SHOWN || debtKey(d) === open)
  const toggle = (key: string) => {
    setOpen((now) => (now === key ? '' : key))
    // Closing by "Hủy" hands focus back to the row's button.
    if (open === key) document.querySelector<HTMLElement>(`[data-debt="${CSS.escape(key)}"] [data-collect]`)?.focus()
  }
  return (
    <>
      {shown.map((d) => (
        <Row
          key={debtKey(d)}
          d={d}
          where={branches?.find((b) => b.id === d.branchId)?.name}
          open={open === debtKey(d)}
          onToggle={() => toggle(debtKey(d))}
          onDone={() => {
            setOpen('')
            onDone()
          }}
          rowClass={rowClass}
          linkClass={linkClass}
        />
      ))}
      {debts.length > shown.length && (
        <li className={rowClass}>
          <Button type='button' variant='ghost' className='h-11' onClick={() => setAll(true)}>
            {`Xem thêm ${formatInt(debts.length - shown.length)} người nợ`}
          </Button>
        </li>
      )}
    </>
  )
}
