import { useId, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { api, ApiError } from '@/lib/api'
import { queryClient } from '@/lib/query-client'
import { formatDate, formatMoney, formatMonth, MAX_MONEY, parseWhole, settleDeposit, today } from '@/lib/calc'
import { confirmDialog } from '@/components/Dialogs'
import { DateField, ErrorBox, Field, Grouped, NumberInput, StaleReload, useAction } from '@/components/forms'
import { toast } from '@/components/Toast'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { sendMoney } from '@/features/invoices/money'
import type { Debt, Deposit, DepositDebt } from '@/features/invoices/types'

// seen: the open deposit the form was filled from (none: undefined), so a change made elsewhere is not overwritten.
const putDeposit = (roomId: number, seen: Deposit | undefined, amount: number, receivedOn: string) =>
  api('PUT', `/rooms/${roomId}/deposit`, { amount, receivedOn, depositId: seen?.id ?? null, version: seen?.version })
const deleteDeposit = (roomId: number, seen: Deposit) =>
  api('DELETE', `/rooms/${roomId}/deposit?depositId=${seen.id}&version=${seen.version}`)

const readDeposits = async (roomId: number) => {
  const list = await api<Deposit[]>('GET', `/rooms/${roomId}/deposits`)
  return Array.isArray(list) ? list : []
}
const useDeposits = (roomId: number, enabled = true) =>
  useQuery({ queryKey: ['deposits', roomId], enabled, queryFn: () => readDeposits(roomId) })

const Sum = ({ label, value, owe }: { label: string; value: string; owe?: boolean }) => (
  <div className={`flex items-baseline justify-between gap-3 ${owe ? 'font-semibold text-owe-text' : ''}`}>
    <dt>{label}</dt>
    <dd className='font-semibold tabular-nums'>{value}</dd>
  </div>
)

const Tick = ({
  label,
  value,
  checked,
  onChange
}: {
  label: string
  value: string
  checked: boolean
  onChange: (on: boolean) => void
}) => (
  <label className='flex min-h-11 items-center gap-3 border-t px-3 py-1 text-sm first:border-t-0'>
    <input
      type='checkbox'
      className='size-5 shrink-0 accent-brand-700'
      checked={checked}
      onChange={(e) => onChange(e.target.checked)}
    />
    <span className='min-w-0 flex-1 [overflow-wrap:anywhere]'>{label}</span>
    <span className='font-semibold tabular-nums'>{value}</span>
  </label>
)

// The closing bill made in the same move-out: whose it is, and its total (null while its numbers are not typed yet).
export interface Closing {
  name: string
  tenantId?: number
  total: number | null
}

// The owner ticks what the deposit pays; damage and what is left recalculate live.
function useSettle(roomId: number, deposit: Deposit | undefined, closing?: Closing) {
  const [damageText, setDamage] = useState('0')
  const [note, setNote] = useState('')
  const [ticks, setTicks] = useState<Record<number, boolean>>({}) // only what the owner changed
  const [closingTick, setClosingTick] = useState<boolean>()
  const q = useQuery({
    queryKey: ['deposit-debts', roomId],
    queryFn: async () => {
      const list = await api<DepositDebt[]>('GET', `/rooms/${roomId}/deposit/debts`)
      return Array.isArray(list) ? list : []
    },
    enabled: !!deposit
  })
  const damage = parseWhole(damageText, MAX_MONEY)
  const problem =
    deposit && (damage == null || damage > deposit.amount)
      ? `Tiền hư hỏng phải từ 0 đến ${formatMoney(deposit.amount)}.`
      : ''
  const rows = q.data ?? []
  const ticked = rows.filter((x) => ticks[x.invoiceId] ?? x.own)
  // Ticked beforehand only when it is surely the holder's: the same person, not merely the same name.
  const holders = closing?.tenantId != null && closing.tenantId === deposit?.tenantId
  const includeClosing = !!closing && (closingTick ?? holders)
  const owed = ticked.reduce((a, x) => a + x.owed, 0) + (includeClosing ? (closing.total ?? 0) : 0)
  const r = settleDeposit(deposit?.amount ?? 0, damage ?? 0, owed)
  let el = null
  if (deposit) {
    const known = !!q.data && !problem
    el = (
      <div className='grid gap-3'>
        <fieldset className='grid gap-1'>
          <legend className='mb-1 text-sm font-medium'>Cọc trả cho khoản nợ nào</legend>
          {q.isError ? (
            <p
              role='status'
              className='text-sm text-destructive'
            >{`Không tải được danh sách nợ. ${q.error.message}`}</p>
          ) : !q.data ? (
            <p role='status' className='text-sm text-muted-foreground'>
              Đang tải danh sách nợ…
            </p>
          ) : rows.length || closing ? (
            <div className='rounded-lg border'>
              {rows.map((x) => (
                <Tick
                  key={x.invoiceId}
                  label={`Tháng ${formatMonth(x.month)} · ${x.tenantName}`}
                  value={formatMoney(x.owed)}
                  checked={ticks[x.invoiceId] ?? x.own}
                  onChange={(on) => setTicks((t) => ({ ...t, [x.invoiceId]: on }))}
                />
              ))}
              {closing && (
                <Tick
                  label={`Hóa đơn chốt · ${closing.name}`}
                  value={closing.total == null ? 'chưa nhập số' : formatMoney(closing.total)}
                  checked={includeClosing}
                  onChange={setClosingTick}
                />
              )}
            </div>
          ) : (
            <p className='text-sm text-muted-foreground'>Phòng không còn khoản nợ nào.</p>
          )}
        </fieldset>
        <div className='grid gap-1'>
          <Field label='Trừ hư hỏng (đ)'>
            <NumberInput name='damage' value={damageText} max={MAX_MONEY} onChange={setDamage} required={false} />
          </Field>
          <Grouped text={damageText} />
        </div>
        <Field label='Ghi chú hư hỏng'>
          <Input name='damageNote' maxLength={200} value={note} onChange={(e) => setNote(e.target.value)} />
        </Field>
        <dl className='grid gap-1 rounded-lg bg-muted/50 px-3 py-2 text-sm' aria-live='polite'>
          <Sum label='Đang giữ cọc' value={formatMoney(deposit.amount)} />
          <Sum label='Trừ hư hỏng' value={formatMoney(damage ?? 0)} />
          <Sum label='Trừ nợ' value={known ? formatMoney(r.debtPart) : '…'} />
          <Sum label='Trả lại khách' value={known ? formatMoney(r.refunded) : '…'} />
          {known && r.short > 0 && (
            <p className='font-semibold text-owe-text'>{`Cọc không đủ, khách còn nợ ${formatMoney(r.short)}.`}</p>
          )}
        </dl>
        {includeClosing && (
          <p className='text-xs text-muted-foreground'>
            {closing.total == null
              ? 'Chưa gồm hóa đơn chốt vì chưa nhập số. Số đúng hiện sau khi lưu.'
              : 'Hóa đơn chốt là tạm tính, số đúng hiện sau khi lưu.'}
          </p>
        )}
        <p role='status' className='text-sm text-destructive empty:hidden'>
          {problem}
        </p>
      </div>
    )
  }
  const input = () => {
    if (problem) throw new Error(problem)
    if (!q.data) {
      throw new Error(
        q.isError ? 'Không tải được danh sách nợ, chưa tất toán được.' : 'Đang tải danh sách nợ, đợi một chút.'
      )
    }
    // What the form showed goes along: the server refuses when its own figures differ.
    return {
      damage: damage!,
      damageNote: note.trim() || null,
      depositId: deposit!.id,
      amount: deposit!.amount,
      invoiceIds: ticked.map((x) => x.invoiceId),
      refunded: r.refunded
    }
  }
  return { el, input, includeClosing }
}

// What the server really did, and what these people still owe after it.
export function DepositResult({
  roomId,
  leaving = [],
  deposit
}: {
  roomId: number
  leaving?: { id: number; name: string }[]
  deposit: Deposit
}) {
  const debts = useQuery({ queryKey: ['debts', null], queryFn: () => api<Debt[]>('GET', '/debts') })
  const ids = [deposit.tenantId, ...leaving.map((t) => t.id)]
  const names = [deposit.tenantName, ...leaving.map((t) => t.name)]
  // By person; by name only where the debt or the deposit records none.
  const theirs = (d: Debt) =>
    d.tenantId != null && deposit.tenantId != null ? ids.includes(d.tenantId) : names.includes(d.tenantName)
  const owed = debts.data?.filter((d) => d.roomId === roomId && theirs(d)).reduce((a, d) => a + d.total, 0)
  return (
    <section aria-label='Kết quả tất toán cọc' className='grid gap-1 rounded-lg border p-3 text-sm'>
      <h3 className='font-semibold'>{`Đã tất toán cọc ngày ${formatDate(deposit.settledOn)}`}</h3>
      <dl className='grid gap-1'>
        <Sum label='Tiền cọc' value={formatMoney(deposit.amount)} />
        <Sum label='Trừ nợ' value={formatMoney(deposit.debtPart)} />
        <Sum
          label={`Trừ hư hỏng${deposit.damageNote ? ` (${deposit.damageNote})` : ''}`}
          value={formatMoney(deposit.damagePart)}
        />
        <Sum label='Trả lại khách' value={formatMoney(deposit.refunded)} />
        {!!owed && <Sum label='Khách còn nợ' value={formatMoney(owed)} owe />}
      </dl>
      {debts.isError && (
        <p role='status' className='text-destructive'>
          Không tải được số còn nợ. Xem lại ở Tổng quan.
        </p>
      )}
    </section>
  )
}

// A refused move-out saved nothing; the debts offered and the old readings may be out of date, so they are read again.
// Typed values stay.
export const rereadDebts = <T,>(sent: Promise<T>) =>
  sent.catch((e: unknown) => {
    if (e instanceof ApiError) {
      void queryClient.invalidateQueries({ queryKey: ['deposits'] })
      void queryClient.invalidateQueries({ queryKey: ['deposit-debts'] })
      void queryClient.invalidateQueries({ queryKey: ['tenants', 'pending'] })
    }
    throw e
  })

// The deposit part of a move-out: settle now or later. read() gives what to send, or undefined to leave it open.
export function useDepositSettle(
  roomId: number,
  leaving: { id: number; name: string }[],
  closing?: Closing,
  enabled = true
) {
  const q = useDeposits(roomId, enabled)
  const open = enabled ? q.data?.find((d) => !d.settledOn) : undefined
  // By person; by name only where the deposit records none. A former tenant's deposit is not settled unasked.
  const former =
    !!open && !leaving.some((t) => (open.tenantId != null ? t.id === open.tenantId : t.name === open.tenantName))
  const [choice, setLater] = useState<boolean>() // undefined until the owner picks
  const later = choice ?? former
  const fields = useSettle(roomId, open, closing)
  const group = useId()
  const el = !enabled ? null : q.isError ? (
    <p role='status' className='text-sm text-muted-foreground'>
      Không tải được tiền cọc. Vẫn trả phòng được, tất toán cọc sau ở phần Sửa phòng.
    </p>
  ) : open ? (
    <fieldset className='grid gap-3 rounded-xl border p-4'>
      <legend className='px-1 text-sm font-semibold'>{`Tiền cọc của ${open.tenantName}`}</legend>
      {former && (
        <p className='text-sm font-medium [overflow-wrap:anywhere] text-amber-800 dark:text-amber-300'>
          {`Đây là tiền cọc của người thuê cũ ${open.tenantName}, không phải của người đang trả phòng.`}
        </p>
      )}
      <div className='flex flex-wrap gap-x-5'>
        {[false, true].map((v) => (
          <label key={String(v)} className='flex min-h-11 items-center gap-2 text-sm'>
            <input
              type='radio'
              name={group}
              className='size-4 accent-brand-700'
              checked={later === v}
              onChange={() => setLater(v)}
            />
            {v ? 'Chưa tất toán, để sau' : 'Tất toán ngay'}
          </label>
        ))}
      </div>
      {later ? (
        <p className='text-sm text-muted-foreground'>{`Vẫn giữ ${formatMoney(open.amount)}. Tất toán sau ở phần Sửa phòng.`}</p>
      ) : (
        fields.el
      )}
    </fieldset>
  ) : null
  const read = () => {
    if (q.isPending) throw new Error('Đang tải tiền cọc, đợi một chút.')
    return open && !later ? { ...fields.input(), includeClosing: fields.includeClosing } : undefined
  }
  return { el, read }
}

// action: kept by the section, so a refusal stays on screen when the new data rebuilds this form.
function Held({
  roomId,
  open,
  canTake,
  action: { busy, error, stale, run },
  redraw
}: {
  roomId: number
  open?: Deposit
  canTake: boolean
  action: ReturnType<typeof useAction>
  redraw: () => void // fills the form again from what is now read
}) {
  const client = useQueryClient()
  const [seen] = useState(open) // as the form was filled: a later refetch must not pass for what was typed over
  const [amount, setAmount] = useState(open ? String(open.amount) : '')
  const [receivedOn, setReceivedOn] = useState(open?.receivedOn ?? today())
  if (!open && !canTake) {
    return <p className='text-sm text-muted-foreground'>Phòng chưa có người đứng tên nên chưa nhận cọc được.</p>
  }
  const save = (ev: FormEvent) => {
    ev.preventDefault()
    const n = parseWhole(amount, MAX_MONEY)
    void run(async () => {
      if (!n) throw new Error('Nhập số tiền cọc.')
      try {
        await sendMoney(client, () => putDeposit(roomId, seen, n, receivedOn))
      } catch (e) {
        // Any other refusal over a changed record shows the record as it now is; a stale one waits for "Tải lại".
        if (e instanceof ApiError && e.status === 409 && e.code !== 'stale') {
          const now = (await readDeposits(roomId)).find((d) => !d.settledOn)
          if (now?.amount !== seen?.amount || now?.receivedOn !== seen?.receivedOn) {
            await client.invalidateQueries({ queryKey: ['deposits', roomId] })
            redraw()
          }
        }
        throw e
      }
      redraw()
      toast(`Đã lưu tiền cọc ${formatMoney(n)}.`)
    })
  }
  const remove = async () => {
    const ok = await confirmDialog({
      title: 'Xóa tiền cọc nhập nhầm?',
      body: `Xóa khoản cọc ${formatMoney(open!.amount)} của ${open!.tenantName}. Chỉ dùng khi ghi nhầm, không phải khi trả lại cọc.`,
      okText: 'Xóa tiền cọc'
    })
    if (!ok) return
    void run(async () => {
      await sendMoney(client, () => deleteDeposit(roomId, open!))
      toast('Đã xóa tiền cọc.')
    })
  }
  return (
    <form onSubmit={save} className='grid gap-3' aria-label='Tiền cọc đang giữ'>
      {open && (
        <p className='text-sm'>{`Tiền cọc của ${open.tenantName}: đang giữ ${formatMoney(open.amount)}, nhận ngày ${formatDate(open.receivedOn)}.`}</p>
      )}
      <div className='grid gap-3 sm:grid-cols-2'>
        <div className='grid content-start gap-1'>
          <Field label='Tiền cọc (đ)'>
            <NumberInput name='deposit' value={open?.amount ?? ''} max={MAX_MONEY} onChange={setAmount} />
          </Field>
          <Grouped text={amount} />
        </div>
        <DateField label='Ngày nhận cọc' value={receivedOn} onChange={setReceivedOn} hint='' />
      </div>
      <ErrorBox message={error} />
      <StaleReload
        show={stale}
        onReload={() =>
          run(async () => {
            // read beside the query: a failed refetch would replace the form and what was typed
            client.setQueryData(['deposits', roomId], await readDeposits(roomId))
            redraw()
          })
        }
      />
      <div className='flex flex-wrap gap-2'>
        <Button type='submit' variant='outline' className='h-11' disabled={busy || !receivedOn}>
          {open ? 'Lưu thay đổi cọc' : 'Ghi nhận cọc'}
        </Button>
        {open && (
          <Button type='button' variant='ghost' className='h-11 text-destructive' disabled={busy} onClick={remove}>
            Xóa (ghi nhầm)
          </Button>
        )}
      </div>
    </form>
  )
}

// Settling later: the holder has left, or is about to.
function SettleNow({
  roomId,
  open,
  action: { busy, error, run }
}: {
  roomId: number
  open: Deposit
  action: ReturnType<typeof useAction>
}) {
  const client = useQueryClient()
  const [on, setOn] = useState(false)
  const [when, setWhen] = useState(today())
  const fields = useSettle(roomId, on ? open : undefined)
  if (!on) {
    return (
      <Button type='button' variant='outline' className='h-11 justify-self-start' onClick={() => setOn(true)}>
        Tất toán cọc
      </Button>
    )
  }
  const submit = (ev: FormEvent) => {
    ev.preventDefault()
    void run(async () => {
      const body = { ...fields.input(), settledOn: when }
      await sendMoney(client, () => api('POST', `/rooms/${roomId}/deposit/settle`, body))
      toast('Đã tất toán tiền cọc.')
    })
  }
  return (
    <form onSubmit={submit} className='grid gap-3 rounded-xl border p-3' aria-label='Tất toán cọc'>
      <DateField label='Ngày tất toán' value={when} onChange={setWhen} hint='' />
      {fields.el}
      <ErrorBox message={error} />
      <div className='flex flex-wrap gap-2'>
        <Button type='submit' className='h-11' disabled={busy || !when}>
          Lưu tất toán
        </Button>
        <Button type='button' variant='ghost' className='h-11' onClick={() => setOn(false)}>
          Hủy
        </Button>
      </div>
    </form>
  )
}

function Settled({ roomId, last }: { roomId: number; last: Deposit }) {
  const client = useQueryClient()
  const { busy, error, run } = useAction()
  const reopen = async () => {
    const ok = await confirmDialog({
      title: 'Mở lại lần tất toán cọc?',
      body: `Xóa các khoản ${formatMoney(last.debtPart)} đã trừ vào hóa đơn từ cọc này, hóa đơn đó thành còn nợ. Cọc ${formatMoney(last.amount)} trở lại đang giữ.`,
      okText: 'Mở lại'
    })
    if (!ok) return
    void run(async () => {
      await sendMoney(client, () => api('POST', `/deposits/${last.id}/reopen`))
      toast('Đã mở lại tiền cọc.')
    })
  }
  return (
    <div className='grid gap-2'>
      <DepositResult roomId={roomId} deposit={last} />
      <ErrorBox message={error} />
      <Button type='button' variant='ghost' className='h-11 justify-self-start' disabled={busy} onClick={reopen}>
        Mở lại (tất toán nhầm)
      </Button>
    </div>
  )
}

// The room's deposit in its edit panel: take or change it, settle it later, undo a settlement.
export function DepositSection({ roomId, tenants }: { roomId: number; tenants: { name: string; isMain: boolean }[] }) {
  const q = useDeposits(roomId)
  const action = useAction()
  const settling = useAction()
  const [round, setRound] = useState(0)
  const open = q.data?.find((d) => !d.settledOn)
  const last = q.data?.[0]
  return (
    <section aria-label='Tiền cọc' className='mt-6 grid gap-3 border-t pt-4'>
      <h3 className='font-semibold'>Tiền cọc</h3>
      {q.isError ? (
        <ErrorBox message={q.error.message} />
      ) : !q.data ? (
        <p role='status' className='text-sm text-muted-foreground'>
          Đang tải…
        </p>
      ) : (
        <>
          {last?.settledOn && <Settled roomId={roomId} last={last} />}
          <Held
            key={`${open?.id}/${round}`}
            redraw={() => setRound((n) => n + 1)}
            roomId={roomId}
            open={open}
            canTake={tenants.some((t) => t.isMain)}
            action={action}
          />
          {open && <SettleNow roomId={roomId} open={open} action={settling} />}
        </>
      )}
    </section>
  )
}
