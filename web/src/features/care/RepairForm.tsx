import type { ReactNode } from 'react'
import { toast as sonner } from 'sonner'
import { DateInput, ErrorBox, Field, NumberInput, useAction } from '@/components/forms'
import { toast } from '@/components/Toast'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/api'
import { formatInt, formatMonth, MAX_MONEY, parseWhole, today } from '@/lib/calc'
import type { Incident } from './care'
import { setDraft, useDrafts, type RepairDraft } from './drafts'
import { freshIncident } from './incidents'

// The form as it opens: empty, or on what the record holds.
export function repairDraft(i?: Incident): RepairDraft {
  const fields = {
    title: i?.title ?? '',
    cost: i?.cost ? formatInt(i.cost) : '',
    reportedOn: i?.reportedOn ?? today(),
    charge: i?.chargeTenant ?? true
  }
  return { base: i ? JSON.stringify(fields) : '', ...fields }
}

// Records a new repair for the room, or changes `incident`. Once billed, the server keeps title, cost and payer.
export function RepairForm({
  roomId,
  label,
  incident,
  refresh,
  close,
  children
}: {
  roomId: number
  label: string // names the form for screen readers
  incident?: Incident
  refresh: () => Promise<void>
  close: () => void
  children?: ReactNode // more buttons, at the end
}) {
  const [kind, id] = incident ? (['edit', incident.id] as const) : (['repair', roomId] as const)
  const draft = useDrafts((s) => s[kind][id]) ?? repairDraft(incident)
  const patch = (change: Partial<RepairDraft>) => setDraft(kind, id, { ...draft, ...change })
  const { busy, error, run } = useAction()
  const billed = incident?.invoiceId != null
  // Once billed, what the server holds is what counts, whatever was typed before.
  const title = billed ? incident.title : draft.title
  const charge = billed ? incident.chargeTenant : draft.charge
  const { reportedOn } = draft
  return (
    <form
      aria-label={label}
      className='grid gap-3 rounded-lg bg-accent p-4'
      onSubmit={(ev) => {
        ev.preventDefault()
        void run(async () => {
          const body = {
            title: title.trim(),
            reportedOn,
            cost: billed ? incident.cost : parseWhole(draft.cost || '0', MAX_MONEY),
            chargeTenant: charge
          }
          try {
            if (incident) {
              // ticked elsewhere since the form opened; deleted elsewhere takes this form away, so a toast says it
              const now = await freshIncident(incident).catch((e: unknown) => {
                sonner.error((e as Error).message, { duration: 5000 })
                throw e
              })
              // changed elsewhere: reading the list again closes this form and says so
              if (repairDraft(now).base !== draft.base) throw new Error('Chỗ hỏng này vừa được đổi trên thiết bị khác.')
              await api('PUT', `/incidents/${incident.id}`, { ...body, fixedOn: now.fixedOn })
            } else await api('POST', '/incidents', { roomId, ...body, fixedOn: null })
          } catch (e) {
            await refresh() // a refusal can mean it was billed meanwhile
            throw e
          }
          close()
          await refresh()
          toast(incident ? 'Đã lưu chỗ hỏng.' : 'Đã ghi lại chỗ hỏng.')
        })
      }}
    >
      {billed && (
        <p className='hint text-sm text-muted-foreground'>
          {`Đã vào hóa đơn tháng ${formatMonth(incident.invoiceMonth!)} nên không đổi được tên, tiền sửa và người chịu.`}
        </p>
      )}

      <Field label='Hỏng gì'>
        <Input
          className='h-11 bg-card'
          required
          maxLength={100}
          autoComplete='off'
          data-k={billed ? undefined : `${kind}-field-${id}`}
          disabled={billed}
          value={title}
          onChange={(e) => patch({ title: e.target.value })}
        />
      </Field>

      <div className='grid grid-cols-[repeat(auto-fit,minmax(min(100%,9.5rem),1fr))] gap-3'>
        <Field label='Tiền sửa (đ)'>
          <NumberInput
            key={String(billed)}
            name='cost'
            className='h-11 bg-card'
            required={false}
            placeholder='0'
            disabled={billed}
            value={billed ? incident.cost : draft.cost}
            max={MAX_MONEY}
            onChange={(cost) => patch({ cost })}
          />
        </Field>
        <Field label='Ngày báo'>
          <DateInput
            className='h-11 bg-card'
            required
            data-k={billed ? `${kind}-field-${id}` : undefined}
            value={reportedOn}
            onChange={(e) => patch({ reportedOn: e.target.value })}
          />
        </Field>
      </div>
      <label className='check flex min-h-11 items-center gap-2.5 text-sm font-medium'>
        <input
          type='checkbox'
          className='size-5 shrink-0 accent-brand-700'
          disabled={billed}
          checked={charge}
          onChange={(e) => patch({ charge: e.target.checked })}
        />
        Tính cho khách, vào hóa đơn cuối tháng
      </label>
      <ErrorBox message={error} />
      <div className='actions flex flex-wrap gap-2'>
        <Button type='submit' className='h-11' disabled={busy}>
          {incident ? 'Lưu' : 'Ghi lại'}
        </Button>
        <Button type='button' variant='outline' className='h-11' onClick={close}>
          Hủy
        </Button>
        {children}
      </div>
    </form>
  )
}
