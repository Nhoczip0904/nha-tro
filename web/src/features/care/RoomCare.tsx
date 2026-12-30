import type { ReactNode } from 'react'
import type { RoomRow } from '@/features/rooms/types'
import { Contract } from './Contract'
import { Repairs } from './Repairs'

// A room's details on the Phòng page: who lives there, the contract (only while someone does) and the fees on the
// left, its repairs on the right.
export function RoomCare({
  r,
  reload,
  people,
  fees
}: {
  r: RoomRow
  reload: () => Promise<void>
  people?: ReactNode
  fees?: ReactNode
}) {
  return (
    <div className='care grid md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]'>
      <div className='grid content-start gap-4 border-b px-4 pt-1 pb-4 md:border-r md:border-b-0 md:px-5 *:not-first:border-t *:not-first:pt-2'>
        {people}
        {r.tenants.length > 0 && <Contract room={r} reload={reload} />}
        {fees}
      </div>
      <div className='min-w-0 px-4 pt-1 pb-4 md:px-5'>
        <Repairs roomId={r.id} roomName={r.name} branchId={r.branchId} />
      </div>
    </div>
  )
}
