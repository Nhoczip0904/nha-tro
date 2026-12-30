import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { openPanel } from '@/components/Dialogs'
import { DateInput, DATE_HINT, ErrorBox, Field, selectClass, StaleReload, useAction } from '@/components/forms'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { api } from '@/lib/api'
import { floorName, groupFloors, parseIdNumber, spellDate, today } from '@/lib/calc'
import { normalPhone, PHONE_ERROR, toPhone } from '@/lib/phone'
import { queryClient } from '@/lib/query-client'
import { fresh } from './MoveOutForm'
import type { RoomWithTenants, Tenant } from './types'

const ID_HINT = 'Không bắt buộc. 12 số, hoặc 9 số với CMND cũ.'

// rooms: GET /rooms (each with its tenants). roomId: the room to pick for a new person.
// After a save every mounted screen reloads, unless the opener gives onSaved and reloads what it needs itself.
export function openTenantForm(
  tenant: Tenant | null,
  rooms: RoomWithTenants[],
  roomId?: number | null,
  onSaved?: () => Promise<void> | void
) {
  const panel = openPanel(
    tenant ? `Sửa người thuê ${tenant.name}` : 'Thêm người thuê',
    <TenantForm tenant={tenant} rooms={rooms} roomId={roomId ?? null} close={() => panel.close()} onSaved={onSaved} />
  )
}

