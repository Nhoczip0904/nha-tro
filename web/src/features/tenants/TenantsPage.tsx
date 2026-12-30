import { useQuery } from '@tanstack/react-query'
import { DoorOpen, Phone, Plus, Search } from 'lucide-react'
import { useRef, useState } from 'react'
import { useShortcut } from '@/app/shortcuts'
import { Page } from '@/app/Page'
import { Block } from '@/components/Bill'
import { confirmDialog } from '@/components/Dialogs'
import { Fold } from '@/components/Fold'
import { ErrorBox, useAction } from '@/components/forms'
import { Load } from '@/components/Load'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/api'
import { formatDate, matchesNumber, matchesSearch } from '@/lib/calc'
import { queryClient } from '@/lib/query-client'
import { fresh, openMoveOut } from './MoveOutForm'
import { openRoomMoveOut } from './RoomMoveOut'
import { openTenantForm } from './TenantForm'
import type { RoomWithTenants, Tenant, TenantStay } from './types'
import { useBranches, useConcreteBranch } from '@/lib/branch-store'

interface Screen {
  tenants: Tenant[]
  rooms: RoomWithTenants[]
}

const Sr = ({ name }: { name: string }) => <span className='sr-only'>{` ${name}`}</span>

const day = (iso: string | null) => (iso ? formatDate(iso) : 'Không rõ ngày')

function StayHistory({ id }: { id: number }) {
  const branches = useBranches().data?.length ?? 0
  const query = useQuery({
    queryKey: ['tenant-stays', id],
    queryFn: () => api<TenantStay[]>('GET', `/tenants/${id}/stays`)
  })
  return (
    <Block title='Lịch sử thuê'>
      <Load query={query}>
        {(stays) =>
          stays.length === 0 ? (
            <p className='px-4 py-3 text-sm text-muted-foreground'>Chưa có lịch sử thuê.</p>
          ) : (
            <ul className='text-sm'>
              {stays.map((s) => (
                <li key={s.id} className='flex flex-wrap gap-x-4 gap-y-1 border-t px-4 py-2 first:border-t-0'>
                  <span className='min-w-0 font-medium [overflow-wrap:anywhere]'>
                    {branches >= 2 ? `${s.roomName} · ${s.branchName}` : s.roomName}
                  </span>
                  <span>{`Nhận ${day(s.movedIn)}`}</span>
                  {s.isOpen ? <span>Đang ở</span> : <span>{`Trả ${day(s.movedOut)}`}</span>}
                </li>
              ))}
            </ul>
          )
        }
      </Load>
    </Block>
  )
}

