import { useEffect, useState } from 'react'
import { useNavigate, useRouterState } from '@tanstack/react-router'
import { BedDouble, Building2, Moon } from 'lucide-react'
import { api } from '@/lib/api'
import { Icon } from '@/lib/icons'
import { useMonth } from '@/lib/month-store'
import { useBranch, useBranches } from '@/lib/branch-store'
import { closeOverlays } from '@/components/Dialogs'
import { menuOpener, useCommandMenu } from './command-store'
import { NAV } from './nav'
import { useShortcut } from './shortcuts'
import { useTheme } from './theme'
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList
} from '@/components/ui/command'

// Ctrl/⌘ K palette: rooms (by number or tenant name), pages, and the theme switch. Never shows or searches a CCCD.

interface RoomHit {
  id: number
  branchId: number
  name: string
  floor: number
  isActive: boolean
  tenants: { name: string }[]
}

// Mounted only while the dialog is open, so rooms are fetched fresh on each open and never when unused.
function Items({ close }: { close: () => void }) {
  const navigate = useNavigate()
  const path = useRouterState({ select: (s) => s.location.pathname })
  const setRoom = useMonth((s) => s.setRoom)
  const { setTheme } = useTheme()
  const enter = useBranch((s) => s.enter)
  const branches = useBranches().data ?? []
  const several = branches.length > 1
  const branchName = (id: number) => branches.find((b) => b.id === id)?.name ?? ''
  const [rooms, setRooms] = useState<RoomHit[]>([])

  useEffect(() => {
    let live = true
    api<RoomHit[]>('GET', '/rooms')
      .then(
        (r) =>
          live &&
          setRooms(
            r
              .filter((x) => x.isActive)
              .map((x) => ({
                id: x.id,
                branchId: x.branchId,
                name: x.name,
                floor: x.floor,
                isActive: true,
                tenants: (x.tenants ?? []).map((t) => ({ name: t.name }))
              }))
          )
      )
      .catch(() => {}) // pages and theme still work without rooms
    return () => {
      live = false
    }
  }, [])

  const go = (to: (typeof NAV)[number]['to'], room?: RoomHit) => {
    if (room) {
      enter(room.branchId) // first: leaving a branch clears the open room
      setRoom(room.id)
    }
    closeOverlays() // a panel left open on another page must not follow
    close()
    void navigate({ to })
  }
  const flip = () => {
    const dark = document.documentElement.classList.contains('dark')
    setTheme(dark ? 'light' : 'dark')
    close()
  }

  return (
    <>
      {rooms.length > 0 && (
        <CommandGroup heading='Phòng'>
          {rooms.map((r) => (
            <CommandItem
              key={r.id}
              value={`Phòng ${r.name}${several ? ` ${branchName(r.branchId)}` : ''}`}
              keywords={r.tenants.map((t) => t.name)}
              onSelect={() => go('/hoa-don', r)}
            >
              <BedDouble />
              <span>{`Phòng ${r.name}`}</span>
              <span className='ml-auto truncate text-xs text-muted-foreground'>
                {[several && branchName(r.branchId), r.tenants.map((t) => t.name).join(', ') || `Tầng ${r.floor}`]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </CommandItem>
          ))}
        </CommandGroup>
      )}
      <CommandGroup heading='Trang'>
        {NAV.map((p) => (
          <CommandItem key={p.to} value={p.label} onSelect={() => go(p.to)}>
            <Icon name={p.icon} />
            {p.label}
          </CommandItem>
        ))}
      </CommandGroup>
      {several && (
        <CommandGroup heading='Chi nhánh'>
          {branches.map((b) => (
            <CommandItem
              key={b.id}
              value={`Chuyển chi nhánh: ${b.name}`}
              keywords={['chi nhánh']}
              onSelect={() => {
                enter(b.id)
                close()
                if (path === '/') void navigate({ to: '/tong-quan' })
              }}
            >
              <Building2 />
              {`Chuyển chi nhánh: ${b.name}`}
            </CommandItem>
          ))}
        </CommandGroup>
      )}
      <CommandGroup heading='Lệnh'>
        <CommandItem value='Đổi sáng/tối' keywords={['giao diện', 'theme', 'dark']} onSelect={flip}>
          <Moon />
          Đổi sáng/tối
        </CommandItem>
      </CommandGroup>
    </>
  )
}

export function CommandMenu() {
  const { open, setOpen } = useCommandMenu()
  useEffect(() => {
    const at = document.activeElement
    // Only when focus is nowhere or still inside the closing dialog (a chosen page moves focus to its own h1).
    if (
      !open &&
      menuOpener.at instanceof HTMLElement &&
      menuOpener.at.isConnected &&
      (at === document.body || at?.closest('[role=dialog]'))
    ) {
      menuOpener.at.focus()
    }
  }, [open])
  useShortcut('mod+k', () => setOpen(!useCommandMenu.getState().open))
  return (
    <CommandDialog open={open} onOpenChange={setOpen}>
      <CommandInput placeholder='Tìm phòng, trang hoặc lệnh…' />
      <CommandList>
        <CommandEmpty>Không có kết quả.</CommandEmpty>
        <Items close={() => setOpen(false)} />
      </CommandList>
    </CommandDialog>
  )
}
