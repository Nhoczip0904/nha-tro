import { useState, type MouseEvent, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { ErrorBox } from '@/components/forms'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { api } from '@/lib/api'
import { branchQuery, useBranch } from '@/lib/branch-store'
import { today, type RoomInfo } from '@/lib/calc'
import { cn } from '@/lib/utils'
import { contractNotice, type Incident } from './care'
import { INCIDENTS_KEY } from './incidents'
import { useCareTarget } from './target'

const SHOWN = 5

// "Cần để ý" on Tổng quan: contracts ending or ended, and repairs not done yet. Nothing to say, nothing shown.
export function Attention({
  rooms,
  branches
}: {
  rooms: (RoomInfo & { contractTo?: string | null })[]
  branches?: { id: number; name: string }[] // only under "Tất cả" with several
}) {
  const branchId = useBranch((s) => s.branchId)
  const open = useQuery({
    queryKey: [...INCIDENTS_KEY, 'open', branchId],
    queryFn: () => api<Incident[]>('GET', branchQuery('/incidents?open=true', branchId))
  })
  const [all, setAll] = useState(false)
  const now = today()
  const nameOf = (id?: number) => branches?.find((b) => b.id === id)?.name

  const go = (section: 'contract' | 'repairs', roomIds: number[], branch?: number) => (e: MouseEvent) => {
    if (e.ctrlKey || e.metaKey || e.shiftKey) return
    if (branch != null && useBranch.getState().branchId === null) useBranch.getState().enter(branch)
    useCareTarget.setState({ target: { section, roomIds } })
  }

  const contracts = rooms
    .flatMap((r) => {
      const notice = r.contractTo ? contractNotice(r.contractTo, now) : null
      return notice ? [{ r, notice }] : []
    })
    .sort((a, b) => a.r.contractTo!.localeCompare(b.r.contractTo!))
    .map(({ r, notice }) => (
      <Row
        key={`c${r.id}`}
        title={
          <>
            <strong>{r.name}</strong>
            {nameOf(r.branchId) && <span className='text-muted-foreground'> {nameOf(r.branchId)}</span>}
            {r.tenantName && `, ${r.tenantName}`}
          </>
        }
        sub={notice}
        tone={r.contractTo! < now ? 'text-destructive' : 'text-amber-800 dark:text-amber-300'}
        action='Gia hạn'
        what={`hợp đồng ${r.name}`}
        onClick={go('contract', [r.id], r.branchId)}
      />
    ))
  // Xem opens one branch's Phòng page, so under "Tất cả" each branch gets its own row.
  const repairs = (branches?.map((b) => b.id) ?? [undefined]).flatMap((id) => {
    const list = (open.data ?? []).filter((i) => id === undefined || i.branchId === id)
    if (!list.length) return []
    const names = [...new Set(list.map((i) => i.roomName))].sort((a, b) => a.localeCompare(b, 'vi', { numeric: true }))
    const ids = names.map((n) => list.find((i) => i.roomName === n)!.roomId)
    const where = id === undefined ? '' : ` ở ${nameOf(id)}`
    return [
      <Row
        key={`i${id ?? 0}`}
        title={`${list.length} chỗ hỏng chưa sửa${where}`}
        sub={names.join(', ')}
        action='Xem'
        what={`chỗ hỏng chưa sửa${where}`}
        onClick={go('repairs', ids, list[0]!.branchId)}
      />
    ]
  })
  const rows = [...contracts, ...repairs]
  if (!rows.length && !open.isError) return null
  return (
    <Card className='attention gap-2 p-4 sm:p-5'>
      <h2 className='text-base font-semibold'>Cần để ý</h2>
      {open.isError && (
        <div className='flex flex-wrap items-center gap-3'>
          <ErrorBox message={`Chưa xem được chỗ hỏng. ${open.error.message}`} />
          <Button type='button' variant='outline' className='h-11' onClick={() => open.refetch()}>
            Thử lại
          </Button>
        </div>
      )}
      <ul className='m-0 grid list-none p-0'>{all ? rows : rows.slice(0, SHOWN)}</ul>
      {rows.length > SHOWN && (
        <Button type='button' variant='ghost' className='h-11' aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? 'Thu gọn' : `Xem thêm ${rows.length - SHOWN} việc`}
        </Button>
      )}
    </Card>
  )
}

function Row({
  title,
  sub,
  tone = 'text-muted-foreground',
  action,
  what,
  onClick
}: {
  title: ReactNode
  sub: string
  tone?: string // colour of the second line; the words carry the meaning by themselves
  action: string
  what: string // for screen readers: which row the button belongs to
  onClick: (e: MouseEvent) => void
}) {
  return (
    <li className='flex min-h-11 items-center gap-3 border-t py-2 first:border-t-0'>
      <span className='min-w-0 flex-1 [overflow-wrap:anywhere]'>
        <span className='block'>{title}</span>
        <span className={cn('block text-sm', tone)}>{sub}</span>
      </span>
      <Button asChild variant='outline' className='h-11'>
        <a href='#/phong' onClick={onClick}>
          {action}
          <span className='sr-only'> {what}</span>
        </a>
      </Button>
    </li>
  )
}
