import { useId, useState } from 'react'
import { api, ApiError } from '@/lib/api'
import type { Branch } from '@/lib/branch-store'
import { currentMonth, formatInt, formatMonth, MAX_MONEY, newBatchId, parseWhole, today } from '@/lib/calc'
import { confirmDialog, openPanel } from '@/components/Dialogs'
import {
  DateInput,
  ErrorBox,
  Field,
  Grouped,
  NumberInput,
  selectClass,
  StaleReload,
  useAction
} from '@/components/forms'
import { toast } from '@/components/Toast'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { KIND_LABEL, type CashflowData, type CashItem, type ExpenseKind } from './types'

export interface ExpenseTarget {
  month: string // the month on screen: an edit of a repeating one counts from here
  branchId: number | null // where a new one starts; null = shared
  branches: Branch[]
  item?: CashItem // the expense to edit; left out = a new one
  refresh: () => Promise<CashflowData | undefined>
}

export function openExpenseForm(target: ExpenseTarget) {
  const panel = openPanel(
    target.item ? 'Sửa khoản chi' : 'Thêm khoản chi',
    <ExpenseForm target={target} close={() => panel.close()} />
  )
}

const GONE = 'Khoản này đã được đổi hoặc bỏ ở nơi khác. Mở lại từ danh sách.'

const lastDay = (month: string) => {
  const [y, m] = month.split('-').map(Number)
  return `${month}-${new Date(y!, m!, 0).getDate()}`
}

