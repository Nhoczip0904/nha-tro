import { useEffect, useRef, useState, type FormEvent, type RefObject } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { confirmDialog } from '@/components/Dialogs'
import { ErrorBox, Field, useAction } from '@/components/forms'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { api } from '@/lib/api'
import { BRANCHES_KEY, type Branch } from '@/lib/branch-store'
import { Check, MoreHorizontal, Search } from 'lucide-react'
import type { Draft } from './BranchMap'
import { BRANCH_COLORS, leastUsed, toneClass } from './colors'
import { findAddress } from './geocode'
import type { Pos } from './map-lock'

type Shown = Omit<Draft, 'id' | 'onPick'>

// Takes the list's place beside the big map, which shows `onDraft` as a pin and answers through `hand`.
function BranchForm({
  branch,
  others,
  onDraft,
  hand,
  onSaved,
  close
}: {
  branch: Branch | null
  others: Branch[] // every branch but this one
  onDraft: (d: Shown) => void
  hand: RefObject<(p: Pos) => void>
  onSaved: () => Promise<void>
  close: () => void
}) {
  const { busy, error, run } = useAction()
  // Always sent: the API stores exactly what it gets, so leaving these out would erase the pin.
  const [pos, setPos] = useState<Pos | null>(
    branch?.latitude != null && branch.longitude != null
      ? { latitude: branch.latitude, longitude: branch.longitude }
      : null
  )
  // The pin as the save will send it, also right after a search answer (state may not have re-rendered yet).
  const posNow = useRef(pos)
  const place = (p: Pos | null) => {
    posNow.current = p
    setPos(p)
  }
  // Address → map: on leaving the field (only when it changed), with the button, or before saving.
  const [focus, setFocus] = useState(0)
  const [finding, setFinding] = useState(false)
  const [findMsg, setFindMsg] = useState('')
  const searched = useRef((branch?.address ?? '').trim())
  const pending = useRef<{ q: string; done: Promise<void> } | null>(null)
  const seq = useRef(0) // a pin set by hand after a search started wins over its late answer
  const find = (address: string): Promise<void> => {
    const q = address.trim()
    if (pending.current?.q === q) return pending.current.done // blur + button: one request
    searched.current = q
    if (!q) return Promise.resolve()
    const my = ++seq.current
    setFinding(true)
    setFindMsg('')
    const done = findAddress(q)
      .then((hit) => {
        if (my !== seq.current) return
        if (hit) {
          place(hit)
          setFocus((n) => n + 1)
        } else setFindMsg('Không tìm thấy địa chỉ này. Bấm lên bản đồ để đặt.')
      })
      .catch(() => {
        if (my === seq.current) setFindMsg('Không tìm được lúc này. Bấm lên bản đồ để đặt.')
      })
      .finally(() => {
        if (pending.current?.done === done) pending.current = null
        if (my === seq.current) setFinding(false)
      })
    pending.current = { q, done }
    return done
  }
  const byHand = (p: Pos | null) => {
    seq.current++ // drops any search still on its way
    pending.current = null
    setFinding(false)
    place(p)
  }
  const [name, setName] = useState(branch?.name ?? '')
  const [color, setColor] = useState(() => branch?.color ?? leastUsed(others.map((b) => b.color)))
  const sharing = others.filter((b) => b.color === color).map((b) => b.name)
  useEffect(() => onDraft({ name, color, pos, focus }), [onDraft, name, color, pos, focus])
  useEffect(() => {
    hand.current = byHand
  })
  const nameField = useRef<HTMLInputElement>(null)
  useEffect(() => nameField.current?.focus(), [])
  // Esc = Hủy. A menu or dialog that is open takes the key first and marks it handled.
  const esc = useRef(close)
  esc.current = close
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !e.isComposing) esc.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
  // Hủy or Esc while the save still waits for the address search: the form is gone, so nothing is sent.
  const gone = useRef(false)
  useEffect(() => {
    gone.current = false
    return () => {
      gone.current = true
    }
  }, [])
  const address = useRef<HTMLInputElement>(null)
  const submit = (ev: FormEvent<HTMLFormElement>) => {
    ev.preventDefault()
    const data = new FormData(ev.currentTarget)
    const typed = String(data.get('address'))
    run(async () => {
      // A new address not searched yet (Enter in the field) or a search on its way: the pin follows it first.
      await (typed.trim() !== searched.current ? find(typed) : pending.current?.done)
      if (gone.current) return
      const at = posNow.current
      await api(branch ? 'PUT' : 'POST', branch ? `/branches/${branch.id}` : '/branches', {
        name: String(data.get('name')).trim(),
        address: typed.trim() || null,
        latitude: at?.latitude ?? null,
        longitude: at?.longitude ?? null,
        color
      })
      close()
      await onSaved()
    })
  }
  return (
    <form className='grid content-start gap-4' onSubmit={submit}>
      <h2 className='text-lg font-semibold break-words xl:text-xl'>
        {branch ? `Sửa chi nhánh ${branch.name}` : 'Thêm chi nhánh'}
      </h2>
      <Field label='Tên chi nhánh'>
        <Input
          ref={nameField}
          name='name'
          required
          maxLength={80}
          autoComplete='off'
          className='h-11'
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </Field>
      <fieldset className='grid min-w-0 gap-1.5'>
        <legend className='mb-1.5 text-sm font-medium'>Màu chi nhánh</legend>
        <div className='flex max-w-83 flex-wrap justify-between'>
          {BRANCH_COLORS.map(({ key, label }) => (
            <label key={key} title={label} className={`${toneClass(key)} relative grid size-11 place-items-center`}>
              <input
                type='radio'
                name='color'
                className='peer sr-only'
                aria-label={label}
                checked={color === key}
                onChange={() => setColor(key)}
              />
              <span className='grid size-9 place-items-center rounded-lg border-2 border-transparent bg-(--tone) text-(--tone-ink) peer-checked:border-(--tone-ink) peer-focus-visible:ring-[3px] peer-focus-visible:ring-ring'>
                {color === key && <Check className='size-5' aria-hidden='true' />}
              </span>
            </label>
          ))}
        </div>
        <p className='text-sm text-muted-foreground' role='status'>
          {BRANCH_COLORS.find((c) => c.key === color)!.label}
          {sharing.length > 0 && `, ${sharing.join(', ')} cũng đang dùng`}
        </p>
      </fieldset>
      <Field label='Địa chỉ' hint='In trên phiếu thu khi có nhiều chi nhánh.'>
        <Input
          ref={address}
          name='address'
          maxLength={200}
          autoComplete='off'
          className='h-11'
          defaultValue={branch?.address ?? ''}
          onBlur={(e) => {
            if (e.target.value.trim() !== searched.current) void find(e.target.value)
          }}
        />
      </Field>
      <div className='grid gap-2'>
        <div className='flex flex-wrap items-center justify-between gap-2'>
          <span className='text-sm font-medium'>Vị trí trên bản đồ</span>
          <Button
            variant='outline'
            type='button'
            className='h-11 shrink-0'
            disabled={finding}
            onClick={() => {
              void find(address.current?.value ?? '')
            }}
          >
            <Search />
            Tìm trên bản đồ
          </Button>
        </div>
        <div className='flex flex-wrap items-center gap-3'>
          <p className='text-sm text-muted-foreground'>
            {pos ? `Vị trí: ${pos.latitude.toFixed(6)}, ${pos.longitude.toFixed(6)}` : 'Chưa đặt vị trí'}
          </p>
          {pos && (
            <Button variant='outline' type='button' onClick={() => byHand(null)}>
              Xóa vị trí
            </Button>
          )}
        </div>
        <p className='text-sm text-muted-foreground empty:hidden' role='status'>
          {finding ? 'Đang tìm địa chỉ…' : findMsg}
        </p>
        <p className='text-xs text-muted-foreground'>
          Nhập địa chỉ để bản đồ tự tìm, hoặc bấm lên bản đồ để đặt. Không bắt buộc.
        </p>
      </div>
      <ErrorBox message={error} />
      <div className='flex gap-2'>
        <Button type='submit' disabled={busy}>
          Lưu chi nhánh
        </Button>
        <Button variant='outline' type='button' onClick={close}>
          Hủy
        </Button>
      </div>
    </form>
  )
}

