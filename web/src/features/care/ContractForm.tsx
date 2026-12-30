import { DateInput, ErrorBox, Field, StaleReload, useAction } from '@/components/forms'
import { toast } from '@/components/Toast'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { spellDate, today } from '@/lib/calc'
import type { RoomRow } from '@/features/rooms/types'
import { addMonths } from './care'
import { contractDraft, setDraft, useDrafts, type ContractDraft } from './drafts'
import { focusSoon } from './Section'
import { useLanding } from './target'

const Spelled = ({ date }: { date: string }) => (
  <span className='picked text-xs text-muted-foreground'>{spellDate(date)}</span>
)

export function ContractForm({
  room,
  reload,
  close
}: {
  room: RoomRow
  reload: () => Promise<void>
  close: () => void
}) {
  const fresh = contractDraft(room)
  const kept = useDrafts((s) => s.contract[room.id])
  const draft = kept?.base === fresh.base ? kept : fresh
  const { from, to } = draft
  const patch = (change: Partial<ContractDraft>) => setDraft('contract', room.id, { ...draft, ...change })
  const { busy, error, stale, run } = useAction()
  const reopen = () =>
    run(async () => {
      const now = (await api<RoomRow[]>('GET', `/rooms?branchId=${room.branchId}`)).find((r) => r.id === room.id)
      close() // first, or the fresh dates pass for another device's
      await reload()
      if (!now) return
      setDraft('contract', room.id, contractDraft(now))
      focusSoon(`contract-to-${room.id}`)
    })
  const end = useLanding<HTMLInputElement>(room.id, 'contract')
  // The months add up and are clamped once, so twice 6 months is 1 year. With no end date yet they count from the start.
  const later = (more: number) => {
    const months = draft.months + more
    patch({ months, to: addMonths(draft.anchor || from || today(), months) })
  }
  return (
    <form
      aria-label={`Hợp đồng phòng ${room.name}`}
      className='grid gap-3'
      onSubmit={(ev) => {
        ev.preventDefault()
        void run(async () => {
          const now = (await api<RoomRow[]>('GET', `/rooms?branchId=${room.branchId}`)).find((r) => r.id === room.id)
          if (!now || contractDraft(now).base !== draft.base) {
            await reload() // closes this form and says so
            throw new Error('Hợp đồng này vừa được đổi trên thiết bị khác.')
          }
          await api('PUT', `/rooms/${room.id}/contract`, {
            from: from || null,
            to: to || null,
            version: now.version // just read, with the dates still the ones typed over
          })
          close() // before the new dates arrive, or they pass for another device's
          await reload()
          toast(`Đã lưu hợp đồng phòng ${room.name}.`)
        })
      }}
    >
      <div className='grid grid-cols-[repeat(auto-fit,minmax(min(100%,9.5rem),1fr))] gap-3'>
        <Field label='Từ ngày'>
          <DateInput className='h-11 bg-card' value={from} onChange={(e) => patch({ from: e.target.value })} />
          <Spelled date={from} />
        </Field>
        <Field label='Đến ngày'>
          <DateInput
            ref={end}
            data-k={`contract-to-${room.id}`}
            className='h-11 bg-card'
            min={from || '2000-01-01'}
            max='2100-12-31'
            value={to}
            onChange={(e) => patch({ to: e.target.value, anchor: e.target.value, months: 0 })}
          />
          <Spelled date={to} />
        </Field>
      </div>
      <div className='flex flex-wrap gap-2'>
        <Button type='button' variant='outline' className='h-11' onClick={() => later(6)}>
          Thêm 6 tháng
        </Button>
        <Button type='button' variant='outline' className='h-11' onClick={() => later(12)}>
          Thêm 1 năm
        </Button>
      </div>
      <ErrorBox message={error} />
      <StaleReload show={stale} onReload={reopen} />
      <div className='flex flex-wrap gap-2'>
        <Button type='submit' className='h-11' disabled={busy}>
          Lưu
        </Button>
        <Button type='button' variant='outline' className='h-11' onClick={close}>
          Hủy
        </Button>
      </div>
    </form>
  )
}
