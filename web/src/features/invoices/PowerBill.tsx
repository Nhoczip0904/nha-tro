import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { api } from '@/lib/api'
import { formatInt, formatMoney, formatMonth, MAX_MONEY, MAX_READING, parseWhole } from '@/lib/calc'
import { confirmDialog, openPanel } from '@/components/Dialogs'
import { ErrorBox, Field, Grouped, NumberInput, StaleReload, useAction } from '@/components/forms'
import { toast } from '@/components/Toast'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'

export interface PowerBillData {
  kwh: number | null
  amount: number | null
  version: number | null
  billedKwh: number
  billedAmount: number
  over: number | null // null while no power bill is entered
}

interface Target {
  month: string
  branchId: number
}

// refresh: refetches the card and returns what the server now holds; a failed read throws.
type Refresh = () => Promise<PowerBillData | undefined>

export function openPowerBillForm(target: Target, bill: PowerBillData, refresh: Refresh) {
  const panel = openPanel(
    `Hóa đơn điện lực tháng ${formatMonth(target.month)}`,
    <PowerBillForm target={target} bill={bill} refresh={refresh} close={() => panel.close()} />
  )
}

function PowerBillForm({
  target,
  bill,
  refresh,
  close
}: {
  target: Target
  bill: PowerBillData
  refresh: Refresh
  close: () => void
}) {
  const [kwh, setKwh] = useState(bill.kwh == null ? '' : formatInt(bill.kwh))
  const [amount, setAmount] = useState(bill.amount == null ? '' : formatInt(bill.amount))
  const { busy, error, stale, run } = useAction()
  const { month, branchId } = target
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
          await api('PUT', '/power-bill', {
            branchId,
            month,
            kwh: parseWhole(kwh, MAX_READING),
            amount: parseWhole(amount, MAX_MONEY),
            version: bill.version
          })
          await done('Đã lưu hóa đơn điện lực.')
        })
      }}
    >
      <Field label='Số điện (kWh)'>
        <NumberInput name='kwh' className='h-11' value={kwh} max={MAX_READING} onChange={setKwh} />
      </Field>
      <div className='grid gap-1.5'>
        <Field label='Số tiền (đ)'>
          <NumberInput name='amount' className='h-11' value={amount} max={MAX_MONEY} onChange={setAmount} />
        </Field>
        <Grouped text={amount} />
      </div>
      <ErrorBox message={error} />
      <StaleReload
        show={stale}
        onReload={async () => {
          await run(async () => {
            const now = await refresh()
            if (now) openPowerBillForm(target, now, refresh)
          })
        }}
      />
      <div className='flex flex-wrap gap-2'>
        <Button type='submit' className='h-11' disabled={busy}>
          Lưu
        </Button>
        <Button type='button' variant='outline' className='h-11' onClick={close}>
          Hủy
        </Button>
        {bill.version != null && (
          <Button
            type='button'
            variant='ghost'
            className='ml-auto h-11'
            disabled={busy}
            onClick={async () => {
              const ok = await confirmDialog({
                title: 'Xóa hóa đơn điện lực?',
                body: `Số đã nhập cho tháng ${formatMonth(month)} sẽ bị xóa. Hóa đơn của các phòng không đổi.`,
                okText: 'Xóa'
              })
              if (!ok) return
              void run(async () => {
                await api('DELETE', `/power-bill?branchId=${branchId}&month=${month}&version=${bill.version}`)
                await done('Đã xóa hóa đơn điện lực.')
              })
            }}
          >
            Xóa
          </Button>
        )}
      </div>
    </form>
  )
}

// The electricity on the month's invoices next to the power company's bill. It only compares; nothing is blocked.
export function PowerBill({ month, branchId, early }: Target & { early: boolean }) {
  const q = useQuery({
    queryKey: ['power-bill', month, branchId],
    queryFn: () => api<PowerBillData>('GET', `/power-bill?branchId=${branchId}&month=${month}`),
    enabled: branchId > 0
  })
  const bill = q.data
  if (q.isError && !bill) {
    return (
      <p className='flex flex-wrap items-center gap-2 text-sm text-muted-foreground'>
        Chưa tải được phần đối chiếu tiền điện.
        <Button type='button' variant='outline' className='h-11' onClick={() => q.refetch()}>
          Tải phần này lại
        </Button>
      </p>
    )
  }
  if (!bill) return null
  const diff = bill.amount == null ? null : bill.billedAmount - bill.amount
  const refresh = async () => (await q.refetch({ throwOnError: true })).data
  return (
    <Card role='region' aria-label='Đối chiếu tiền điện' className='gap-2 px-3 py-3 md:px-4'>
      <div className='flex flex-wrap items-center gap-3'>
        <div className='flex-[1_1_220px] text-[15px] tabular-nums'>
          <p>
            Điện đã tính cho phòng: <b>{formatMoney(bill.billedAmount)}</b> ({formatInt(bill.billedKwh)} kWh)
          </p>
          <p>
            Hóa đơn điện lực:{' '}
            {bill.amount == null ? (
              'chưa đối chiếu'
            ) : (
              <>
                <b>{formatMoney(bill.amount)}</b> ({formatInt(bill.kwh!)} kWh)
              </>
            )}
          </p>
          {diff != null && (
            <p>
              Chênh lệch:{' '}
              <b>
                {diff > 0 && '+'}
                {formatMoney(diff)}
              </b>
            </p>
          )}
        </div>
        <Button
          type='button'
          variant='outline'
          className='h-11 flex-auto md:flex-none'
          disabled={early}
          onClick={() => openPowerBillForm({ month, branchId }, bill, refresh)}
        >
          {bill.amount == null ? 'Nhập' : 'Sửa'}
          <span className='sr-only'> hóa đơn điện lực</span>
        </Button>
      </div>
    </Card>
  )
}
