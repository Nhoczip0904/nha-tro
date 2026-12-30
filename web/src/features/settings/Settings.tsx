import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Page } from '@/app/Page'
import { useBranches, useConcreteBranch } from '@/lib/branch-store'
import { confirmDialog, openPanel } from '@/components/Dialogs'
import { ErrorBox, Field, NumberInput, useAction } from '@/components/forms'
import { Load } from '@/components/Load'
import { api, type ApiError, type NeedStart } from '@/lib/api'
import { formatMoney, MAX_MONEY, MAX_READING, parseReading, parseWhole, type WaterMode } from '@/lib/calc'
import { Icon } from '@/lib/icons'
import { WATER_MODES } from '@/lib/water'
import { Button } from '@/components/ui/button'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { BankCard } from './BankCard'

interface Prices {
  electricPrice: number
  waterPrice: number
  waterMode: WaterMode
}
interface FeeItem {
  id: number
  name: string
  amount: number
  roomCount: number
}
const keyOf = (branchId: number) => ['settings', branchId]
const MAX_FEES = 20
const money = (data: FormData, name: string) => parseWhole(String(data.get(name)), MAX_MONEY)

function FeeForm({
  fee,
  branchId,
  onSaved,
  close
}: {
  fee: FeeItem | null
  branchId: number
  onSaved: () => Promise<void>
  close: () => void
}) {
  const { busy, error, run } = useAction()
  const submit = (ev: FormEvent<HTMLFormElement>) => {
    ev.preventDefault()
    const data = new FormData(ev.currentTarget)
    run(async () => {
      await api(fee ? 'PUT' : 'POST', fee ? `/fees/${fee.id}` : `/fees?branchId=${branchId}`, {
        name: String(data.get('name')).trim(),
        amount: money(data, 'amount')
      })
      close()
      await onSaved()
    })
  }
  return (
    <form className='grid gap-4 px-4 pb-4' onSubmit={submit}>
      <Field label='Tên phí'>
        <Input
          name='name'
          required
          maxLength={100}
          autoComplete='off'
          placeholder='Wifi, gửi xe, rác…'
          defaultValue={fee?.name}
        />
      </Field>
      <Field
        label='Mức mặc định (đ mỗi phòng mỗi tháng)'
        hint={
          fee
            ? 'Phòng đang có mức riêng thì giữ nguyên mức đó.'
            : 'Phí mới bật cho mọi phòng. Tắt hoặc đổi mức riêng trong phần Phòng.'
        }
      >
        <NumberInput name='amount' value={fee ? fee.amount : ''} max={MAX_MONEY} />
      </Field>
      <ErrorBox message={error} />
      <div className='flex gap-2'>
        <Button type='submit' disabled={busy}>
          Lưu phí
        </Button>
        <Button variant='outline' type='button' onClick={close}>
          Hủy
        </Button>
      </div>
    </form>
  )
}

