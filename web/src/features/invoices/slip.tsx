import { useSyncExternalStore } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { ChevronDown, Printer } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { amountDue, formatInt, formatMoney } from '@/lib/calc'
import { QrCode } from '@/components/QrCode'
import type { Branch } from '@/lib/branch-store'
import { BANK_ERROR, type Banks, type BankStatus } from './qr'
import { slipContent, type SlipLine } from './slip-content'
import type { Invoice } from './types'

// Paper choice is a device habit, so it stays in this browser (or just this visit when storage is blocked).
let paperSize = 'A4'
try {
  if (localStorage.getItem('paper') === 'A5') paperSize = 'A5'
} catch {
  /* storage blocked */
}
const paperListeners = new Set<() => void>()
const watchPaper = (f: () => void) => {
  paperListeners.add(f)
  return () => {
    paperListeners.delete(f)
  }
}
const setPaper = (p: string) => {
  paperSize = p
  paperListeners.forEach((f) => f())
  try {
    localStorage.setItem('paper', p)
  } catch {
    /* storage blocked */
  }
}

const Row = ({ line: l }: { line: SlipLine }) => {
  const label = l.detail ? (
    <>
      {`${l.label} `}
      <span>{l.detail}</span>
    </>
  ) : (
    l.label
  )
  return (
    <tr>
      <th scope='row'>{l.strong ? <strong>{label}</strong> : label}</th>
      <td>{formatInt(l.amount)}</td>
    </tr>
  )
}

// branch: only with several branches, so a one-branch slip looks as before. The words and amounts are slipContent's.
function Slip({ inv, bank, branch }: { inv: Invoice; bank: Banks; branch?: Branch }) {
  const s = slipContent(inv, bank, branch)
  return (
    <article className='slip'>
      {s.branch && (
        <p className='slip-branch'>
          <strong>{s.branch.name}</strong>
          {s.branch.address && <span>{s.branch.address}</span>}
        </p>
      )}
      <p className='slip-head'>
        <strong>{s.room}</strong>
        <span>{s.title}</span>
      </p>
      <p className='slip-who'>
        <span>{s.who}</span>
        <span>{s.state}</span>
      </p>
      <table>
        <tbody>
          {s.lines.map((l, i) => (
            <Row key={i} line={l} />
          ))}
        </tbody>
      </table>
      <p className='slip-total'>
        <span>{s.totalLabel}</span>
        <span>{formatMoney(s.total)}</span>
      </p>
      {s.qr && (
        <div className='slip-qr'>
          <QrCode value={s.qr.payload} />
          <p>{s.qr.line}</p>
        </div>
      )}
    </article>
  )
}

// #slip lives in index.html, outside the app: it gets its own React root, filled right before the print dialog.
let slipRoot: { box: HTMLElement; root: Root } | null = null
const fill = (box: HTMLElement, node: React.ReactNode) => {
  if (slipRoot?.box !== box) slipRoot = { box, root: createRoot(box) }
  const { root } = slipRoot
  flushSync(() => root.render(node))
}

// Small slips flow down narrow columns (3 on A4, 2 on A5) so a sheet holds as many as possible; dashed lines show where to cut.
// bank: where the QR sends money (one account, or one per branch of the invoice); without it (not set up yet, or not
// loaded) the slips have no QR. branches: given with several branches, each slip starts with its branch name and address.
export function printSlips(invoices: Invoice[], bank?: Banks, branches?: Branch[]) {
  const box = document.getElementById('slip')!
  box.className = paperSize
  fill(
    box,
    <>
      <style>{`@page { size: ${paperSize} portrait; margin: 5mm; }`}</style>
      {invoices.map((inv) => (
        <Slip key={inv.id} inv={inv} bank={bank} branch={branches?.find((b) => b.id === inv.branchId)} />
      ))}
    </>
  )
  // Print rules apply only while body.printing is set, so Ctrl+P elsewhere prints the page normally.
  document.body.classList.add('printing')
  addEventListener(
    'afterprint',
    () => {
      document.body.classList.remove('printing')
      fill(box, null)
    },
    { once: true }
  )
  window.print()
}

// The paper size, shown on a button joined to "In cả …"; it applies to every print.
function PaperButton() {
  const paper = useSyncExternalStore(watchPaper, () => paperSize)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          type='button'
          variant='outline'
          className='relative -ml-px h-11 gap-1 rounded-l-none px-3 focus-visible:z-10'
          aria-label={`Khổ giấy: ${paper}`}
        >
          {paper}
          <ChevronDown aria-hidden='true' />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align='end'>
        <DropdownMenuRadioGroup value={paper} onValueChange={setPaper}>
          {['A4', 'A5'].map((p) => (
            <DropdownMenuRadioItem key={p} value={p} className='min-h-11'>{`Giấy ${p}`}</DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

// Part of a wrapping toolbar row: its pieces are that row's items.
export function PrintTools({
  invoices,
  bank,
  branches,
  bankStatus = 'success'
}: {
  invoices: Invoice[]
  bank?: Banks
  branches?: Branch[]
  bankStatus?: BankStatus
}) {
  // Also a paid bill whose slip still asks for an earlier month.
  const unpaid = invoices.filter((i) => !i.paidAt || amountDue(i) > 0)
  return (
    <>
      <div className='flex'>
        <Button
          type='button'
          variant='outline'
          className='relative h-11 rounded-r-none focus-visible:z-10'
          disabled={bankStatus === 'pending'}
          onClick={() => printSlips(invoices, bank, branches)}
        >
          <Printer />
          {`In cả ${invoices.length} phiếu`}
        </Button>
        <PaperButton />
      </div>
      {unpaid.length > 0 && unpaid.length < invoices.length && (
        <Button
          type='button'
          variant='outline'
          className='h-11'
          disabled={bankStatus === 'pending'}
          onClick={() => printSlips(unpaid, bank, branches)}
        >
          {`In ${unpaid.length} phiếu chưa thu`}
        </Button>
      )}
      {bankStatus === 'error' && (
        <p role='status' className='order-last w-0 min-w-full text-sm text-amber-800 dark:text-amber-300'>
          {BANK_ERROR}
        </p>
      )}
    </>
  )
}
