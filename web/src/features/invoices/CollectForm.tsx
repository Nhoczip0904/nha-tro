import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { api, ApiError } from '@/lib/api'
import { allocate, formatDate, formatMoney, MAX_MONEY, monthsText, newBatchId, parseWhole, today } from '@/lib/calc'
import { DateInput, ErrorBox, Field, Grouped, NumberInput, useAction } from '@/components/forms'
import { toast } from '@/components/Toast'
import { Button } from '@/components/ui/button'
import { refreshMoney, sendMoney, undoBatch } from './money'
import { METHOD, type Debt } from './types'

// Collections the server has not answered, by person: closing the form must not lose the batch id, or the same money
// could be recorded twice. used: the server's "this id is already taken", which only a reload of the page clears.
// shortcut: kept in memory, so a reload forgets it too (the reload reads the real debt).
export const unanswered = new Map<
  string,
  { id: string; amount: number; paidOn: string; method: 'cash' | 'bank'; used?: string }
>()

// Collects from one person of one room; the server spreads it over the months, oldest first.
export function CollectForm({ debt, onDone, onCancel }: { debt: Debt; onDone: () => void; onCancel: () => void }) {
  const client = useQueryClient()
  const key = `${debt.roomId}/${debt.tenantId ?? debt.tenantName}`
  const [held] = useState(() => unanswered.get(key))
  const [text, setText] = useState(held ? String(held.amount) : '')
  const [paidOn, setPaidOn] = useState(() => held?.paidOn ?? today())
  const [method, setMethod] = useState(held?.method ?? 'cash')
  const [used, setUsed] = useState(held?.used)
  // With one unanswered, the debt is read again before anything can be sent.
  const [check, setCheck] = useState<'reading' | 'read' | 'failed'>(held && !held.used ? 'reading' : 'read')
  const { busy, error, run } = useAction()
  const group = useId()
  // One id for this form: sent again (lost answer, double tap) the server records nothing twice. A new one only when
  // the server refused and something was changed since.
  const [batch] = useState(() => ({ id: held?.id ?? newBatchId(), refused: '' }))
  const sending = useRef(false)

  useEffect(() => {
    if (check !== 'reading') return
    // Tried by hand first: a refetch while offline would replace the whole screen with an error.
    void api('GET', '/debts').then(
      () => refreshMoney(client).then(() => setCheck('read')),
      () => setCheck('failed')
    )
  }, [check, client])
  const off = !!used || check !== 'read'

  const amount = parseWhole(text, MAX_MONEY)
  const tooMuch = amount != null && amount > debt.total
  const thisYear = today().slice(0, 7)

  const collect = (sum: number) => {
    if (sending.current || !paidOn) return
    sending.current = true
    void run(async () => {
      const body = {
        tenantName: debt.tenantName,
        // A debt with no person says so, or the server would take a namesake's too.
        ...(debt.tenantId != null ? { tenantId: debt.tenantId } : { noPerson: true }),
        amount: sum,
        paidOn,
        method
      }
      const what = JSON.stringify(body)
      if (batch.refused && batch.refused !== what) {
        batch.id = newBatchId()
        batch.refused = ''
      }
      const batchId = batch.id
      const kept = { id: batchId, amount: sum, paidOn, method }
      unanswered.set(key, kept)
      try {
        await sendMoney(client, async () => {
          await api('POST', `/rooms/${debt.roomId}/payments`, { ...body, batchId })
          unanswered.delete(key)
        })
      } catch (e) {
        if (e instanceof ApiError && e.status < 500) {
          if (e.message.startsWith('Mã lần thu này đã dùng')) {
            unanswered.set(key, { ...kept, used: e.message })
            setUsed(e.message)
          } else {
            unanswered.delete(key)
            batch.refused = what
          }
        }
        throw e
      }
      batch.id = newBatchId()
      toast(`Đã thu ${formatMoney(sum)} của phòng ${debt.roomName}.`, {
        action: {
          label: 'Hoàn tác',
          onClick: () => {
            void undoBatch(client, batchId, debt.roomName)
          }
        }
      })
      onDone()
    }).finally(() => {
      sending.current = false
    })
  }

  const submit = (ev: FormEvent) => {
    ev.preventDefault()
    if (amount && !tooMuch && !off) collect(amount)
  }

  return (
    <form
      onSubmit={submit}
      aria-label={`Thu tiền phòng ${debt.roomName}, ${debt.tenantName}`}
      className='collect grid w-full gap-3 rounded-lg border bg-muted/40 p-4'
    >
      {held && !used && (
        <p role='note' className='text-sm font-medium'>
          {`Lần thu ${formatMoney(held.amount)} ngày ${formatDate(held.paidOn)} (${METHOD[held.method].toLowerCase()}) chưa có trả lời, có thể đã được ghi. Xem lại số còn nợ trước khi thu tiếp.`}
          {check === 'reading' && ' Đang tải lại số nợ…'}
          {check === 'failed' && ' Chưa tải lại được số nợ. Đóng rồi mở lại để thử.'}
        </p>
      )}
      <fieldset disabled={!!used} className='grid min-w-0 gap-3'>
        <div className='grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-3'>
          <div className='grid content-start gap-1'>
            <Field label='Khách đưa (đ)'>
              <NumberInput
                name='amount'
                value={held?.amount ?? ''}
                max={MAX_MONEY}
                onChange={setText}
                autoFocus
                required={false}
                className='h-11 text-lg font-semibold'
              />
            </Field>
            <Grouped text={text} />
          </div>
          <Field label='Ngày thu'>
            <DateInput value={paidOn} onChange={(e) => setPaidOn(e.target.value)} required className='h-11' />
          </Field>
        </div>
        <fieldset className='flex flex-wrap items-center gap-x-4'>
          <legend className='text-sm font-medium'>Cách trả</legend>
          {(['cash', 'bank'] as const).map((m) => (
            <label key={m} className='flex min-h-11 items-center gap-2 text-sm'>
              <input
                type='radio'
                name={group}
                className='size-4 accent-brand-700'
                checked={method === m}
                onChange={() => setMethod(m)}
              />
              {METHOD[m]}
            </label>
          ))}
        </fieldset>
        <p role='status' className='text-sm empty:hidden'>
          {tooMuch ? (
            <span className='font-medium text-destructive'>{`Nhiều hơn số còn nợ (${formatMoney(debt.total)}).`}</span>
          ) : (
            allocate(debt.months, amount ?? 0)
              .map(
                (a) =>
                  `Trừ ${monthsText([a.month], thisYear)}: ${formatMoney(a.take)}${a.left ? `, còn ${formatMoney(a.left)}.` : ' (hết nợ).'}`
              )
              .join(' ')
          )}
        </p>
      </fieldset>
      <p className='text-sm text-muted-foreground'>
        {`Thu đủ gồm ${debt.months.map((m) => `${monthsText([m.month], thisYear)}: ${formatMoney(m.owed)}`).join(', ')}.`}
      </p>
      <ErrorBox message={used ?? error} />
      <div className='flex flex-wrap gap-2'>
        {used && (
          <Button type='button' className='h-11' onClick={() => location.reload()}>
            Tải lại trang
          </Button>
        )}
        <Button type='submit' className='h-11' disabled={off || busy || !amount || tooMuch || !paidOn}>
          {amount && !tooMuch ? `Thu ${formatMoney(amount)}` : 'Thu'}
        </Button>
        <Button
          type='button'
          variant='outline'
          className='h-11'
          disabled={off || busy || !paidOn}
          onClick={() => collect(debt.total)}
        >
          {`Thu đủ ${formatMoney(debt.total)}`}
        </Button>
        <Button type='button' variant='ghost' className='h-11' onClick={onCancel}>
          Hủy
        </Button>
      </div>
    </form>
  )
}
