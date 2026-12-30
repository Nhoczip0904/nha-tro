import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { Check, Copy, ImageDown, MessageCircle, Share2, X } from 'lucide-react'
import { toast as sonner } from 'sonner'
import { api, ApiError } from '@/lib/api'
import type { Branch } from '@/lib/branch-store'
import { amountDue, currentMonth, monthsText, walkOrder } from '@/lib/calc'
import { cn } from '@/lib/utils'
import { Page } from '@/app/Page'
import { Load } from '@/components/Load'
import { usePhone } from '@/components/media'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import { BANK_ERROR, type Banks, type BankStatus } from './qr'
import type { Invoice, MonthData } from './types'
import { useBanks } from './useBanks'
import { invoicesKey, useInvoicesView } from './useInvoicesView'
import { useSlip } from './useSlip'

interface Banking {
  bank: Banks
  branches?: Branch[]
  bankStatus: BankStatus
}

const SENT = 'bg-brand-50 text-brand-800 dark:bg-accent dark:text-accent-foreground'
const show = (error: string) => sonner.error(error, { duration: 5000 })

// Sending the month's unpaid invoices one after another. Only the owner's press marks one as sent.
export function SendPage() {
  const { month, branchId, q, reload } = useInvoicesView()
  const banking = useBanks()
  return (
    <Page
      title={`Gửi hóa đơn ${monthsText([month], currentMonth())}`}
      right={
        <Button asChild variant='outline' className='h-11'>
          <a href='#/hoa-don'>
            <X />
            Đóng
          </a>
        </Button>
      }
    >
      {/* A failed refetch keeps the page; only a failed first load takes the screen. */}
      <Load query={{ ...q, isError: q.isError && !q.data } as typeof q}>
        {(d) => (
          <Walk key={`${month}/${branchId}`} data={d} month={month} branchId={branchId} reload={reload} {...banking} />
        )}
      </Load>
    </Page>
  )
}

function Walk({
  data,
  month,
  branchId,
  reload,
  ...banking
}: Banking & { data: MonthData; month: string; branchId: number; reload: () => Promise<void> }) {
  const client = useQueryClient()
  const phone = usePhone()
  const floors = new Map(data.rooms.map((r) => [r.id, r.floor]))
  const items = walkOrder(
    data.invoices
      .filter((i) => i.paid < i.total)
      .map((inv) => ({ name: inv.roomName, floor: floors.get(inv.roomId) ?? 0, inv }))
  ).map((x) => x.inv)
  const left = items.filter((i) => !i.sentAt)
  // null: past the end of the list
  const [pick, setPick] = useState<number | null>(() => left[0]?.id ?? null)
  const [busy, setBusy] = useState(false)
  // an invoice that left the list (paid or deleted meanwhile) gives way to the first one still to send
  const cur = pick === null ? undefined : (items.find((i) => i.id === pick) ?? left[0])
  const at = cur ? items.indexOf(cur) : -1
  const later = items.slice(at + 1).find((i) => !i.sentAt)
  const next = later ?? left.find((i) => i.id !== cur?.id) // after "Đã gửi": back to the ones put off

  if (!items.length) return <p>Không còn hóa đơn nào chưa thu để gửi.</p>

  const mark = async (inv: Invoice, sent: boolean) => {
    setBusy(true)
    try {
      // due: what the slip on screen asks for; the server refuses (409) when an edit or a payment changed it
      const body = sent ? { sent, due: amountDue(inv) } : { sent }
      const res = await api<Invoice>('POST', `/invoices/${inv.id}/sent`, body)
      client.setQueryData<MonthData>(
        invoicesKey(month, branchId),
        (d) => d && { ...d, invoices: d.invoices.map((i) => (i.id === res.id ? res : i)) }
      )
      if (sent) setPick(next?.id ?? null)
    } catch (e) {
      show((e as Error).message)
      // amount changed (409) or invoice deleted (404) on another device
      if (e instanceof ApiError && (e.status === 409 || e.status === 404)) await reload()
    } finally {
      setBusy(false)
    }
  }
  const sentCount = items.length - left.length
  const current = cur ? (
    <Current
      key={cur.id}
      inv={cur}
      next={next?.roomName}
      busy={busy}
      onSent={(sent) => mark(cur, sent)}
      onSkip={() => setPick(later?.id ?? null)}
      {...banking}
    />
  ) : (
    <Card className='items-center gap-2 px-4 text-center'>
      <EndTitle>{left.length ? `Còn ${left.length} phòng chưa gửi` : `Đã gửi hết ${items.length} phòng`}</EndTitle>
      <span className='text-sm text-muted-foreground'>
        {left.length
          ? `Phòng ${left.map((i) => i.roomName).join(', ')}. Bấm số phòng ở trên để gửi tiếp.`
          : 'Bấm số phòng để gửi lại khi cần.'}
      </span>
      <Button type='button' variant='outline' className='h-11' onClick={() => setPick((left[0] ?? items[0]!).id)}>
        Xem lại danh sách
      </Button>
    </Card>
  )
  return (
    <div className='grid gap-3'>
      <p className='-mt-3 text-sm text-muted-foreground md:-mt-2' role='status'>
        {`Đã gửi ${sentCount}/${items.length} phòng`}
      </p>
      <div className='h-1.5 overflow-hidden rounded-full bg-border' aria-hidden='true'>
        <div className='h-full bg-primary' style={{ width: `${(sentCount / items.length) * 100}%` }} />
      </div>
      {banking.bankStatus === 'error' && (
        <p className='text-sm text-amber-800 dark:text-amber-300' role='alert'>
          {BANK_ERROR}
        </p>
      )}
      {phone ? (
        <>
          <div role='group' aria-label='Chọn phòng' className='flex flex-wrap gap-2'>
            {items.map((i) => (
              <Button
                key={i.id}
                type='button'
                variant='outline'
                className={cn(
                  'h-11 min-w-14 border-2 font-semibold',
                  i.sentAt && SENT,
                  i.id === cur?.id && 'border-primary dark:border-primary'
                )}
                aria-label={`Phòng ${i.roomName}, ${i.sentAt ? 'đã gửi' : 'chưa gửi'}`}
                aria-pressed={i.id === cur?.id}
                disabled={busy}
                onClick={() => setPick(i.id)}
              >
                {i.sentAt && <Check />}
                {i.roomName}
              </Button>
            ))}
          </div>
          {current}
        </>
      ) : (
        <div className='grid items-start gap-5 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]'>
          <ul className='grid gap-1.5'>
            {items.map((i) => (
              <li key={i.id}>
                <Button
                  type='button'
                  variant='outline'
                  className={cn(
                    'h-auto min-h-14 w-full justify-start gap-3 border-2 text-left whitespace-normal',
                    i.sentAt && SENT,
                    i.id === cur?.id && 'border-primary dark:border-primary'
                  )}
                  aria-pressed={i.id === cur?.id}
                  disabled={busy}
                  onClick={() => setPick(i.id)}
                >
                  <b className='text-base'>{i.roomName}</b>
                  <span className='min-w-0 flex-1 font-normal'>{i.tenantName}</span>
                  <span className={cn('text-[13px] font-normal', !i.sentAt && 'text-muted-foreground')}>
                    {i.sentAt ? 'Đã gửi' : i.id === cur?.id ? 'Đang gửi' : 'Chưa gửi'}
                  </span>
                </Button>
              </li>
            ))}
          </ul>
          {current}
        </div>
      )}
    </div>
  )
}

