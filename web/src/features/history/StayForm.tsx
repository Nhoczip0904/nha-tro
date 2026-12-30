import { useState } from 'react'
import { api } from '@/lib/api'
import { DateField, ErrorBox, useAction } from '@/components/forms'
import { Button } from '@/components/ui/button'
import { openPanel } from '@/components/Dialogs'

export interface Stay {
  id: number
  tenantName: string
  movedIn: string | null
  movedOut: string | null
  isOpen: boolean
}

function StayForm({ stay, close, onSaved }: { stay: Stay; close: () => void; onSaved: () => Promise<void> }) {
  const [movedIn, setMovedIn] = useState(stay.movedIn ?? '')
  const [movedOut, setMovedOut] = useState(stay.movedOut ?? '')
  const { busy, error, run } = useAction()
  return (
    <form
      className='grid gap-4'
      onSubmit={(ev) => {
        ev.preventDefault()
        run(async () => {
          // isOpen: the state this form was opened on; the server refuses if the person has moved out since
          await api('PUT', `/stays/${stay.id}`, {
            movedIn: movedIn || null,
            movedOut: stay.isOpen ? null : movedOut || null,
            isOpen: stay.isOpen
          })
          close()
          await onSaved()
        })
      }}
    >
      <DateField label='Ngày nhận phòng' value={movedIn} onChange={setMovedIn} />
      {!stay.isOpen && <DateField label='Ngày trả phòng' value={movedOut} onChange={setMovedOut} />}
      <ErrorBox message={error} />
      <div className='actions flex gap-2'>
        <Button type='submit' disabled={busy}>
          Lưu ngày
        </Button>
        <Button variant='outline' type='button' onClick={close}>
          Hủy
        </Button>
      </div>
    </form>
  )
}

export function openStayForm(stay: Stay, onSaved: () => Promise<void>) {
  const modal = openPanel(
    `Sửa ngày ở của ${stay.tenantName}`,
    <StayForm key={stay.id} stay={stay} close={() => modal.close()} onSaved={onSaved} />
  )
}
