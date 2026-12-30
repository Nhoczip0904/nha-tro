import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { DoorOpen, History, X } from 'lucide-react'
import { formatMonth, type Fee } from '@/lib/calc'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { openRoomMoveOut } from '@/features/tenants/RoomMoveOut'
import { openTenantForm } from '@/features/tenants/TenantForm'
import { draftKey } from './drafts'
import { unpriced, unpricedName } from './readings'
import { EditPanel } from './EditPanel'
import { InvoiceDetail } from './InvoiceDetail'
import { PendingForm } from './PendingForm'
import { invoicesKey, load } from './useInvoicesView'
import type { Branch } from '@/lib/branch-store'
import type { Banks, BankStatus } from './qr'
import type { Invoice, MonthData, PendingBill } from './types'

// The next room after "Lập & phòng kế" comes in from the right. Opacity and transform only: it takes focus and typing at once.
const ENTER =
  'motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-right-7 motion-safe:duration-[240ms] motion-safe:ease-[cubic-bezier(0.22,1,0.36,1)]'

export function NoPrices({ branch = 'Chi nhánh này', what }: { branch?: string; what: string }) {
  return (
    <p className='rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200'>
      {`${branch} chưa nhập giá ${what}, nên tiền ${what} sẽ bằng 0.`}{' '}
      <a className='underline' href='#/cai-dat'>
        Nhập giá trước
      </a>
    </p>
  )
}