// The button that led to the end is gone: the title takes the focus.
function EndTitle({ children }: { children: string }) {
  const title = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (document.activeElement === document.body) title.current?.focus()
  }, [])
  return (
    <h2 ref={title} tabIndex={-1} className='scroll-mt-16 text-lg font-bold outline-none'>
      {children}
    </h2>
  )
}

// The invoice being sent: its picture and what can be done with it on this device.
function Current({
  inv,
  bank,
  branches,
  bankStatus,
  next,
  busy,
  onSent,
  onSkip
}: Banking & {
  inv: Invoice
  next?: string // the room "Đã gửi" goes on to
  busy: boolean
  onSent: (sent: boolean) => void
  onSkip: () => void
}) {
  const pending = bankStatus === 'pending'
  const { key, phone, mobile, canCopy, hold, picture, blob, broken, save } = useSlip(inv, bank, branches, {
    disabled: pending,
    ahead: true
  })
  // what happened to the picture that is on screen now; a redrawn slip starts over
  const [result, setResult] = useState<{ key: string; copied: boolean; blocked?: boolean }>()
  const done = result?.key === key ? result : undefined
  const heading = useRef<HTMLHeadingElement>(null)
  // The amount the tenant was last given: a slip shared before the invoice was reloaded may ask for another one.
  const due = amountDue(inv)
  const [accepted, setAccepted] = useState(due)
  const changed = !inv.sentAt && due !== accepted
  // a room reached from further down the page: bring its top out from under the header
  const block = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (block.current && block.current.getBoundingClientRect().top < 64) block.current.scrollIntoView?.()
  }, [])
  // the button that was pressed is often gone or disabled by now: never leave the focus on the page itself
  useEffect(() => {
    if (!busy && document.activeElement === document.body) heading.current?.focus({ preventScroll: true })
  }, [busy, key, result, broken, accepted])
  // after an undo React keeps the same button under another label
  const wasSent = useRef(!!inv.sentAt)
  useEffect(() => {
    if (wasSent.current && !inv.sentAt) heading.current?.focus({ preventScroll: true })
    wasSent.current = !!inv.sentAt
  }, [inv.sentAt])

  const copy = async (openZalo: boolean) => {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob! })])
    } catch {
      show('Không sao chép được ảnh. Hãy dùng Lưu ảnh.')
      return setResult({ key, copied: false })
    }
    let blocked = !!done?.blocked
    if (openZalo && mobile) {
      // not 'noopener' here: window.open would answer null even when the tab did open
      const tab = window.open(`https://zalo.me/${mobile}`, '_blank')
      if (tab) tab.opener = null
      else blocked = true
    }
    setResult({ key, copied: true, blocked })
    setAccepted(due)
  }

  const canShare = !!(navigator as Partial<Navigator>).canShare // missing over http and in some browsers
  const number = mobile?.replace(/^(\d{4})(\d{3})/, '$1 $2 ')
  const slip = picture ? (
    <img src={picture} alt={`Ảnh phiếu phòng ${inv.roomName}`} className='w-full rounded-lg border shadow-md' />
  ) : (
    !broken && <Skeleton className='aspect-3/4 w-full rounded-lg' />
  )
  // saving draws on demand, so it is offered even when the picture could not be drawn ahead
  const share = canShare && !broken
  const zalo = mobile && (
    <Button asChild variant='outline' className='h-12'>
      <a href={`https://zalo.me/${mobile}`} target='_blank' rel='noopener noreferrer'>
        <MessageCircle />
        {`Mở Zalo ${number}`}
      </a>
    </Button>
  )
  const noPhone = !mobile && (
    <p className='text-sm text-amber-800 dark:text-amber-300'>
      Chưa có số điện thoại nên không mở được Zalo của người này.
    </p>
  )
  const editedNote = changed && (
    <p className='text-sm text-amber-800 dark:text-amber-300' role='status'>
      Số tiền vừa thay đổi. Gửi lại phiếu mới.
    </p>
  )
  // its own button, away from "Đã gửi": a double tap must not mark the invoice
  const accept = changed && (
    <Button type='button' variant='outline' className='h-12' onClick={() => setAccepted(due)}>
      Đã xem phiếu mới
    </Button>
  )
  const unsend = (
    <Button type='button' variant='outline' className='h-12' disabled={busy} onClick={() => onSent(false)}>
      Đánh dấu chưa gửi
    </Button>
  )
  const sent = (
    <Button type='button' className='h-12' disabled={busy || changed} onClick={() => onSent(true)}>
      {next ? `Đã gửi, sang ${next}` : 'Đã gửi, xong'}
    </Button>
  )
  const skip = (
    <Button type='button' variant='outline' className='h-12' disabled={busy} onClick={onSkip}>
      Để sau
    </Button>
  )
  const title = (
    <h2 ref={heading} tabIndex={-1} className={phone ? 'sr-only' : 'text-xl font-bold outline-none'}>
      {`Phòng ${inv.roomName}`}
    </h2>
  )

  if (phone) {
    return (
      <div ref={block} className='grid scroll-mt-16 gap-3'>
        {title}
        {hold && (picture || !broken) ? (
          <p className='text-sm'>
            <b>Nhấn giữ ảnh</b>, chọn Chia sẻ rồi chọn Zalo.
          </p>
        ) : (
          <Button type='button' variant='outline' className='h-12' disabled={!blob && !broken} onClick={save}>
            {share ? <Share2 /> : <ImageDown />}
            {share ? 'Chia sẻ' : 'Lưu ảnh'}
          </Button>
        )}
        {zalo}
        {noPhone}
        <div className='mx-auto w-full max-w-sm'>{slip}</div>
        <div className='sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom))] z-10 -mx-3 grid gap-2 border-t bg-background p-3'>
          {editedNote}
          {accept}
          <div className='flex gap-2 *:last:flex-1'>
            {skip}
            {inv.sentAt ? unsend : sent}
          </div>
        </div>
      </div>
    )
  }
  const manual = !canCopy || broken || done?.copied === false // nothing to copy: save the file instead
  return (
    <Card className='flex-row flex-wrap items-start gap-5 p-4'>
      <div className='w-full max-w-[19rem]'>{slip}</div>
      <div className='grid min-w-60 flex-1 content-start gap-3'>
        <div>
          {title}
          <p className='text-sm text-muted-foreground'>{`${inv.tenantName}, ${number ?? 'chưa có số điện thoại'}`}</p>
        </div>
        {noPhone}
        {editedNote}
        {manual ? (
          <>
            <Button type='button' variant='outline' className='h-12' disabled={pending} onClick={save}>
              <ImageDown />
              Lưu ảnh
            </Button>
            {zalo}
          </>
        ) : done ? (
          <p className={cn('rounded-lg px-3 py-2 text-sm', SENT)} role='status'>
            Đã sao chép ảnh. Trong Zalo, nhấn <b>Ctrl + V</b> rồi gửi.
          </p>
        ) : (
          <Button type='button' className='h-12' disabled={!blob} onClick={() => copy(true)}>
            <Copy />
            {mobile ? 'Sao chép ảnh, mở Zalo' : 'Sao chép ảnh'}
          </Button>
        )}
        {done?.blocked && (
          <p className='text-sm text-amber-800 dark:text-amber-300' role='alert'>
            Trình duyệt chặn mở Zalo. Bấm Mở Zalo.
          </p>
        )}
        {done?.copied && !manual && zalo}
        {inv.sentAt ? unsend : (manual || done) && sent}
        {done?.copied && (
          <Button type='button' variant='outline' className='h-12' disabled={!blob} onClick={() => copy(false)}>
            Sao chép lại
          </Button>
        )}
        {skip}
        {/* last: when it goes, no other button moves under the pointer */}
        {manual && accept}
      </div>
    </Card>
  )
}
