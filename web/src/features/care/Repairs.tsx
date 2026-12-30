import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Pencil, Plus } from 'lucide-react'
import { confirmDialog } from '@/components/Dialogs'
import { ErrorBox, useAction } from '@/components/forms'
import { Load } from '@/components/Load'
import { Money } from '@/components/Money'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { today } from '@/lib/calc'
import { cn } from '@/lib/utils'
import { repairText, type Incident } from './care'
import { setDraft, useDrafts, useOpenDraft } from './drafts'
import { freshIncident, useIncidents } from './incidents'
import { repairDraft, RepairForm } from './RepairForm'
import { focusIfLost, focusSoon, Section } from './Section'
import { useLanding } from './target'

function Repair({ i, refresh, onGone }: { i: Incident; refresh: () => Promise<void>; onGone: () => void }) {
  const { busy, error, run } = useAction()
  const [ticking, setTicking] = useState<boolean>() // the box answers at once, the list follows
  // Read the list again also after a refusal: it may have been billed or deleted meanwhile.
  const write = (request: () => Promise<unknown>) =>
    run(async () => {
      try {
        await request()
      } finally {
        await refresh()
      }
      return true
    })
  const tick = (fixed: boolean) =>
    write(async () => {
      const { title, reportedOn, cost, chargeTenant } = await freshIncident(i).catch((e: unknown) => {
        onGone()
        throw e
      })
      const fixedOn = fixed ? today() : null
      await api('PUT', `/incidents/${i.id}`, { title, reportedOn, cost, chargeTenant, fixedOn })
    })
  const label = `Sửa chỗ hỏng ${i.title}`
  const fresh = repairDraft(i)
  const key = `repair-${i.id}`
  const editing = useOpenDraft('edit', i.id, fresh.base, `“${i.title}”`, () => focusIfLost(key))
  const close = () => {
    setDraft('edit', i.id, undefined)
    focusSoon(key)
  }
  if (editing) {
    return (
      <li>
        <RepairForm roomId={i.roomId} incident={i} label={label} refresh={refresh} close={close}>
          {i.invoiceId === null && (
            <Button
              type='button'
              variant='ghost'
              className='ml-auto h-11 text-destructive hover:text-destructive'
              aria-label={`Xóa ${i.title}`}
              disabled={busy}
              onClick={async () => {
                const ok = await confirmDialog({
                  title: `Xóa “${i.title}”?`,
                  body: 'Chỗ hỏng này bị xóa hẳn và không khôi phục được.',
                  okText: 'Xóa'
                })
                if (ok && (await write(() => api('DELETE', `/incidents/${i.id}`)))) onGone()
              }}
            >
              Xóa
            </Button>
          )}
        </RepairForm>
        <ErrorBox message={error} />
      </li>
    )
  }
  const open = i.fixedOn === null
  return (
    <li className='grid gap-1'>
      <div className='flex overflow-hidden rounded-lg border bg-card'>
        {/* never disabled: a disabled box would drop the keyboard focus */}
        <label className='grid w-12 shrink-0 cursor-pointer place-items-center border-r'>
          <input
            type='checkbox'
            className='size-5 accent-brand-700'
            aria-label={`Đã sửa xong: ${i.title}`}
            checked={ticking ?? !open}
            onChange={(e) => {
              if (busy) return
              const fixed = e.target.checked
              setTicking(fixed)
              void tick(fixed).then(() => setTicking(undefined))
            }}
          />
        </label>
        <button
          type='button'
          data-k={key}
          className='flex min-h-16 min-w-0 flex-1 cursor-pointer flex-wrap items-center gap-x-4 gap-y-1 rounded-r-lg px-3.5 py-2.5 text-left outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:ring-inset'
          onClick={() => {
            setDraft('edit', i.id, fresh)
            focusSoon(`edit-field-${i.id}`)
          }}
        >
          <span className='sr-only'>Sửa </span>
          <span className='min-w-0 flex-[1_1_10rem] [overflow-wrap:anywhere]'>
            <span className={cn('block', open && 'font-bold')}>{i.title}</span>
            <span
              className={cn(
                'block text-sm',
                open ? 'font-semibold text-[#3a6fb8] dark:text-[#6FA6EE]' : 'text-muted-foreground'
              )}
            >
              {repairText(i, today())}
            </span>
          </span>
          {i.cost > 0 ? (
            <Money value={i.cost} className='font-bold' />
          ) : (
            <span className='text-sm text-muted-foreground'>Chưa có giá</span>
          )}
          <span aria-hidden='true' className='inline-flex items-center gap-1.5 text-sm font-semibold text-primary'>
            <Pencil className='size-4' />
            Sửa
          </span>
        </button>
      </div>
      <ErrorBox message={error} />
    </li>
  )
}

// The room's repairs, newest first (ticking one does not move it); a new one is recorded in the form on top.
export function Repairs({ roomId, roomName, branchId }: { roomId: number; roomName: string; branchId: number }) {
  const qc = useQueryClient()
  const query = useIncidents(branchId)
  const heading = useLanding<HTMLHeadingElement>(roomId, 'repairs')
  const adding = useDrafts((s) => !!s.repair[roomId])
  // Everything: a repair changes what the next invoice holds (the invoice page's pending list).
  const refresh = () => qc.invalidateQueries()
  const mine = (query.data ?? [])
    .filter((i) => i.roomId === roomId)
    .sort((a, b) => b.reportedOn.localeCompare(a.reportedOn) || b.id - a.id)
  const broken = mine.filter((i) => !i.fixedOn).length
  const key = `repair-new-${roomId}`
  return (
    <Section
      title='Sửa chữa'
      room={roomName}
      heading={heading}
      note={broken ? `${broken} chỗ chưa sửa` : mine.length ? 'Đã sửa hết' : undefined}
      action={
        !adding && (
          <Button
            type='button'
            variant='outline'
            className='h-11'
            data-k={key}
            onClick={() => {
              setDraft('repair', roomId, repairDraft())
              focusSoon(`repair-field-${roomId}`)
            }}
          >
            <Plus />
            Ghi chỗ hỏng
            <span className='sr-only'>{` phòng ${roomName}`}</span>
          </Button>
        )
      }
    >
      {adding && (
        <RepairForm
          roomId={roomId}
          label={`Thêm chỗ hỏng phòng ${roomName}`}
          refresh={refresh}
          close={() => {
            setDraft('repair', roomId, undefined)
            focusSoon(key)
          }}
        />
      )}
      <Load query={query}>
        {() =>
          mine.length ? (
            <ul className='grid gap-2'>
              {mine.map((i) => (
                <Repair key={i.id} i={i} refresh={refresh} onGone={() => heading.current?.focus()} />
              ))}
            </ul>
          ) : (
            <p className='hint text-sm text-muted-foreground'>Chưa có chỗ hỏng nào.</p>
          )
        }
      </Load>
    </Section>
  )
}