function TenantForm({
  tenant,
  rooms,
  roomId,
  close,
  onSaved
}: {
  tenant: Tenant | null
  rooms: RoomWithTenants[]
  roomId: number | null
  close: () => void
  onSaved?: () => Promise<void> | void
}) {
  const t = tenant ?? { name: '', phone: '', idNumber: '', roomId, isMain: false }
  const [name, setName] = useState(t.name)
  const [phone, setPhone] = useState(t.phone || '')
  const [idNumber, setIdNumber] = useState(t.idNumber || '')
  const [room, setRoom] = useState(String(t.roomId ?? ''))
  const [main, setMain] = useState(t.isMain)
  const [chosen, setChosen] = useState(false) // the owner used the switch for this room; otherwise the server decides, as this page may be out of date
  const [moved, setMoved] = useState(today())
  const { busy, error, stale, run } = useAction()
  const reopen = () =>
    run(async () => {
      const [now, all] = await Promise.all([fresh(tenant!), api<RoomWithTenants[]>('GET', '/rooms')])
      if (onSaved) await onSaved()
      else await queryClient.invalidateQueries()
      // the same branches' rooms as before, so the list offers what it offered
      const branches = new Set(rooms.map((r) => r.branchId))
      openTenantForm(
        now,
        all.filter((r) => branches.has(r.branchId)),
        roomId,
        onSaved
      )
    })

  // Every branch's people (no branchId), and the number stays out of the URL. Asked only once there is a number to look up.
  const number = normalPhone(phone)
  const everyone = useQuery(
    { queryKey: ['tenants', 'all'], queryFn: () => api<Tenant[]>('GET', '/tenants'), enabled: number != null },
    queryClient
  )
  const holders = number
    ? (everyone.data ?? []).filter((x) => x.id !== tenant?.id && normalPhone(x.phone) === number).map((x) => x.name)
    : []

  // Same rules as the server: the first person in a room is main; a main person can step down only when someone else is there.
  const id = Number(room) || null
  const others = id ? (rooms.find((r) => r.id === id)?.tenants ?? []).filter((x) => x.id !== tenant?.id) : []
  const current = others.find((x) => x.isMain)
  const wasMain = tenant?.roomId === id && !!tenant.isMain
  const checked = !id ? false : others.length === 0 ? true : main
  const mainHint = !id
    ? 'Chọn phòng để chọn người đứng tên hóa đơn.'
    : others.length === 0
      ? 'Phòng chưa có ai khác nên người này đứng tên.'
      : wasMain
        ? 'Tắt thì một người khác trong phòng sẽ đứng tên thay.'
        : current
          ? `Hiện ${current.name} đang đứng tên.`
          : ''
  // Only a change of room is recorded in the room history, so the date shows only then (a hidden date must not block saving).
  const showDate = id !== (tenant?.roomId ?? null)

  return (
    <form
      className='grid gap-4'
      onSubmit={(ev) => {
        ev.preventDefault()
        void run(async () => {
          const body: Record<string, unknown> = {
            name: name.trim(),
            phone: toPhone(phone, t.phone),
            idNumber: parseIdNumber(idNumber),
            roomId: id,
            isMain: chosen && id ? checked : null
          }
          if (showDate) body.movedOn = moved || null
          await (tenant
            ? api('PUT', `/tenants/${tenant.id}`, { ...body, version: tenant.version })
            : api('POST', '/tenants', body))
          // before closing: a form opened next must get the saved version
          if (onSaved) await onSaved()
          else await queryClient.invalidateQueries()
          close()
        })
      }}
    >
      <Field label='Họ tên'>
        <Input
          name='name'
          required
          maxLength={100}
          autoComplete='off'
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <div className='grid items-start gap-4 sm:grid-cols-2'>
        <div className='grid content-start gap-1.5'>
          <Field label='Số điện thoại'>
            <Input
              name='phone'
              type='tel'
              maxLength={20}
              autoComplete='off'
              aria-describedby='phone-taken'
              value={phone}
              onChange={(e) => {
                e.currentTarget.setCustomValidity(
                  toPhone(e.currentTarget.value, t.phone) === undefined ? PHONE_ERROR : ''
                )
                setPhone(e.target.value)
              }}
            />
          </Field>
          <p id='phone-taken' className='text-xs font-medium empty:hidden' role='status'>
            {holders.length > 0 && `Số này đang được ${holders.join(', ')} dùng. Vẫn lưu được.`}
          </p>
        </div>
        <Field label='CCCD' hint={ID_HINT}>
          <Input
            name='idNumber'
            inputMode='numeric'
            maxLength={20}
            autoComplete='off'
            value={idNumber}
            onChange={(e) => {
              e.currentTarget.setCustomValidity(
                parseIdNumber(e.currentTarget.value) === undefined ? 'CCCD phải đủ 12 số, hoặc 9 số với CMND cũ.' : ''
              )
              setIdNumber(e.currentTarget.value)
            }}
          />
        </Field>
      </div>
      <Field label='Phòng'>
        <select
          name='roomId'
          className={selectClass}
          value={room}
          onChange={(e) => {
            const next = Number(e.target.value) || null
            setRoom(e.target.value)
            setMain(tenant?.roomId === next && !!tenant.isMain)
            setChosen(false)
          }}
        >
          <option value=''>Không ở phòng nào</option>
          {groupFloors(rooms.filter((r) => r.isActive || r.id === t.roomId)).map((f) => (
            <optgroup key={f.floor} label={floorName(f.floor)}>
              {f.rooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.tenantName ? `${r.name} · ${r.tenantName}` : `${r.name} · trống`}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      </Field>
      {showDate && (
        <Field
          label={id ? 'Ngày nhận phòng' : 'Ngày trả phòng'}
          hint={id && tenant?.roomId ? `${DATE_HINT} Ngày này cũng là ngày trả phòng ${tenant.roomName}.` : DATE_HINT}
        >
          <DateInput value={moved} onChange={(e) => setMoved(e.target.value)} />
          <span className='picked text-xs text-muted-foreground'>{spellDate(moved)}</span>
        </Field>
      )}
      <div className='flex items-center gap-3 rounded-lg border p-3'>
        <Switch
          id='tenant-main'
          aria-describedby='main-hint'
          checked={checked}
          disabled={!id || others.length === 0}
          onCheckedChange={(v) => {
            setMain(v)
            setChosen(true)
          }}
        />
        <div className='grid gap-0.5'>
          <Label htmlFor='tenant-main'>Đứng tên hóa đơn của phòng</Label>
          <p id='main-hint' className='text-xs text-muted-foreground empty:hidden' aria-live='polite'>
            {mainHint}
          </p>
        </div>
      </div>
      <ErrorBox message={error} />
      <StaleReload show={stale} onReload={reopen} />
      <div className='flex flex-wrap gap-2'>
        <Button type='submit' disabled={busy}>
          Lưu người thuê
        </Button>
        <Button type='button' variant='outline' onClick={close}>
          Hủy
        </Button>
      </div>
    </form>
  )
}
