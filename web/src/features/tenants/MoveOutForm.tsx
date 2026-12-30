import { openPanel } from '@/components/Dialogs'
import { DateField, ErrorBox, Field, selectClass, StaleReload, useAction } from '@/components/forms'
import { toast } from '@/components/Toast'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { formatMoney, today } from '@/lib/calc'
import { queryClient } from '@/lib/query-client'
import type { Deposit } from '@/features/invoices/types'
import { DepositResult, rereadDebts, useDepositSettle } from '@/features/rooms/deposit'
import { useState } from 'react'
import { useClosingBill } from './ClosingBill'
import type { Tenant } from './types'

// Read again before saving: another device may have changed this person since the page was loaded.
export async function fresh(p: Tenant) {
  const now = (await api<Tenant[]>('GET', '/tenants')).find((x) => x.id === p.id)
  if (!now) throw new Error('Hồ sơ này đã bị xóa. Hãy tải lại trang.')
  return now
}

// room: the person's room as GET /rooms lists it (people in the room order). Others staying: no bill (the month's invoice is made at month end),
// and the main person names the next main. The last person out may get the closing bill.
export function openMoveOut(
  p: Tenant,
  room: { isActive: boolean; tenants: { id: number; name: string }[] } | undefined
) {
  const others = (room?.tenants ?? []).filter((x) => x.id !== p.id)
  const text = `Thông tin của ${p.name} vẫn được giữ.${others.length === 0 ? ` Phòng ${p.roomName} sẽ thành phòng trống.` : ''}`
  const panel = openPanel(
    `${p.name} trả phòng ${p.roomName}?`,
    <MoveOutForm
      p={p}
      text={text}
      others={others}
      canBill={others.length === 0 && !!room?.isActive}
      close={() => panel.close()}
    />
  )
}

function MoveOutForm({
  p,
  text,
  others,
  canBill,
  close
}: {
  p: Tenant
  text: string
  others: { id: number; name: string }[]
  canBill: boolean
  close: () => void
}) {
  const [when, setWhen] = useState(today())
  const [next, setNext] = useState(String(others[0]?.id ?? ''))
  const { busy, error, stale, run } = useAction()
  const reopen = () =>
    run(async () => {
      const now = await fresh(p)
      const rooms = await api<{ id: number; isActive: boolean; tenants: { id: number; name: string }[] }[]>(
        'GET',
        '/rooms'
      )
      await queryClient.invalidateQueries()
      const room = rooms.find((r) => r.id === now.roomId)
      if (now.roomId != null) openMoveOut(now, room)
      else close()
    })
  const bill = useClosingBill(p, when, canBill)
  // Only the last one out can settle the deposit.
  const deposit = useDepositSettle(
    p.roomId!,
    [p],
    canBill && bill.total !== undefined ? { name: p.name, tenantId: p.id, total: bill.total } : undefined,
    others.length === 0
  )
  const [settled, setSettled] = useState<Deposit | null>(null)
  if (settled) {
    return (
      <div className='grid gap-4'>
        <DepositResult roomId={p.roomId!} leaving={[p]} deposit={settled} />
        <Button type='button' autoFocus className='h-11 justify-self-start' onClick={close}>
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
          if (others.length > 0 && !when) throw new Error('Vui lòng chọn ngày trả phòng.')
          const wanted = canBill ? bill.read() : null
          const settle = others.length === 0 ? deposit.read() : undefined
          const now = await fresh(p)
          if (now.roomId !== p.roomId) throw new Error('Người này đã chuyển phòng. Hãy tải lại trang.')
          const here = (await api<{ id: number; tenants: { id: number }[] }[]>('GET', '/rooms')).find(
            (r) => r.id === p.roomId
          )
          const same =
            (here?.tenants ?? [])
              .filter((x) => x.id !== p.id)
              .map((x) => x.id)
              .join() === others.map((x) => x.id).join()
          if (!same) throw new Error('Người trong phòng đã thay đổi. Hãy tải lại trang.')
          const res = await rereadDebts(
            api<{ closingInvoiceId?: number | null; deposit?: Deposit | null }>('PUT', `/tenants/${p.id}`, {
              version: p.version,
              name: now.name,
              phone: now.phone,
              idNumber: now.idNumber,
              roomId: null,
              isMain: null,
              movedOn: when || null,
              ...(wanted && { bill: wanted.bill }),
              ...(settle && { deposit: settle }),
              ...(p.isMain && others.length > 0 && { nextMainId: Number(next) })
            })
          )
          // With a settlement the form stays open to show what the server did.
          if (res?.deposit) {
            setSettled(res?.deposit)
          }
          await queryClient.invalidateQueries() // before closing: a form opened next must get the saved version
          if (!res?.deposit) close()
          if (res?.closingInvoiceId && wanted) {
            toast(`Đã trả phòng ${p.roomName} và lập hóa đơn trả phòng: ${formatMoney(wanted.total)}.`)
          }
        })
      }}
    >
      <p className='text-sm'>{text}</p>
      <DateField label='Ngày trả phòng' value={when} onChange={setWhen} hint={others.length > 0 ? '' : undefined} />
      {others.length > 0 && (
        <>
          <p className='text-sm text-muted-foreground'>
            {`Phòng còn ${others.length} người. Hóa đơn tháng này vẫn lập vào cuối tháng.`}
          </p>
          {p.isMain && (
            <Field label='Người đứng tên mới'>
              <select className={selectClass} value={next} onChange={(e) => setNext(e.target.value)}>
                {others.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </>
      )}
      {canBill && bill.el}
      {!bill.badDate && deposit.el}
      <ErrorBox message={error} />
      <StaleReload show={stale} onReload={reopen} />
      <div className='flex flex-wrap gap-2'>
        <Button type='submit' variant='destructive' disabled={busy}>
          Trả phòng
        </Button>
        <Button type='button' variant='outline' onClick={close}>
          Giữ lại
        </Button>
      </div>
    </form>
  )
}
