import { useEffect } from 'react'
import { Pencil } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { formatDate, today } from '@/lib/calc'
import { cn } from '@/lib/utils'
import type { RoomRow } from '@/features/rooms/types'
import { contractLeft, contractNotice } from './care'
import { ContractForm } from './ContractForm'
import { contractDraft, setDraft, useOpenDraft } from './drafts'
import { focusIfLost, focusSoon, Section } from './Section'
import { useCareTarget } from './target'

const span = (from?: string | null, to?: string | null) =>
  from && to
    ? `${formatDate(from)} đến ${formatDate(to)}`
    : from
      ? `Từ ${formatDate(from)}, chưa có ngày hết hạn`
      : `Đến ${formatDate(to)}`

// The contract as a line to read; the form only when asked for, or when Tổng quan sent the owner here to extend it.
export function Contract({ room, reload }: { room: RoomRow; reload: () => Promise<void> }) {
  const { contractFrom: from, contractTo: to } = room
  const fresh = contractDraft(room)
  const key = `contract-${room.id}`
  const editing = useOpenDraft('contract', room.id, fresh.base, `Hợp đồng phòng ${room.name}`, () => focusIfLost(key))
  // the form takes the focus itself (useLanding) once it is drawn
  useEffect(() => {
    const t = useCareTarget.getState().target
    if (t?.section === 'contract' && t.roomIds[0] === room.id) setDraft('contract', room.id, fresh)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on arrival only
  }, [])
  const close = () => {
    setDraft('contract', room.id, undefined)
    focusSoon(key)
  }
  return (
    <Section
      title='Hợp đồng'
      room={room.name}
      action={
        !editing && (
          <Button
            type='button'
            variant='ghost'
            className='-mr-3 h-11 text-primary'
            data-k={key}
            onClick={() => {
              setDraft('contract', room.id, fresh)
              focusSoon(`contract-to-${room.id}`)
            }}
          >
            <Pencil />
            {from || to ? 'Đổi ngày' : 'Ghi ngày'}
            <span className='sr-only'>{` hợp đồng phòng ${room.name}`}</span>
          </Button>
        )
      }
    >
      {editing ? (
        <ContractForm room={room} reload={reload} close={close} />
      ) : from || to ? (
        <div>
          <p className='font-semibold tabular-nums'>{span(from, to)}</p>
          {to && (
            <p
              className={cn(
                'text-sm',
                contractNotice(to, today()) ? 'font-medium text-amber-800 dark:text-amber-300' : 'text-muted-foreground'
              )}
            >
              {contractLeft(to, today())}
            </p>
          )}
        </div>
      ) : (
        <p className='text-sm text-muted-foreground'>Chưa ghi hợp đồng.</p>
      )}
    </Section>
  )
}