// Add, edit, delete and reorder branches: used by the picker, the one place branches are managed.
// `form` (when set) goes where the list is; `draft` goes to the big map.
export function useBranchAdmin(branches: Branch[], onSavedForm?: () => void) {
  const qc = useQueryClient()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const reload = () => qc.invalidateQueries({ queryKey: BRANCHES_KEY })
  const [editing, setEditing] = useState<{ branch: Branch | null } | null>(null)
  const [shown, setShown] = useState<Shown | null>(null)
  const hand = useRef<(p: Pos) => void>(() => {})
  const opener = useRef<HTMLElement | null>(null)
  const edit = (branch: Branch | null, from: HTMLElement | null) => {
    opener.current = from
    setShown(null)
    setEditing({ branch })
  }
  // The list is visible again by now, so its button can take the focus back.
  useEffect(() => {
    if (editing) return
    opener.current?.focus()
    opener.current = null
  }, [editing])
  // Only its own form: a save that answers late must not close the next one.
  const close = (mine: object) => setEditing((now) => (now === mine ? null : now))
  const form = editing && (
    <BranchForm
      branch={editing.branch}
      others={branches.filter((b) => b.id !== editing.branch?.id)}
      onDraft={setShown}
      hand={hand}
      onSaved={async () => {
        onSavedForm?.()
        await reload()
      }}
      close={() => close(editing)}
    />
  )
  const draft: Draft | null =
    editing && shown ? { ...shown, id: editing.branch?.id ?? null, onPick: (p) => hand.current(p) } : null
  const act = async (fn: () => Promise<unknown>) => {
    setError('')
    setBusy(true)
    try {
      await fn()
      await reload()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const remove = async (b: Branch) => {
    const ok = await confirmDialog({
      title: `Xóa chi nhánh ${b.name}?`,
      body: 'Chỉ xóa được chi nhánh không còn phòng và khoản chi.',
      okText: 'Xóa chi nhánh'
    })
    if (ok) await act(() => api('DELETE', `/branches/${b.id}`))
  }
  const move = (i: number, d: number) => {
    const ids = branches.map((b) => b.id)
    ;[ids[i], ids[i + d]] = [ids[i + d], ids[i]]
    return act(() => api('PUT', '/branches/order', ids))
  }
  return { edit, form, draft, remove, move, busy, error }
}

// The "⋯" beside a branch card: Sửa, Lên, Xuống, Xóa.
export function BranchMenu({
  branch,
  index,
  count,
  admin
}: {
  branch: Branch
  index: number
  count: number
  admin: ReturnType<typeof useBranchAdmin>
}) {
  const trigger = useRef<HTMLButtonElement>(null)
  const toForm = useRef(false)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          ref={trigger}
          variant='ghost'
          size='icon'
          className='size-11 shrink-0'
          aria-label={`Thao tác chi nhánh ${branch.name}`}
        >
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align='end'
        className='min-w-40'
        // The form opens once the menu is gone: an open menu traps the focus the name field needs.
        onCloseAutoFocus={(e) => {
          if (!toForm.current) return
          toForm.current = false
          e.preventDefault()
          admin.edit(branch, trigger.current)
        }}
      >
        <DropdownMenuItem
          className='min-h-10'
          onSelect={() => {
            toForm.current = true
          }}
        >
          Sửa
        </DropdownMenuItem>
        {count > 1 && (
          <>
            <DropdownMenuItem
              className='min-h-10'
              disabled={admin.busy || index === 0}
              onSelect={() => {
                void admin.move(index, -1)
              }}
            >
              Lên
            </DropdownMenuItem>
            <DropdownMenuItem
              className='min-h-10'
              disabled={admin.busy || index === count - 1}
              onSelect={() => {
                void admin.move(index, 1)
              }}
            >
              Xuống
            </DropdownMenuItem>
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          variant='destructive'
          className='min-h-10'
          disabled={admin.busy}
          onSelect={() => {
            void admin.remove(branch)
          }}
        >
          Xóa
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
