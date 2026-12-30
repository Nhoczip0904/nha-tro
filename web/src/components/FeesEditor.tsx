import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import type { FeeRow } from '@/lib/calc'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

interface Row extends FeeRow {
  id: number
}

// Optional extra charges: a button that adds name + amount rows. `initial` is the start only; onChange gets the text as typed.
export function FeesEditor({
  initial,
  label,
  onChange,
  max = 20 // same limit as the server
}: {
  initial: FeeRow[]
  label: string
  onChange: (rows: FeeRow[]) => void
  max?: number
}) {
  const [rows, setRows] = useState<Row[]>(() => initial.map((f, i) => ({ id: i + 1, ...f })))
  const lastId = useRef(initial.length) // ids are never reused: "khoản phí 3" stays 3 after 2 is removed
  const focusName = useRef<number | null>(null)
  const focusAdd = useRef(false)
  const addBtn = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!focusAdd.current) return
    focusAdd.current = false
    addBtn.current?.focus() // after the render that re-enabled it
  })

  const update = (next: Row[]) => {
    setRows(next)
    onChange(next.map(({ name, amount, incidentId }) => ({ name, amount, ...(incidentId != null && { incidentId }) })))
  }
  const edit = (id: number, patch: Partial<FeeRow>) => update(rows.map((r) => (r.id === id ? { ...r, ...patch } : r)))

  return (
    <div className='fees-wrap grid gap-2'>
      <div className='fees grid gap-2'>
        {rows.map((r) => {
          const key = `fee-${label}-${r.id}`
          return (
            <div className='fee grid grid-cols-[minmax(0,1fr)_9.5rem_2.5rem] items-center gap-2' key={r.id}>
              <Input
                ref={(el) => {
                  if (el && focusName.current === r.id) {
                    focusName.current = null
                    el.focus()
                  }
                }}
                data-k={`${key}-name`}
                aria-label={`Tên khoản phí ${r.id}, ${label}`}
                placeholder='Các khoản phí thêm'
                maxLength={100}
                autoComplete='off'
                value={r.name}
                onChange={(e) => edit(r.id, { name: e.target.value })}
              />
              <Input
                data-k={`${key}-amount`}
                aria-label={`Số tiền khoản phí ${r.id}, ${label}`}
                placeholder='Số tiền'
                inputMode='numeric'
                autoComplete='off'
                value={r.amount}
                onChange={(e) => edit(r.id, { amount: e.target.value })}
              />
              <Button
                variant='ghost'
                size='icon'
                type='button'
                className='size-10'
                aria-label={`Bỏ khoản phí ${r.id}, ${label}`}
                onClick={() => {
                  focusAdd.current = true
                  update(rows.filter((x) => x.id !== r.id))
                }}
              >
                <X />
              </Button>
            </div>
          )
        })}
      </div>
      <Button
        ref={addBtn}
        variant='outline'
        className='w-fit'
        type='button'
        disabled={rows.length >= max}
        onClick={() => {
          const id = ++lastId.current
          focusName.current = id
          update([...rows, { id, name: '', amount: '' }])
        }}
      >
        + Thêm khoản phí<span className='sr'> {label}</span>
      </Button>
    </div>
  )
}