// What one room needs this month: the bill form, its invoices (the closing one and the new tenant's), or a tenant.
export function RoomPanel({
  roomId,
  data,
  month,
  reload,
  onSaved,
  onClose,
  bank,
  branches,
  bankStatus,
  enter,
  onEntered
}: {
  roomId: number
  data: MonthData
  month: string
  reload: (focus?: string) => Promise<void>
  onSaved: (p: PendingBill, next: boolean, saved: Invoice) => Promise<void>
  onClose: () => void
  bank?: Banks
  branches?: Branch[]
  bankStatus?: BankStatus
  enter?: boolean
  onEntered?: () => void
}) {
  const [edit, setEdit] = useState<{ id: number; add: Fee[] } | null>(null)
  const [round, setRound] = useState(0) // a new one draws the edit form anew
  const client = useQueryClient()
  const room = data.rooms.find((r) => r.id === roomId)
  const pending = data.pending.find((p) => p.roomId === roomId)
  const invoices = data.invoices.filter((i) => i.roomId === roomId)
  const roomFees = room?.fees ?? []
  const name = room?.name ?? pending?.roomName ?? invoices[0]?.roomName ?? ''
  const who = pending?.tenantName ?? room?.tenantName ?? invoices.at(-1)?.tenantName

  // One bill, of the person the title names: the title says it all and the bill does not repeat it.
  const only = !pending && invoices.length === 1 && !invoices[0].closing && invoices[0].tenantName === who
  const phone = only && invoices[0].phone

  const closeEdit = () => {
    const id = edit?.id
    setEdit(null)
    if (id != null) setTimeout(() => document.querySelector<HTMLElement>(`[data-k="edit-${id}"]`)?.focus())
  }
  const detail = (inv: Invoice) =>
    edit?.id === inv.id ? (
      <EditPanel
        key={`${inv.id}-${round}`}
        inv={inv}
        onReload={async () => {
          // Read beside the query and stored only on success: a failed refetch would swap the page, and the typed
          // numbers with it, for an error.
          const branchId = inv.branchId
          client.setQueryData(invoicesKey(month, branchId), await load(month, branchId))
          await new Promise((resolve) => setTimeout(resolve)) // after the redraw, so the form reads the fresh invoice
          setRound((n) => n + 1)
        }}
        types={data.types[(pending ?? invoices[0] ?? room)?.branchId ?? 0] ?? []}
        roomFees={roomFees}
        add={edit.add}
        onClose={closeEdit}
        onSaved={async () => {
          await reload() // before closing: a form opened next must get the saved version
          closeEdit()
        }}
        onDeleted={async () => {
          setEdit(null)
          await reload(`[data-room="${roomId}"] input`)
        }}
      />
    ) : (
      <InvoiceDetail
        key={inv.id}
        inv={inv}
        bank={bank}
        branches={branches}
        bankStatus={bankStatus}
        roomFees={roomFees}
        titled={only}
        onEdit={(add = []) => setEdit({ id: inv.id, add })}
      />
    )

  return (
    // clipped sideways so the slide adds no scrollbar; the 4px of padding leaves room for focus rings
    <div className='-mx-1 overflow-x-clip px-1'>
      <div
        className={cn('grid gap-4', enter && ENTER)}
        data-enter={enter || undefined}
        onAnimationEnd={(e) => e.target === e.currentTarget && onEntered?.()}
      >
        <header className='flex items-start justify-between gap-3'>
          <div className='min-w-0'>
            <h2 tabIndex={-1} data-k='panel-title' className='text-lg font-semibold outline-none'>
              {pending ? `Lập hóa đơn tháng ${formatMonth(month)}` : `Phòng ${name}`}
            </h2>
            <p className='text-sm text-muted-foreground [overflow-wrap:anywhere]'>
              {pending ? `Phòng ${name}` : ''}
              {pending && who ? ' · ' : ''}
              {who ?? 'Phòng trống'}
              {phone && `, ${phone}`}
            </p>
          </div>
          <div className='-mt-1 -mr-2 flex shrink-0 items-center'>
            {invoices.length > 0 && (
              <Button variant='ghost' className='h-11 text-primary' asChild>
                <a href={`#/phong/${roomId}`}>
                  <History />
                  Lịch sử<span className='sr-only'>{` phòng ${name}`}</span>
                </a>
              </Button>
            )}
            <Button type='button' variant='ghost' size='icon' className='size-11' aria-label='Đóng' onClick={onClose}>
              <X />
            </Button>
          </div>
        </header>
        {pending && unpriced(pending) && (
          <NoPrices what={unpricedName(pending)} branch={branches?.find((b) => b.id === pending.branchId)?.name} />
        )}
        {pending && (
          <PendingForm
            key={`${draftKey(month, roomId)}/${JSON.stringify(pending)}`} // a change on the server (days, readings, fees) rebuilds the form
            p={pending}
            prices={pending}
            month={month}
            onSaved={(saved, next) => onSaved(pending, next, saved)}
            reload={() => reload()}
          />
        )}
        {invoices.map((inv) => (
          <div key={inv.id} className={pending ? 'border-t pt-4' : undefined}>
            {detail(inv)}
          </div>
        ))}
        {!pending && invoices.length === 0 && (
          <div className='grid gap-3 rounded-lg border border-dashed p-4 text-sm text-muted-foreground'>
            {room?.tenantName ? (
              <p>Phòng này chưa có hóa đơn trong tháng này.</p>
            ) : (
              <>
                <p>Phòng đang trống, cần có người thuê mới lập được hóa đơn.</p>
                <Button
                  type='button'
                  className='justify-self-start'
                  onClick={() =>
                    openTenantForm(null, data.rooms, roomId, async () => {
                      await reload()
                    })
                  }
                >
                  Thêm người thuê
                </Button>
              </>
            )}
          </div>
        )}
        {room && room.tenants.length > 0 && (
          <div className='border-t pt-3'>
            <Button
              type='button'
              variant='ghost'
              className='h-11 text-muted-foreground'
              onClick={() =>
                openRoomMoveOut(room, async () => reload(), [`[data-tile="${roomId}"]`, '[data-k="panel-title"]'])
              }
            >
              <DoorOpen aria-hidden='true' />
              Trả cả phòng
              <span className='sr-only'>{` ${name}`}</span>
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}
