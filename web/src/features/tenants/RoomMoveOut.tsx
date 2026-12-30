import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { openPanel } from '@/components/Dialogs'
import { DateField, ErrorBox, StaleReload, useAction } from '@/components/forms'
import { toast } from '@/components/Toast'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { formatMoney, formatMonth, today } from '@/lib/calc'
import { queryClient } from '@/lib/query-client'
import { debtsKey } from '@/features/invoices/money'
import { debtKey, type Debt, type Deposit } from '@/features/invoices/types'
import { DepositResult, rereadDebts, useDepositSettle } from '@/features/rooms/deposit'
import { useClosingBill } from './ClosingBill'

interface Room {
  id: number
  version: number
  name: string
  isActive: boolean
  tenants: { id: number; name: string; isMain?: boolean }[]
}

// Everyone in the room leaves on one day, with at most one closing invoice. onDone reloads the opener's screen (default: every query).
// focus: selectors to try, in order, when the opener is gone afterwards (the room is empty, so its button vanished).
export function openRoomMoveOut(room: Room, onDone?: () => Promise<void> | void, focus: string[] = []) {
  const panel = openPanel(
    `Trả cả phòng ${room.name}?`,
    <RoomMoveOutForm room={room} close={() => panel.close()} onDone={onDone} focus={focus} />
  )
}

// Leaving does not wait for the debt, and does not erase it: the owner is told before pressing.
function RoomDebt({ roomId }: { roomId: number }) {
  const q = useQuery({
    queryKey: debtsKey(null),
    queryFn: () => api<Debt[]>('GET', '/debts'),
    refetchOnMount: 'always'
  })
  if (q.isError) {
    return (
      <p role='status' className='text-sm text-muted-foreground'>
        Không kiểm tra được số nợ của phòng. Xem lại ở Tổng quan.
      </p>
    )
  }
  if (q.isPending) {
    return (
      <p role='status' className='text-sm text-muted-foreground'>
        Đang kiểm tra nợ của phòng…
      </p>
    )
  }
  const owing = Array.isArray(q.data) ? q.data.filter((d) => d.roomId === roomId) : []
  if (!owing.length) return null
  return (
    <div role='group' aria-label='Phòng còn nợ' className='grid gap-1 rounded-lg border p-3 text-sm'>
      <p className='font-semibold text-owe-text tabular-nums'>
        {`Còn nợ ${formatMoney(owing.reduce((a, d) => a + d.total, 0))}`}
      </p>
      <ul className='grid gap-1 [overflow-wrap:anywhere]'>
        {owing.map((d) => (
          <li key={debtKey(d)}>
            {`${d.tenantName}: tháng ${[...new Set(d.months.map((m) => formatMonth(m.month)))].join(', ')}, ${formatMoney(d.total)}`}
          </li>
        ))}
      </ul>
      <p className='text-muted-foreground'>Nợ được giữ lại sau khi trả phòng.</p>
    </div>
  )
}

function RoomMoveOutForm({
  room,
  close,
  onDone,
  focus
}: {
  room: Room
  close: () => void
  onDone?: () => Promise<void> | void
  focus: string[]
}) {
  const [when, setWhen] = useState(today())
  const { busy, error, stale, run } = useAction()
  const reopen = () =>
    run(async () => {
      const now = (await api<Room[]>('GET', '/rooms')).find((r) => r.id === room.id)
      await (onDone ? onDone() : queryClient.invalidateQueries())
      void queryClient.invalidateQueries({ queryKey: ['tenants', 'pending'] })
      if (now?.tenants.length) openRoomMoveOut(now, onDone, focus)
      else close()
    })
  const bill = useClosingBill({ roomId: room.id, roomName: room.name }, when, room.isActive, true)
  // The closing bill is made out to the main tenant.
  const main = room.tenants.find((t) => t.isMain)
  const to = main ?? room.tenants[0]
  const deposit = useDepositSettle(
    room.id,
    room.tenants,
    room.isActive && bill.total !== undefined
      ? { name: to?.name ?? '', tenantId: main?.id, total: bill.total }
      : undefined
  )
  const [settled, setSettled] = useState<Deposit | null>(null)

  const finish = () => {
    close()
    setTimeout(() => {
      if (document.activeElement && document.activeElement !== document.body) return
      for (const sel of focus) {
        const el = document.querySelector<HTMLElement>(sel)
        if (el) return el.focus()
      }
    }, 50) // after the dialog has given focus back
  }
  if (settled) {
    return (
      <div className='grid gap-4'>
        <DepositResult roomId={room.id} leaving={room.tenants} deposit={settled} />
        <Button type='button' autoFocus className='h-11 justify-self-start' onClick={finish}>
          Xong
        </Button>
      </div>
    )
  }
  return (
    <form
      className='grid gap-4'
      onSubmit={(ev) => {
        ev.preventDefault()
        void run(async () => {
          if (!when) throw new Error('Chọn ngày trả phòng.')
          const wanted = room.isActive ? bill.read() : null
          const settle = deposit.read()
          const here = (await api<{ id: number; tenants: { id: number }[] }[]>('GET', '/rooms')).find(
            (r) => r.id === room.id
          )
          const ids = (l: { id: number }[]) =>
            l
              .map((t) => t.id)
              .sort()
              .join()
          if (ids(here?.tenants ?? []) !== ids(room.tenants)) {
            throw new Error('Người trong phòng đã thay đổi. Hãy tải lại trang.')
          }
          const res = await rereadDebts(
            api<{ closingInvoiceId: number | null; deposit?: Deposit | null }>('POST', `/rooms/${room.id}/move-out`, {
              version: room.version,
              movedOn: when,
              bill: wanted?.bill ?? null,
              ...(settle && { deposit: settle })
            })
          )
          // With a settlement the form stays open to show what the server did.
          if (res.deposit) {
            setSettled(res.deposit)
          }
          void queryClient.invalidateQueries({ queryKey: ['debts'] })
          void queryClient.invalidateQueries({ queryKey: ['incidents'] })
          // before closing: a form opened next must get the saved version
          await (onDone ? onDone() : queryClient.invalidateQueries())
          if (!res.deposit) finish()
          if (res.closingInvoiceId && wanted) {
            toast(`Đã trả phòng ${room.name} và lập hóa đơn trả phòng: ${formatMoney(wanted.total)}.`)
          }
        })
      }}
    >
      <div className='grid gap-1 text-sm'>
        <p>Những người sẽ rời phòng {room.name}:</p>
        <ul className='list-disc pl-5 font-medium'>
          {room.tenants.map((t) => (
            <li key={t.id}>{t.name}</li>
          ))}
        </ul>
        <p className='text-muted-foreground'>Thông tin của họ vẫn được giữ. Phòng {room.name} sẽ thành phòng trống.</p>
      </div>
      <RoomDebt roomId={room.id} />
      <DateField label='Ngày trả phòng' value={when} onChange={setWhen} hint='' />
      {room.isActive && bill.el}
      {!bill.badDate && deposit.el}
      <ErrorBox message={error} />
      <StaleReload show={stale} onReload={reopen} />
      <div className='flex flex-wrap gap-2'>
        <Button type='submit' variant='destructive' disabled={busy}>
          Trả cả phòng
        </Button>
        <Button type='button' variant='outline' onClick={close}>
          Giữ lại
        </Button>
      </div>
    </form>
  )
}