function FeeSection({ fees, branchId }: { fees: FeeItem[]; branchId: number }) {
  const qc = useQueryClient()
  const add = useRef<HTMLButtonElement>(null)
  const [error, setError] = useState('')
  const [busyId, setBusyId] = useState<number | null>(null)
  // Reloads only the fee list (the price form keeps what was typed); a failure is told in place.
  const reload = async () => {
    try {
      const next = await api<FeeItem[]>('GET', `/fees?branchId=${branchId}`)
      qc.setQueryData<[Prices, FeeItem[]]>(keyOf(branchId), (old) => old && [old[0], next])
      setError('')
      add.current?.focus()
    } catch (e) {
      setError(`Đã lưu nhưng chưa tải lại được danh sách. ${(e as Error).message}`)
    }
  }
  const edit = (fee: FeeItem | null) => {
    const modal = openPanel(
      fee ? `Sửa phí ${fee.name}` : 'Thêm phí hằng tháng',
      <FeeForm fee={fee} branchId={branchId} onSaved={reload} close={() => modal.close()} />
    )
  }
  const remove = async (f: FeeItem) => {
    const ok = await confirmDialog({
      title: `Xóa phí ${f.name}?`,
      body: 'Phí này sẽ bỏ khỏi mọi phòng, kể cả mức riêng đã nhập. Hóa đơn đã lập giữ nguyên.',
      okText: 'Xóa phí'
    })
    if (!ok) return
    setError('')
    setBusyId(f.id)
    try {
      await api('DELETE', `/fees/${f.id}`)
      await reload()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusyId(null)
    }
  }
  const more = (f: FeeItem) => <span className='sr-only'>{` phí ${f.name}`}</span>
  return (
    <Card className='fee-items'>
      <CardHeader>
        <CardTitle className='flex items-center gap-2 text-lg'>
          <Icon name='wallet' size={20} />
          Phí hằng tháng
        </CardTitle>
        <CardAction>
          <Button
            variant='outline'
            type='button'
            ref={add}
            disabled={fees.length >= MAX_FEES}
            onClick={() => edit(null)}
          >
            <Icon name='plus' />
            Thêm phí
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className='grid gap-3'>
        {fees.length ? (
          <ul className='divide-y rounded-md border'>
            {fees.map((f) => (
              <li className='flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2' key={f.id}>
                <div className='min-w-0 flex-1'>
                  <h3 className='truncate font-medium'>{f.name}</h3>
                  <p className='text-xs text-muted-foreground'>{`${f.roomCount} phòng đang bật`}</p>
                </div>
                <p className='font-semibold tabular-nums'>{formatMoney(f.amount)}</p>
                <div className='flex w-full justify-end gap-1 sm:w-auto'>
                  <Button variant='ghost' type='button' onClick={() => edit(f)}>
                    Sửa{more(f)}
                  </Button>
                  <Button
                    variant='ghost'
                    className='text-destructive hover:text-destructive'
                    type='button'
                    disabled={busyId === f.id}
                    onClick={() => remove(f)}
                  >
                    Xóa{more(f)}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className='text-sm text-muted-foreground'>
            Chưa có phí nào. Thêm wifi, gửi xe, rác… để tự cộng vào hóa đơn mỗi tháng.
          </p>
        )}
        <ErrorBox message={error} />
      </CardContent>
    </Card>
  )
}

function PriceForm({ cur, branchId }: { cur: Prices; branchId: number }) {
  const qc = useQueryClient()
  const { busy, error, run } = useAction()
  const [ok, setOk] = useState('')
  const [mode, setMode] = useState(cur.waterMode)
  const [need, setNeed] = useState<NeedStart[]>([]) // rooms the server wants a meter reading for
  const [readings, setReadings] = useState<Record<number, string>>({}) // kept while another way is looked at
  const needBox = useRef<HTMLDivElement>(null)
  // only when the server's list arrives: coming back to the meter must not pull focus off the radios
  useEffect(() => needBox.current?.querySelector('input')?.focus(), [need])
  const priceLabel = WATER_MODES.find((w) => w.mode === mode)?.priceLabel
  const starts = mode === 'meter' ? need : []
  const submit = (ev: FormEvent<HTMLFormElement>) => {
    ev.preventDefault()
    setOk('')
    const data = new FormData(ev.currentTarget)
    run(async () => {
      const next = {
        electricPrice: money(data, 'electricPrice'),
        waterPrice: priceLabel ? money(data, 'waterPrice') : 0,
        waterMode: mode
      } as Prices
      const waterStarts = starts.map((r) => ({
        roomId: r.roomId,
        reading: parseReading(String(data.get(`start-${r.roomId}`)))
      }))
      try {
        await api('PUT', `/settings?branchId=${branchId}`, {
          ...next,
          waterStarts: waterStarts.length ? waterStarts : undefined
        })
      } catch (e) {
        const { needStart } = e as ApiError
        if (needStart) setNeed(needStart)
        throw e
      }
      setNeed([])
      qc.setQueryData<[Prices, FeeItem[]]>(keyOf(branchId), (old) => old && [next, old[1]]) // coming back shows these, not the old prices
      setOk('Đã lưu. Cách tính và giá mới áp dụng cho hóa đơn lập từ bây giờ; hóa đơn cũ giữ nguyên.')
    })
  }
  return (
    <Card>
      <form className='grid gap-6' onInput={() => setOk('')} onSubmit={submit}>
        <CardHeader>
          <CardTitle className='flex items-center gap-2 text-lg'>
            <Icon name='bolt' size={20} />
            Giá điện và nước
          </CardTitle>
        </CardHeader>
        <CardContent className='grid gap-4'>
          <Field label='Giá điện (đ mỗi kWh)'>
            <NumberInput name='electricPrice' value={cur.electricPrice} max={MAX_MONEY} className='h-11' />
          </Field>
          <fieldset className='grid gap-2'>
            <legend className='mb-1.5 text-sm font-medium'>Tính tiền nước</legend>
            {WATER_MODES.map((w) => (
              <label
                key={w.mode}
                className='flex min-h-11 cursor-pointer items-center gap-3 rounded-md border px-3 py-2 text-sm has-checked:border-brand-700 has-checked:bg-brand-100/50 dark:has-checked:border-primary dark:has-checked:bg-accent'
              >
                <input
                  className='size-4 shrink-0 accent-brand-700'
                  type='radio'
                  name='waterMode'
                  checked={mode === w.mode}
                  onChange={() => setMode(w.mode)}
                />
                <span className='grid'>
                  <span className='font-medium'>{w.name}</span>
                  <span className='text-xs text-muted-foreground'>{w.how}</span>
                </span>
              </label>
            ))}
          </fieldset>
          {priceLabel && (
            <Field label={priceLabel}>
              {/* another way starts empty: a price per m³ must not become a price per person */}
              <NumberInput
                key={mode}
                name='waterPrice'
                value={mode === cur.waterMode ? cur.waterPrice : ''}
                max={MAX_MONEY}
                className='h-11'
              />
            </Field>
          )}
          {starts.length > 0 && (
            <div ref={needBox} className='grid gap-3 rounded-md border p-3'>
              <p className='text-sm'>
                Các phòng này đang không tính theo đồng hồ. Nhập số nước đang có trên đồng hồ để không tính nhầm phần đã
                dùng trước đó, rồi bấm Lưu giá.
              </p>
              {starts.map((r) => (
                <Field key={r.roomId} label={`Số nước trên đồng hồ, ${r.roomName}`}>
                  <NumberInput
                    name={`start-${r.roomId}`}
                    value={readings[r.roomId] ?? ''}
                    max={MAX_READING}
                    onChange={(t) => setReadings((old) => ({ ...old, [r.roomId]: t }))}
                    className='h-11'
                  />
                </Field>
              ))}
            </div>
          )}
          <ErrorBox message={error} />
          <p className='ok text-sm font-medium text-brand-700 empty:hidden dark:text-primary' role='status'>
            {ok}
          </p>
          <div>
            <Button type='submit' disabled={busy}>
              Lưu giá
            </Button>
          </div>
        </CardContent>
      </form>
    </Card>
  )
}

function BranchSettings({ branchId, name }: { branchId: number; name: string | null }) {
  const query = useQuery({
    queryKey: keyOf(branchId),
    queryFn: () =>
      Promise.all([
        api<Prices>('GET', `/settings?branchId=${branchId}`),
        api<FeeItem[]>('GET', `/fees?branchId=${branchId}`)
      ]) as Promise<[Prices, FeeItem[]]>
  })
  return (
    <Load query={query} className='grid gap-4'>
      {([cur, fees]) => (
        <>
          {name && <h2 className='text-base font-semibold'>{`Chi nhánh ${name}`}</h2>}
          {cur.electricPrice === 0 && (cur.waterPrice === 0 || cur.waterMode === 'none') && (
            <p className='notice rounded-md border border-amber-400 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-100'>
              {`Bạn chưa nhập giá điện${cur.waterMode === 'none' ? '' : ' và giá nước'}. Nhập giá ở đây trước khi lập hóa đơn đầu tiên.`}
            </p>
          )}
          <div className='settings grid items-start gap-4 lg:grid-cols-2'>
            <PriceForm cur={cur} branchId={branchId} />
            <FeeSection fees={fees} branchId={branchId} />
            <BankCard branchId={branchId} />
          </div>
        </>
      )}
    </Load>
  )
}

export function Settings() {
  const branchId = useConcreteBranch()
  const branches = useBranches()
  const list = branches.data ?? []
  const current = list.find((b) => b.id === branchId)
  return (
    <Page title='Cài đặt' className='band-end'>
      {branchId > 0 && (
        <BranchSettings key={branchId} branchId={branchId} name={list.length > 1 ? (current?.name ?? null) : null} />
      )}
    </Page>
  )
}
