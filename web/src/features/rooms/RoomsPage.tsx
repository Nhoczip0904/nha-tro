import { useRef, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { ChevronDown, DoorOpen, Trash2 } from 'lucide-react'
import { api } from '@/lib/api'
import { BRANCHES_KEY, useConcreteBranch } from '@/lib/branch-store'
import { floorName, formatMoney, groupFloors } from '@/lib/calc'
import { Icon } from '@/lib/icons'
import { Page } from '@/app/Page'
import { confirmDialog } from '@/components/Dialogs'
import { ErrorBox, useAction } from '@/components/forms'
import { Load } from '@/components/Load'
import { Money } from '@/components/Money'
import { useDrop } from '@/components/drop'
import { StatusBadge } from '@/components/StatusBadge'
import { Button } from '@/components/ui/button'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { cn } from '@/lib/utils'
import { useMedia } from '@/components/media'
import { INCIDENTS_KEY } from '@/features/care/incidents'
import { RoomCare } from '@/features/care/RoomCare'
import { Section } from '@/features/care/Section'
import { useCareTarget } from '@/features/care/target'
import { openRoomMoveOut } from '@/features/tenants/RoomMoveOut'
import { openTenantForm } from '@/features/tenants/TenantForm'
import { openRoomForm } from './RoomForm'
import { filterRooms, isFiltering, NO_FILTER, RoomFilterBar } from './RoomFilter'
import type { FeeItem, RoomRow, RoomsData } from './types'

const keyOf = (branchId: number) => ['rooms-page', branchId]
const fetchAll = async (branchId: number): Promise<RoomsData> => {
  const [rooms, items] = await Promise.all([
    api<RoomRow[]>('GET', `/rooms?branchId=${branchId}`),
    api<FeeItem[]>('GET', `/fees?branchId=${branchId}`)
  ])
  return { rooms, items }
}

function Details({
  r,
  reload,
  onAddTenant,
  busy,
  run
}: {
  r: RoomRow
  reload: () => Promise<void>
  onAddTenant: (roomId: number) => void
  busy: boolean
  run: ReturnType<typeof useAction>['run']
}) {
  const more = <span className='sr'>{` phòng ${r.name}`}</span>
  const people = (
    <Section
      title='Người thuê'
      room={r.name}
      action={
        <Button variant='ghost' className='-mr-3 h-11 text-primary' type='button' onClick={() => onAddTenant(r.id)}>
          <Icon name='plus' size={16} />
          Thêm người thuê
          {more}
        </Button>
      }
    >
      {r.tenants.length ? (
        <ul className='persons grid gap-1'>
          {r.tenants.map((p) => (
            <li key={p.id} className='flex flex-wrap items-baseline justify-between gap-x-3'>
              <span className='who-line flex items-baseline gap-2'>
                <strong className='font-semibold'>{p.name}</strong>
                {p.isMain && <span className='state text-sm text-muted-foreground'>đứng tên</span>}
              </span>
              <span className={p.phone ? 'phone tabular-nums' : 'phone none text-sm text-muted-foreground'}>
                {p.phone || 'Chưa có SĐT'}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className='hint text-sm text-muted-foreground'>Chưa có ai.</p>
      )}
    </Section>
  )
  const fees = (
    <Section title='Phí hằng tháng' room={r.name}>
      {r.fees.length ? (
        <dl className='grid gap-1'>
          {r.fees.map((f) => (
            <div key={f.feeId} className='flex items-baseline justify-between gap-3'>
              <dt className='min-w-0 [overflow-wrap:anywhere]'>{f.name}</dt>
              <dd className='shrink-0 font-semibold'>
                <Money value={f.amount} />
              </dd>
            </div>
          ))}
          {r.fees.length > 1 && (
            <div className='flex items-baseline justify-between gap-3 border-t pt-1 font-bold'>
              <dt>Cộng</dt>
              <dd>
                <Money value={r.fees.reduce((a, f) => a + f.amount, 0)} />
              </dd>
            </div>
          )}
        </dl>
      ) : (
        <p className='hint text-sm text-muted-foreground'>Không có.</p>
      )}
    </Section>
  )
  return (
    <div className='bg-card max-md:overflow-hidden max-md:rounded-xl max-md:border'>
      <RoomCare r={r} reload={reload} people={people} fees={fees} />
      <div className='actions flex justify-end border-t px-4 py-1'>
        <Button
          variant='ghost'
          className='h-11 text-destructive hover:text-destructive'
          type='button'
          disabled={busy}
          onClick={async () => {
            const ok = await confirmDialog({
              title: `Xóa phòng ${r.name}?`,
              body: `Phòng bị xóa hẳn và không khôi phục được. Phòng đã có hóa đơn thì không xóa được. Lịch sử nhận và trả phòng cũng mất.${r.tenants.length ? ' Người trong phòng vẫn còn ở trang Người thuê, nhóm “Không ở phòng nào”.' : ''}`,
              okText: 'Xóa phòng'
            })
            if (!ok) return
            run(async () => {
              await api('DELETE', `/rooms/${r.id}`)
              await reload()
            })
          }}
        >
          <Trash2 aria-hidden='true' />
          Xóa phòng
          <span className='sr'>{` ${r.name}`}</span>
        </Button>
      </div>
    </div>
  )
}

// Colour marks one thing: the room that is open. Its details stay plain.
const OPEN =
  'has-aria-expanded:bg-brand-100/70 has-aria-expanded:hover:bg-brand-100/70 dark:has-aria-expanded:bg-accent dark:has-aria-expanded:hover:bg-accent'

function Row({
  r,
  items,
  opened,
  phone,
  reload,
  onAddTenant
}: {
  r: RoomRow
  items: FeeItem[] // the fee types of this room's branch
  opened: Set<string | number>
  phone: boolean
  reload: () => Promise<void>
  onAddTenant: (roomId: number) => void
}) {
  const { busy, error, run } = useAction()
  const drop = useDrop(r.id, opened)
  const people = r.tenants.length
  const more = <span className='sr'>{` phòng ${r.name}`}</span>
  const who = people ? r.tenants[0].name + (people > 1 ? ` và ${people - 1} người nữa` : '') : 'Chưa có người thuê'
  // Left without settling: the money is still with the owner, so the empty room says so.
  const held = !people && r.deposit && (
    <span className='block text-sm whitespace-normal text-muted-foreground'>
      {`Còn giữ cọc ${formatMoney(r.deposit.amount)} của ${r.deposit.tenantName}`}
    </span>
  )
  const badge = !r.isActive ? (
    <StatusBadge
      kind='vacant'
      className='border-solid border-zinc-400 bg-zinc-200 text-zinc-700 line-through dark:bg-zinc-800'
    >
      Ngừng cho thuê
    </StatusBadge>
  ) : people ? (
    <StatusBadge kind='paid'>Đang thuê</StatusBadge>
  ) : (
    <StatusBadge kind='vacant' />
  )
  const fees = r.fees.length ? `${r.fees.length} khoản phí` : 'Không có phí'
  const rent = (
    <strong className='r-sum tabular-nums'>
      {formatMoney(r.monthlyRent)}
      <span className='sr'> mỗi tháng</span>
    </strong>
  )
  const acts = (
    <div className='acts flex flex-wrap items-center gap-2'>
      <Button asChild variant='outline'>
        <a href={`#/phong/${r.id}`}>
          <Icon name='history' size={16} />
          Lịch sử
          {more}
        </a>
      </Button>
      <Button
        variant='outline'
        type='button'
        data-k={`room-edit-${r.id}`}
        onClick={() => openRoomForm(r, items, reload)}
      >
        <Icon name='edit' size={16} />
        Sửa
        {more}
      </Button>
      {people > 0 && (
        <Button
          variant='outline'
          type='button'
          onClick={() => openRoomMoveOut(r, reload, [`[data-k="room-edit-${r.id}"]`, `[href="#/phong/${r.id}"]`])}
        >
          <DoorOpen aria-hidden='true' />
          Trả cả phòng
          {more}
        </Button>
      )}
      <Button
        variant='ghost'
        size={phone ? 'icon' : 'icon-sm'}
        className='more group/more'
        {...drop.button}
        data-open={drop.button['aria-expanded']}
      >
        <ChevronDown aria-hidden='true' className='transition-transform group-data-[open=true]/more:rotate-180' />
        <span className='sr'>{`Người thuê và phí phòng ${r.name}`}</span>
      </Button>
    </div>
  )
  const body = (
    <>
      <ErrorBox message={error} />
      <Details r={r} reload={reload} onAddTenant={onAddTenant} busy={busy} run={run} />
    </>
  )
  if (!phone) {
    return (
      <>
        <TableRow className={cn(OPEN, !people && r.isActive && 'bg-zinc-50/60 dark:bg-zinc-900/40')}>
          <TableCell className='r-no w-24 font-semibold'>
            <span className='block truncate' title={r.name}>
              {r.name}
            </span>
          </TableCell>
          <TableCell className='r-who whitespace-normal'>
            {who}
            {held}
          </TableCell>
          <TableCell>{badge}</TableCell>
          <TableCell className='r-use text-muted-foreground'>{fees}</TableCell>
          <TableCell className='text-right'>{rent}</TableCell>
          <TableCell>{acts}</TableCell>
        </TableRow>
        <TableRow id={drop.panel.id} hidden={drop.panel.hidden} className='more-body hover:bg-transparent'>
          <TableCell colSpan={6} className='p-0 whitespace-normal'>
            {body}
          </TableCell>
        </TableRow>
      </>
    )
  }
  return (
    <li className={cn('rrow grid gap-2 p-3', OPEN, !people && r.isActive && 'bg-zinc-50/60 dark:bg-zinc-900/40')}>
      <div className='flex items-center justify-between gap-2'>
        <strong className='r-no min-w-0 text-lg [overflow-wrap:anywhere]'>{r.name}</strong>
        {badge}
      </div>
      <p className='r-who'>
        {who}
        {held}
      </p>
      <div className='flex items-baseline justify-between gap-2 text-sm'>
        <span className='r-use text-muted-foreground'>{fees}</span>
        {rent}
      </div>
      {acts}
      <div {...drop.panel}>{body}</div>
    </li>
  )
}

function RoomList({
  rooms,
  items,
  phone,
  reload
}: {
  rooms: RoomRow[]
  items: FeeItem[]
  phone: boolean
  reload: () => Promise<void>
}) {
  // open rows survive a reload; Tổng quan can ask for some to start open
  const opened = useRef(new Set<string | number>(useCareTarget.getState().target?.roomIds))
  const [filter, setFilter] = useState(NO_FILTER)
  const shown = filterRooms(rooms, filter)
  const filtering = isFiltering(filter)
  return (
    <>
      <div className='stack grid gap-5'>
        {rooms.length === 0 ? (
          <div className='empty rounded-xl border border-dashed bg-card p-8 text-center'>
            <p>Chưa có phòng nào.</p>
            <p className='hint text-sm text-muted-foreground'>
              Thêm phòng đầu tiên, ghi số điện nước hiện tại trên đồng hồ làm số ban đầu.
            </p>
          </div>
        ) : (
          <>
            <div className='grid gap-2'>
              <RoomFilterBar rooms={rooms} value={filter} onChange={setFilter} />
              <p className='text-sm text-muted-foreground empty:hidden' role='status'>
                {filtering ? `Hiện ${shown.length} / ${rooms.length} phòng` : ''}
              </p>
            </div>
            {shown.length === 0 ? (
              <div className='empty grid justify-items-center gap-3 rounded-xl border border-dashed bg-card p-8 text-center'>
                <p>Không có phòng khớp.</p>
                <Button variant='outline' type='button' className='h-10' onClick={() => setFilter(NO_FILTER)}>
                  Xóa bộ lọc
                </Button>
              </div>
            ) : (
              <div className='grid gap-5'>
                {groupFloors(shown)
                  .reverse()
                  .map((f) => {
                    const rows = f.rooms.map((r) => (
                      <Row
                        key={r.id}
                        r={r}
                        items={items}
                        opened={opened.current}
                        phone={phone}
                        reload={reload}
                        onAddTenant={(roomId) => openTenantForm(null, rooms, roomId, reload)}
                      />
                    ))
                    return (
                      <section key={f.floor} className='grid gap-2'>
                        <div className='flex items-baseline gap-2'>
                          <h2 className='text-base font-semibold'>{floorName(f.floor)}</h2>
                          <span className='text-sm text-muted-foreground'>{`${f.rooms.length} phòng`}</span>
                        </div>
                        {phone ? (
                          <ul className='rows rm divide-y overflow-hidden rounded-xl border bg-card'>{rows}</ul>
                        ) : (
                          <div className='overflow-hidden rounded-xl border bg-card'>
                            <Table className='table-fixed'>
                              <TableHeader>
                                <TableRow>
                                  <TableHead className='w-24'>Phòng</TableHead>
                                  <TableHead>Người thuê</TableHead>
                                  <TableHead className='w-36'>Trạng thái</TableHead>
                                  <TableHead className='w-28'>Phí</TableHead>
                                  <TableHead className='w-36 text-right'>Tiền thuê</TableHead>
                                  <TableHead className='w-[26rem]'>
                                    <span className='sr'>Thao tác</span>
                                  </TableHead>
                                </TableRow>
                              </TableHeader>
                              <TableBody>{rows}</TableBody>
                            </Table>
                          </div>
                        )}
                      </section>
                    )
                  })}
              </div>
            )}
          </>
        )}
      </div>
    </>
  )
}

// Below this the table's fixed columns leave no room for the tenant's name: cards instead.
const NARROW = '(max-width: 1099px)'

export function RoomsPage() {
  const qc = useQueryClient()
  const branchId = useConcreteBranch()
  const KEY = keyOf(branchId)
  const query = useQuery({ queryKey: KEY, queryFn: () => fetchAll(branchId), enabled: branchId > 0 })
  const phone = useMedia(NARROW)
  const [saveErr, setSaveErr] = useState('')
  // Reads the list again by hand so a failure can say the save itself worked.
  const reload = async () => {
    try {
      qc.setQueryData(KEY, await fetchAll(branchId))
      void qc.invalidateQueries({ queryKey: BRANCHES_KEY }) // the room counts of the branches
      void qc.invalidateQueries({ queryKey: INCIDENTS_KEY }) // a closing bill may have billed a repair
      setSaveErr('')
    } catch (e) {
      setSaveErr(`Đã lưu nhưng chưa tải lại được danh sách. ${(e as Error).message}`)
    }
  }
  const data = query.data
  const add = data && (
    <Button type='button' onClick={() => openRoomForm(null, data.items, reload, branchId)}>
      <Icon name='plus' />
      Thêm phòng
    </Button>
  )
  return (
    <Page title='Phòng' right={<div className='flex flex-wrap items-center gap-2'>{saveErr ? undefined : add}</div>}>
      {saveErr ? (
        <>
          <ErrorBox message={saveErr} />
          <Button variant='outline' type='button' onClick={reload}>
            Thử lại
          </Button>
        </>
      ) : (
        <Load query={query}>
          {({ rooms, items }) => (
            <RoomList key={branchId} rooms={rooms} items={items} phone={phone} reload={reload} /> // a new branch starts unfiltered
          )}
        </Load>
      )}
    </Page>
  )
}
