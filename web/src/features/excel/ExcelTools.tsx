import { useState, type MouseEvent } from 'react'
import { api } from '@/lib/api'
import { ChevronDown, Download, FileSpreadsheet, Upload } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { ErrorBox, useAction } from '@/components/forms'
import { useChooser } from './chooser'

export interface Picked {
  name: string
  blob: Blob
}
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

// Read once, right after choosing: a file edited later can no longer be read, and what is previewed again must be the same.
export async function readFile(file: File): Promise<Picked> {
  try {
    return { name: file.name, blob: new Blob([await file.arrayBuffer()], { type: XLSX }) } // file.type may be empty
  } catch {
    throw new Error(`Không đọc được file ${file.name}. Hãy chọn lại file.`)
  }
}

// The "Excel" menu of the invoice toolbar, shown while some room still needs billing.
// branchId: the template and the import belong to one branch (its rooms, its prices). The file name carries the branch
// only with several branches (several=true), so a one-branch owner keeps hoa-don-yyyy-MM.xlsx.
export function ToolsMenu({
  month,
  branchId,
  several,
  onFile
}: {
  month: string
  branchId: number
  several: boolean
  onFile: (file: File) => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const dl = useAction()
  const imp = useAction()
  const fileName = `hoa-don-${month}${several ? `-cn${branchId}` : ''}.xlsx`
  const error = dl.error || imp.error
  const [chooseError, setChooseError] = useState('')
  const pick = useChooser(setChooseError, (f) => {
    void imp.run(() => onFile(f))
  })
  // Fetched, not a plain download: a refusal (someone just finished the month) must show as text, not as a saved error file.
  const save = (ev: MouseEvent) => {
    ev.preventDefault() // which also keeps the menu from closing itself
    setOpen(false)
    if (dl.busy) return
    setChooseError('')
    void dl.run(async () => {
      const url = URL.createObjectURL(
        await api<Blob>('GET', `/invoices/template?month=${month}&branchId=${branchId}`, undefined, { raw: true })
      )
      const a = document.createElement('a')
      a.href = url
      a.download = fileName
      document.body.append(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 10_000)
    })
  }
  return (
    <>
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger asChild>
          <Button variant='outline' type='button' className='h-11' data-k='excel-import'>
            <FileSpreadsheet aria-hidden='true' />
            Excel
            <ChevronDown aria-hidden='true' />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align='end'>
          <DropdownMenuItem asChild className='min-h-11'>
            <a
              title='Điền số điện, nước cho nhiều phòng rồi nhập một lần.'
              href={`/api/invoices/template?month=${month}&branchId=${branchId}`}
              download={fileName}
              onClick={save}
            >
              <Download />
              Tải file mẫu
              <span className='sr-only'> Excel để điền số điện, nước cho nhiều phòng</span>
            </a>
          </DropdownMenuItem>
          <DropdownMenuItem className='min-h-11' disabled={imp.busy} onSelect={() => pick.open()}>
            <Upload />
            Nhập từ Excel
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {pick.input}
      {(error || chooseError) && (
        // on its own line, without widening the toolbar group
        <div className='order-last w-0 min-w-[max(100%,18rem)]'>
          <ErrorBox message={error || chooseError} />
        </div>
      )}
    </>
  )
}