function ExpenseForm({ target, close }: { target: ExpenseTarget; close: () => void }) {
  const { month, branches, item, refresh } = target
  const several = branches.length > 1
  const end = month === currentMonth() ? today() : lastDay(month)
  // A repeating one stays in the month on screen, days still ahead included. A one-off keeps at least its own day.
  const limits = item?.repeats
    ? { min: `${month}-01`, max: lastDay(month) }
    : item && item.date! > today()
      ? { max: item.date! }
      : {}
  const [kind, setKind] = useState<ExpenseKind>(item?.kind ?? 'rent')
  const [amount, setAmount] = useState(item ? formatInt(item.amount) : '')
  const [branchId, setBranchId] = useState(item ? item.branchId : several ? target.branchId : (branches[0]?.id ?? null))
  const [spentOn, setSpentOn] = useState(item?.date ?? end)
  const [note, setNote] = useState(item?.note ?? '')
  const [repeats, setRepeats] = useState(item?.repeats ?? false)
  const [batchId] = useState(newBatchId) // a save tried again after a lost answer is kept once
  const { busy, error, stale, run } = useAction()
  const repeatHint = useId()
  // Changes or removes the expense on screen. Not found: it may be gone from the month since the form was opened.
  const send = async (method: 'PUT' | 'DELETE', path: string, body?: unknown) => {
    try {
      await api(method, path, body)
      return true
    } catch (e) {
      if (!(e instanceof ApiError && e.status === 404)) throw e
      const now = await refresh()
      if (!now || now.items.some((i) => i.source === 'expense' && i.id === item?.id)) throw e
      close()
      toast(GONE)
      return false
    }
  }
  const done = async (text: string) => {
    await refresh().catch(() => {}) // before closing: the next edit starts from the new version
    close()
    toast(text)
  }
  return (
    <form
      className='grid gap-4'
      onSubmit={(ev) => {
        ev.preventDefault()
        void run(async () => {
          const body = {
            branchId,
            kind,
            amount: parseWhole(amount, MAX_MONEY),
            spentOn,
            repeats,
            note: note.trim() || null
          }
          if (!item) await api('POST', '/expenses', { ...body, batchId })
          else if (!(await send('PUT', `/expenses/${item.id}`, { ...body, month, version: item.version }))) return
          const saved = spentOn.slice(0, 7)
          await done(saved === month ? 'Đã lưu khoản chi.' : `Đã lưu vào tháng ${formatMonth(saved)}.`)
        })
      }}
    >
      {item?.repeats && (
        <p className='text-sm font-medium'>{`Đổi từ tháng ${formatMonth(month)} trở đi, kể cả các tháng sau đã sửa riêng. Các tháng trước giữ nguyên.`}</p>
      )}
      <fieldset className='grid gap-1.5'>
        <legend className='mb-1.5 text-sm font-medium'>Loại khoản chi</legend>
        <div className='flex flex-wrap gap-2'>
          {(Object.keys(KIND_LABEL) as ExpenseKind[]).map((k) => (
            <label
              key={k}
              className='relative flex h-11 cursor-pointer items-center rounded-full border border-input px-4 text-sm font-medium has-checked:border-primary has-checked:bg-primary has-checked:text-primary-foreground has-focus-visible:ring-[3px] has-focus-visible:ring-ring/50'
            >
              <input type='radio' name='kind' className='sr-only' checked={kind === k} onChange={() => setKind(k)} />
              {KIND_LABEL[k]}
            </label>
          ))}
        </div>
        <p className='text-xs text-muted-foreground'>Tiền điện nhập ở Hóa đơn điện lực, trong trang Hóa đơn.</p>
      </fieldset>
      <div className='grid gap-1.5'>
        <Field label='Số tiền (đ)'>
          <NumberInput
            name='amount'
            className='h-12 text-lg font-semibold'
            value={amount}
            max={MAX_MONEY}
            onChange={setAmount}
          />
        </Field>
        <Grouped text={amount} />
      </div>
      <div className='grid grid-cols-[repeat(auto-fit,minmax(min(100%,9.5rem),1fr))] gap-3'>
        {several && (
          <Field label='Chi nhánh'>
            <select
              className={cn(selectClass, 'h-11')}
              value={branchId ?? ''}
              onChange={(e) => setBranchId(e.target.value ? Number(e.target.value) : null)}
            >
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
              <option value=''>Chi chung</option>
            </select>
          </Field>
        )}
        <Field label='Ngày chi'>
          <DateInput
            className='h-11'
            required
            {...limits}
            value={spentOn}
            onChange={(e) => setSpentOn(e.target.value)}
          />
        </Field>
      </div>
      <Field label={kind === 'other' ? 'Tên khoản chi' : 'Ghi chú'}>
        <Input
          className='h-11'
          maxLength={100}
          autoComplete='off'
          required={kind === 'other'}
          placeholder={kind === 'other' ? undefined : 'Không bắt buộc'}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </Field>
      <div>
        <label className='check flex min-h-11 items-center gap-2.5 text-sm font-medium'>
          <input
            type='checkbox'
            className='size-5 shrink-0 accent-brand-700'
            aria-describedby={repeatHint}
            checked={repeats}
            onChange={(e) => setRepeats(e.target.checked)}
          />
          Lặp hằng tháng
        </label>
        <p id={repeatHint} className='pl-7.5 text-sm text-muted-foreground'>
          {item?.repeats && !repeats
            ? 'Các tháng sau sẽ không còn khoản này.'
            : 'Các tháng sau tự có, sửa hoặc bỏ lúc nào cũng được.'}
        </p>
      </div>
      <ErrorBox message={error} />
      <StaleReload
        show={stale}
        onReload={async () => {
          await run(async () => {
            const now = await refresh()
            if (!now) return
            const fresh = now.items.find((i) => i.source === 'expense' && i.id === item?.id)
            if (fresh) openExpenseForm({ ...target, item: fresh })
            else {
              close()
              toast(GONE)
            }
          })
        }}
      />
      <div className='flex flex-wrap justify-end gap-2'>
        {item && (
          <Button
            type='button'
            variant='ghost'
            className='mr-auto h-11'
            disabled={busy}
            onClick={async () => {
              const from = formatMonth(month)
              const ok = await confirmDialog(
                item.repeats
                  ? {
                      title: `Bỏ khoản này từ tháng ${from}?`,
                      body: 'Các tháng trước giữ nguyên, mọi tháng sau đều bỏ.',
                      okText: 'Bỏ'
                    }
                  : { title: 'Xóa khoản chi?', body: 'Khoản chi này sẽ bị xóa.', okText: 'Xóa' }
              )
              if (!ok) return
              void run(async () => {
                if (await send('DELETE', `/expenses/${item.id}?month=${month}&version=${item.version}`)) {
                  await done(item.repeats ? `Đã bỏ khoản chi từ tháng ${from}.` : 'Đã xóa khoản chi.')
                }
              })
            }}
          >
            {item.repeats ? 'Bỏ khoản này' : 'Xóa'}
          </Button>
        )}
        <Button type='button' variant='outline' className='h-11' onClick={close}>
          Hủy
        </Button>
        <Button type='submit' className='h-11' disabled={busy}>
          Lưu khoản chi
        </Button>
      </div>
    </form>
  )
}
