import { useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, Pencil, Printer, QrCode as QrIcon, Trash2 } from 'lucide-react'
import { toast as sonner } from 'sonner'
import { api } from '@/lib/api'
import {
  amountDue,
  formatDate,
  formatMoney,
  formatMonth,
  lastPaidOn,
  missingFees,
  owedOf,
  prorate,
  shortDate,
  type Fee
} from '@/lib/calc'
import { branchQuery } from '@/lib/branch-store'
import { confirmDialog } from '@/components/Dialogs'
import { toast } from '@/components/Toast'
import { CollectForm } from './CollectForm'
import { debtsKey, sendMoney } from './money'
import { Button } from '@/components/ui/button'
import { BillList, Line } from '@/components/Bill'
import { QrCode } from '@/components/QrCode'
import { cn } from '@/lib/utils'
import { StatusBadge } from '@/components/StatusBadge'
import type { Branch } from '@/lib/branch-store'
import { BANK_ERROR, bankOf, invoiceQr, type Banks, type BankStatus } from './qr'
import { printSlips } from './slip'
import { SlipShare } from './SlipShare'
import { debtKey, METHOD, type Debt, type Invoice, type Payment } from './types'

// The collect form of this invoice's person: every month they owe, read fresh when it opens.
function CollectHere({ inv, close }: { inv: Invoice; close: () => void }) {
  const q = useQuery({
    queryKey: debtsKey(inv.branchId),
    queryFn: () => api<Debt[]>('GET', branchQuery('/debts', inv.branchId))
  })
  const debt = q.data?.find((d) => debtKey(d) === debtKey(inv))
  if (debt) return <CollectForm debt={debt} onDone={close} onCancel={close} />
  return (
    <p role='status' className='text-sm text-muted-foreground'>
      {q.isError ? `Không tải được số nợ. ${q.error.message}` : q.data ? 'Không còn nợ.' : 'Đang tải số nợ…'}
    </p>
  )
}