function PersonRow({
  p,
  tenants,
  rooms,
  opened,
  hidden
}: {
  p: Tenant
  tenants: Tenant[]
  rooms: RoomWithTenants[]
  opened: Set<string | number>
  hidden: boolean
}) {
  const { busy, error, run } = useAction()
  const [which, setWhich] = useState('')
  const go = <T,>(w: string, fn: () => Promise<T>) => {
    setWhich(w)
    return run(fn)
  }
  const [shown, setShown] = useState(() => opened.has(p.id))
  const branchId = useConcreteBranch()
  const room = rooms.find((r) => r.id === p.roomId)
  const mates = p.roomId == null ? 0 : tenants.filter((x) => x.roomId === p.roomId && x.id !== p.id).length
  return (
    <li hidden={hidden}>
      <Fold
        id={p.id}
        opened={opened}
        onToggle={setShown}
        head={
          <>
            <span
              className='grid size-9 shrink-0 place-items-center rounded-full bg-brand-50 text-sm font-semibold text-brand-700 dark:bg-muted dark:text-foreground'
              aria-hidden='true'
            >
              {([...p.name.trim().split(/\s+/).at(-1)!][0] ?? '').toUpperCase()}
            </span>
            <h3 tabIndex={-1} data-person={p.id} className='min-w-0 flex-1 truncate font-semibold outline-none'>
              {p.name}
            </h3>
            {p.roomName && (
              <Badge
                variant='outline'
                className='h-6 max-w-[45%] shrink gap-1 px-2 text-xs font-semibold'
                title={p.roomName}
              >
                <DoorOpen className='size-3.5' aria-hidden='true' />
                <span className='truncate'>{p.roomName}</span>
              </Badge>
            )}
            {p.isMain && (
              <Badge className='hidden h-6 bg-brand-50 px-2 text-xs font-semibold text-brand-700 sm:inline-flex dark:bg-muted dark:text-foreground'>
                Đứng tên hóa đơn
              </Badge>
            )}
            <span
              className={`hidden items-center gap-1 text-sm tabular-nums md:flex ${p.phone ? '' : 'text-muted-foreground'}`}
            >
              <Phone className='size-3.5' aria-hidden='true' />
              {p.phone || 'Chưa có SĐT'}
            </span>
          </>
        }
      >
        <div className='grid gap-3'>
          <Block title='Thông tin'>
            <dl className='text-sm'>
              {[
                ['Phòng', p.roomName || 'Không ở phòng nào'],
                ['Điện thoại', p.phone || 'Chưa có'],
                ['CCCD', p.idNumber || 'Chưa có']
              ].map(([k, v]) => (
                <div key={k} className='flex gap-3 border-t px-4 py-2 first:border-t-0'>
                  <dt className='w-28 shrink-0 text-muted-foreground'>{k}</dt>
                  <dd className='min-w-0 [overflow-wrap:anywhere]'>{v}</dd>
                </div>
              ))}
            </dl>
          </Block>
          {shown && <StayHistory id={p.id} />}
        </div>
        <div className='mt-3 flex flex-wrap gap-2'>
          <Button
            variant='outline'
            disabled={busy && which === 'edit'}
            onClick={async (ev) => {
              const btn = ev.currentTarget
              const got = await go('edit', () =>
                Promise.all([fresh(p), api<RoomWithTenants[]>('GET', `/rooms?branchId=${branchId}`)])
              )
              if (got) {
                await new Promise((resolve) => setTimeout(resolve)) // let React re-enable the button first: a disabled button cannot take focus
                btn.focus() // focus comes back here when the form closes
                openTenantForm(got[0], got[1])
              }
            }}
          >
            Sửa
            <Sr name={p.name} />
          </Button>
          {p.roomId != null && (
            <Button
              variant='outline'
              onClick={() => {
                openMoveOut(p, room)
              }}
            >
              Trả phòng
              <Sr name={p.name} />
            </Button>
          )}
          {mates > 0 && p.isMain && room && (
            <Button
              variant='outline'
              onClick={() => openRoomMoveOut(room, undefined, [`[data-person="${p.id}"]`, '#page'])}
            >
              Trả cả phòng
              <Sr name={p.roomName ?? ''} />
            </Button>
          )}
          <Button
            variant='ghost'
            className='text-destructive hover:bg-destructive/10 hover:text-destructive'
            disabled={busy && which === 'delete'}
            onClick={async () => {
              const history =
                p.roomId == null
                  ? 'Tên và ngày ở, nếu đã ghi, vẫn còn trong lịch sử phòng.'
                  : `Tên và ngày ở vẫn còn trong lịch sử phòng ${p.roomName}, ngày trả phòng ghi là hôm nay.`
              const room =
                p.roomId == null
                  ? ''
                  : mates === 0
                    ? ` Phòng ${p.roomName} sẽ thành phòng trống.`
                    : p.isMain
                      ? ' Một người khác trong phòng sẽ đứng tên hóa đơn thay.'
                      : ''
              if (
                !(await confirmDialog({
                  title: `Xóa ${p.name}?`,
                  body: `Số điện thoại và CCCD của ${p.name} bị xóa hẳn, không khôi phục được. ${history} Hóa đơn đã lập vẫn giữ nguyên tên.${room}`,
                  okText: 'Xóa người thuê'
                }))
              ) {
                return
              }
              void go('delete', async () => {
                await api('DELETE', `/tenants/${p.id}`)
                // The row, with its history, is still on screen: reload everything but what belongs to the deleted person.
                // (gcTime 0 drops that query once the row is gone.)
                await queryClient.invalidateQueries({
                  predicate: ({ queryKey }) => !(queryKey[0] === 'tenant-stays' && queryKey[1] === p.id)
                })
              })
            }}
          >
            Xóa
            <Sr name={p.name} />
          </Button>
        </div>
        <ErrorBox message={error} />
      </Fold>
    </li>
  )
}