// One invoice of the room in the side panel: state, money, pay, print, edit, and the bill itself.
export function InvoiceDetail({
  inv,
  roomFees,
  titled,
  onEdit,
  bank,
  branches,
  bankStatus = 'success'
}: {
  inv: Invoice
  bank?: Banks
  branches?: Branch[]
  bankStatus?: BankStatus
  roomFees: Fee[]
  titled?: boolean // the panel's title already names this person
  onEdit: (add?: Fee[]) => void
}) {
  const client = useQueryClient()
  const [showQr, setShowQr] = useState(false)
  const [collecting, setCollecting] = useState(false)
  const payButton = useRef<HTMLButtonElement>(null)
  const qr = invoiceQr(inv, bankOf(bank, inv))
  const paid = !!inv.paidAt
  const due = amountDue(inv)
  const paidOn = lastPaidOn(inv.payments)
  const fromDeposit = inv.payments.some((p) => p.method === 'deposit')

  const change = async (send: () => Promise<unknown>, done: string) => {
    try {
      await sendMoney(client, send)
      toast(done)
    } catch (e) {
      sonner.error(`Phòng ${inv.roomName}: ${(e as Error).message}`, { duration: 5000 })
    }
  }
  const removeBatch = async (p: Payment) => {
    const ok = await confirmDialog({
      title: `Xóa lần thu ngày ${formatDate(p.paidOn)}?`,
      body: `Hóa đơn này nhận ${formatMoney(p.amount)} từ lần thu đó. Xóa là xóa cả lần thu, kể cả phần đã trừ vào các tháng khác.`,
      okText: 'Xóa lần thu'
    })
    if (ok) await change(() => api('DELETE', `/payments/${p.batchId}`), `Đã xóa lần thu ngày ${formatDate(p.paidOn)}.`)
  }
  // "Chưa thu" drops this invoice's payments only, so it says which.
  const unpay = async () => {
    if (inv.payments.length) {
      const ok = await confirmDialog({
        title: `Chuyển hóa đơn tháng ${formatMonth(inv.month)} thành chưa thu?`,
        body: `Sẽ xóa tiền đã ghi cho hóa đơn này: ${inv.payments.map((p) => `${formatMoney(p.amount)} (${METHOD[p.method].toLowerCase()}, ngày ${formatDate(p.paidOn)})`).join('; ')}.`,
        okText: 'Xóa tiền đã ghi'
      })
      if (!ok) return
    }
    await change(() => api('POST', `/invoices/${inv.id}/unpay`), `Phòng ${inv.roomName} chuyển lại thành chưa thu.`)
  }
  const closeCollect = () => {
    setCollecting(false)
    setTimeout(() => (payButton.current ?? document.querySelector<HTMLElement>('[data-k="panel-title"]'))?.focus())
  }
  const sr = (text: string) => <span className='sr-only'>{` ${text} ${inv.roomName}`}</span>
  const notCharged = inv.canDelete ? missingFees(inv.fees, roomFees) : []
  // On a part-month invoice a fee that rounds to 0 is left out on purpose; adding the full-month amount would be wrong.
  // Invoices from before the rounding line rounded each fee to 1.000 đ, so a share under 500 đ was left out.
  const dropped = inv.rounding == null ? 500 : 1
  const rounded = notCharged.filter((f) => prorate(f.amount, inv.days, inv.monthDays) < dropped)
  const missing = notCharged.filter((f) => !rounded.includes(f))
  return (
    <section aria-label={`Hóa đơn ${inv.closing ? 'trả phòng ' : ''}${inv.tenantName}`} className='grid gap-4'>
      {!titled && (
        <div className='flex flex-wrap items-center gap-2'>
          <strong>{inv.tenantName}</strong>
          {inv.phone && <span className='text-sm text-muted-foreground tabular-nums'>{inv.phone}</span>}
          {inv.closing && <StatusBadge kind='closing'>{`Trả phòng ${shortDate(inv.toDate!)}`}</StatusBadge>}
        </div>
      )}
      <div
        className={cn(
          'money-box grid gap-2 rounded-lg px-4 py-3',
          paid ? 'bg-emerald-50 dark:bg-emerald-950/40' : 'bg-owe/10'
        )}
      >
        <div className='flex flex-wrap items-end justify-between gap-x-3 gap-y-2'>
          <div className={paid ? 'text-emerald-700 dark:text-emerald-400' : 'text-owe-text'}>
            <p className='text-sm font-semibold'>
              {paid ? `Đã thu${paidOn ? ` ${shortDate(paidOn)}` : ''}` : 'Còn nợ'}
            </p>
            <p className='text-[1.75rem] leading-9 font-bold tabular-nums'>
              {formatMoney(paid ? inv.total : owedOf(inv))}
            </p>
          </div>
          <dl className='grid gap-1 text-sm tabular-nums'>
            <div className='flex items-baseline justify-between gap-4'>
              <dt>Tháng này</dt>
              <dd className='font-semibold'>{formatMoney(inv.total)}</dd>
            </div>
            <div className='flex items-baseline justify-between gap-4'>
              <dt>Đã trả</dt>
              <dd className='font-semibold'>{formatMoney(inv.paid)}</dd>
            </div>
          </dl>
        </div>
        {inv.oldDebt.length > 0 && (
          <dl className='grid gap-1 border-t pt-2 text-sm text-owe-text tabular-nums'>
            {inv.oldDebt.map((o, i) => (
              <div key={i} className='flex items-baseline justify-between gap-3'>
                <dt>{`Nợ cũ tháng ${formatMonth(o.month)}`}</dt>
                <dd className='font-semibold'>{formatMoney(o.owed)}</dd>
              </div>
            ))}
            <div className='flex items-baseline justify-between gap-3 border-t pt-1 font-bold'>
              <dt>Phải thu cả nợ cũ</dt>
              <dd className='text-base'>{formatMoney(due)}</dd>
            </div>
          </dl>
        )}
      </div>
      <div className='flex flex-wrap gap-2'>
        {(!paid || due > 0) && (
          <Button
            ref={payButton}
            type='button'
            className='h-11'
            data-k={`pay-${inv.id}`}
            aria-expanded={due > 0 ? collecting : undefined}
            onClick={() => {
              // A 0 đồng invoice has nothing to collect: it is only marked.
              if (due > 0) {
                setCollecting((v) => !v)
              } else {
                void change(() => api('POST', `/invoices/${inv.id}/pay`), `Đã đánh dấu phòng ${inv.roomName} đã thu.`)
              }
            }}
          >
            <Check />
            Thu tiền{sr('phòng')}
          </Button>
        )}
        {paid && !fromDeposit && (
          <Button
            type='button'
            className='h-11'
            variant='outline'
            data-k={`pay-${inv.id}`}
            onClick={() => {
              void unpay()
            }}
          >
            Bỏ đánh dấu đã thu{sr('phòng')}
          </Button>
        )}
        {qr && (
          <Button
            type='button'
            className='h-11'
            variant='outline'
            aria-expanded={showQr}
            onClick={() => setShowQr((v) => !v)}
          >
            <QrIcon />
            {showQr ? 'Ẩn QR' : 'Hiện QR'}
            {sr('phòng')}
          </Button>
        )}
        <Button
          type='button'
          className='h-11'
          variant='outline'
          disabled={bankStatus === 'pending'}
          onClick={() => printSlips([inv], bank, branches)}
        >
          <Printer />
          In phiếu{sr('phòng')}
        </Button>
        <Button type='button' className='h-11' variant='outline' data-k={`edit-${inv.id}`} onClick={() => onEdit()}>
          <Pencil />
          Sửa hóa đơn{sr('phòng')}
        </Button>
      </div>
      {collecting && due > 0 && <CollectHere inv={inv} close={closeCollect} />}
      <SlipShare inv={inv} bank={bank} branches={branches} disabled={bankStatus === 'pending'} />
      {inv.payments.length > 0 && (
        <div className='grid gap-1'>
          <h3 className='text-sm font-semibold'>Các lần trả</h3>
          <ul aria-label='Các lần trả' className='divide-y rounded-lg border'>
            {inv.payments.map((p, i) => (
              <li key={i} className='flex min-h-11 items-center justify-between gap-2 py-1 pr-1 pl-3 text-sm'>
                <span className='min-w-0 flex-1'>
                  {`${formatDate(p.paidOn)} · ${METHOD[p.method]}`}
                  {p.method === 'deposit' && (
                    <span className='block text-xs text-muted-foreground'>
                      Trừ từ tiền cọc nên không xóa riêng được.
                    </span>
                  )}
                </span>
                <strong className='tabular-nums'>{formatMoney(p.amount)}</strong>
                {p.method === 'deposit' ? (
                  <span className='w-11' />
                ) : (
                  <Button
                    type='button'
                    variant='ghost'
                    size='icon'
                    className='size-11 shrink-0 text-destructive hover:text-destructive'
                    aria-label={`Xóa lần thu ${formatMoney(p.amount)} ngày ${formatDate(p.paidOn)}`}
                    onClick={() => {
                      void removeBatch(p)
                    }}
                  >
                    <Trash2 />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      )}
      {bankStatus === 'error' && due > 0 && (
        <p role='status' className='text-sm text-amber-800 dark:text-amber-300'>
          {BANK_ERROR}
        </p>
      )}
      {qr && showQr && (
        <figure className='grid justify-items-center gap-2 rounded-xl border p-4 text-center'>
          <div className='rounded-md bg-white p-4'>
            <QrCode value={qr.payload} size={208} label={`Mã QR thu ${formatMoney(due)} phòng ${inv.roomName}`} />
          </div>
          <figcaption className='grid gap-0.5 text-sm'>
            <strong className='text-lg tabular-nums'>{formatMoney(due)}</strong>
            <span>{`Nội dung: ${qr.note}`}</span>
            <span className='text-muted-foreground [overflow-wrap:anywhere]'>{qr.line}</span>
          </figcaption>
        </figure>
      )}
      {missing.length > 0 && (
        <p className='text-sm text-amber-800 dark:text-amber-300'>{`Chưa tính: ${missing.map((f) => f.name).join(', ')}`}</p>
      )}
      {rounded.length > 0 && (
        <p className='text-xs text-muted-foreground'>{`${rounded.map((f) => f.name).join(', ')}: làm tròn về 0 vì ở ít ngày nên không tính.`}</p>
      )}
      <div className='border-t pt-3'>
        <BillList inv={inv}>
          {missing.length > 0 && (
            <div className='border-t py-2'>
              <p className='text-xs text-muted-foreground'>Phòng đang bật, chưa tính vào hóa đơn này:</p>
              <dl className='text-sm'>
                {missing.map((f) => (
                  <Line key={f.name} label={f.name} amount={f.amount} />
                ))}
              </dl>
              <Button type='button' variant='outline' size='sm' className='h-10' onClick={() => onEdit(missing)}>
                Cộng vào hóa đơn{sr('phòng')}
              </Button>
            </div>
          )}
        </BillList>
      </div>
    </section>
  )
}