function Tenants({ tenants, rooms }: Screen) {
  const opened = useRef(new Set<string | number>()).current
  const [query, setQuery] = useState('')
  const searchBox = useRef<HTMLInputElement>(null)
  useShortcut('/', () => searchBox.current?.focus())
  const q = query.trim()
  const hide = (p: Tenant) =>
    !matchesSearch(q, p.name, p.phone ?? '', p.idNumber ?? '', p.roomName ?? '') &&
    !matchesNumber(q, p.phone, p.idNumber)
  const inRoom = tenants.filter((p) => p.roomId != null)
  const groups = [
    { title: 'Đang ở', list: inRoom },
    { title: 'Không ở phòng nào', list: tenants.filter((p) => p.roomId == null) }
  ].filter((g, i) => i === 0 || g.list.length > 0)
  const noMatch = !!q && tenants.every(hide)
  return (
    <>
      <div className='grid grid-cols-1 gap-4'>
        {tenants.length === 0 ? (
          <div className='rounded-xl border border-dashed bg-card p-8 text-center'>
            <p className='font-medium'>Chưa có người thuê nào.</p>
            <p className='mt-1 text-sm text-muted-foreground'>
              Thêm người thuê rồi chọn phòng cho họ. Mỗi phòng có một người đứng tên hóa đơn.
            </p>
          </div>
        ) : (
          <>
            <div className='relative'>
              <Search
                className='pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground'
                aria-hidden='true'
              />
              <Input
                ref={searchBox}
                type='search'
                className='pl-9'
                data-k='search'
                aria-label='Tìm người thuê'
                placeholder='Tìm tên, số điện thoại, CCCD, phòng  (/)'
                autoComplete='off'
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            {groups.map((g) => (
              <section
                key={g.title}
                hidden={g.list.length > 0 && g.list.every(hide)}
                className='grid grid-cols-1 gap-2'
              >
                <div className='flex items-baseline justify-between gap-3'>
                  <h2 className='text-base font-semibold'>{g.title}</h2>
                  <p className='text-sm text-muted-foreground'>{`${g.list.filter((p) => !hide(p)).length} người`}</p>
                </div>
                <ul className='grid grid-cols-1 gap-2'>
                  {g.list.map((p) => (
                    <PersonRow key={p.id} p={p} tenants={tenants} rooms={rooms} opened={opened} hidden={hide(p)} />
                  ))}
                </ul>
              </section>
            ))}
            <p className='text-sm text-muted-foreground empty:hidden' role='status'>
              {noMatch ? `Không có ai khớp “${q}”.` : ''}
            </p>
          </>
        )}
      </div>
    </>
  )
}

export function TenantsPage() {
  // stale replies: the key holds nothing that varies, and a refetch replaces the data as one piece (see Load.tsx)
  const branchId = useConcreteBranch()
  const query = useQuery({
    enabled: branchId > 0,
    queryKey: ['tenants', 'screen', branchId],
    queryFn: async (): Promise<Screen> => {
      const [tenants, rooms] = await Promise.all([
        api<Tenant[]>('GET', `/tenants?branchId=${branchId}`),
        api<RoomWithTenants[]>('GET', `/rooms?branchId=${branchId}`)
      ])
      return { tenants, rooms }
    }
  })
  return (
    <Page
      title='Người thuê'
      right={
        <div className='flex flex-wrap items-center gap-2'>
          {query.data && (
            <Button onClick={() => openTenantForm(null, query.data.rooms)}>
              <Plus aria-hidden='true' />
              Thêm người thuê
            </Button>
          )}
        </div>
      }
    >
      {query.isError && query.data ? (
        // a refetch after saving failed: the old list is not shown as if it were current
        <>
          <p
            className='w-fit rounded-sm bg-card text-sm font-medium text-destructive'
            role='alert'
          >{`Đã lưu nhưng chưa tải lại được danh sách. ${query.error.message}`}</p>
          <Button variant='outline' onClick={() => query.refetch()}>
            Thử lại
          </Button>
        </>
      ) : (
        <Load query={query}>{(data) => <Tenants {...data} />}</Load>
      )}
    </Page>
  )
}
