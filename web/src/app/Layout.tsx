import { useEffect, useRef, type MouseEvent } from 'react'
import { Link, Navigate, Outlet, useNavigate, useRouterState } from '@tanstack/react-router'
import { ChevronDown, KeyRound, LogOut, Moon, Search, ShieldCheck, Sun, Monitor, UserRound } from 'lucide-react'
import { api } from '@/lib/api'
import { useBranch, useBranches, type Branch } from '@/lib/branch-store'
import { Icon } from '@/lib/icons'
import { Load } from '@/components/Load'
import { Dialogs } from '@/components/Dialogs'
import { Toast } from '@/components/Toast'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Count } from '@/features/admin/AdminPage'
import { toneClass } from '@/features/branches/colors'
import { Backdrop } from './Backdrop'
import { CommandMenu } from './CommandMenu'
import { useCommandMenu } from './command-store'
import { NAV } from './nav'
import { announce, useSession } from './session'
import { useTheme } from './theme'

const THEMES = [
  { value: 'light', label: 'Sáng', Icon: Sun },
  { value: 'dark', label: 'Tối', Icon: Moon },
  { value: 'system', label: 'Theo máy', Icon: Monitor }
] as const

// The account and admin pages belong to no branch: they open with none entered, and under "Tất cả".
const ACCOUNT = '/tai-khoan'
const UNBRANCHED: string[] = [ACCOUNT, '/quan-tri']

// The bar in the branch colour (--tone): its boxes are `background`, hover and focus are drawn in --tone-ink.
const ON_TONE =
  'border-transparent bg-background hover:border-(--tone-ink) hover:bg-background focus-visible:ring-ring dark:border-transparent dark:bg-background dark:hover:border-(--tone-ink) dark:hover:bg-background'

// Account page, admin page, theme and sign-out behind one button, so the bar keeps room for the menu.
function AccountMenu({ toned, onLogout }: { toned: boolean; onLogout: () => void }) {
  const { theme, setTheme } = useTheme()
  const leaving = useRef(false) // going to another page: its heading takes the focus, not this button
  const path = useRouterState({ select: (s) => s.location.pathname })
  const admin = useSession((s) => (s.session.kind === 'in' && s.session.user.isAdmin ? s.session.user : null))
  // ctrl, meta and shift clicks open a new tab: the focus stays here
  const leave = (to: string) => (e: MouseEvent) => {
    leaving.current = path !== to && !e.ctrlKey && !e.metaKey && !e.shiftKey
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant='outline'
          size='icon'
          className={`size-11 rounded-full ${toned ? ON_TONE : ''}`}
          aria-label='Tài khoản'
        >
          <UserRound />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align='end'
        className='min-w-48'
        onCloseAutoFocus={(e) => {
          if (leaving.current) e.preventDefault()
          leaving.current = false
        }}
      >
        <DropdownMenuItem asChild className='min-h-11'>
          <Link to='/tai-khoan' onClick={leave(ACCOUNT)}>
            <KeyRound /> Tài khoản, mật khẩu
          </Link>
        </DropdownMenuItem>
        {admin && (
          <DropdownMenuItem asChild className='min-h-11'>
            <Link
              to='/quan-tri'
              aria-label={admin.pending > 0 ? `Quản trị ${admin.pending} chờ duyệt` : undefined}
              onClick={leave('/quan-tri')}
            >
              <ShieldCheck /> Quản trị
              {admin.pending > 0 && (
                <span className='ml-auto'>
                  <Count n={admin.pending} />
                </span>
              )}
            </Link>
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuLabel className='text-xs font-normal text-muted-foreground'>Giao diện</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={theme} onValueChange={(v) => setTheme(v as typeof theme)}>
          {THEMES.map(({ value, label, Icon: I }) => (
            <DropdownMenuRadioItem key={value} value={value} className='min-h-11'>
              <I /> {label}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem className='min-h-11' onSelect={onLogout}>
          <LogOut /> Đăng xuất mọi thiết bị
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

// The stored branch is one that exists ("Tất cả" only with several branches). A deleted id never reaches a page.
const settled = (id: number | null, list: Branch[]) =>
  !list.length || (id === null ? list.length > 1 : list.some((b) => b.id === id))

// The page behind the picker needs an entered branch; with 0 or 1 branch there is nothing to pick.
const allowed = (entered: boolean, list: Branch[]) => entered || list.length < 2

// One <nav>: inline in the top bar from md up, a fixed bottom bar on phones (no duplicate links in the page).
export function Layout() {
  const boot = useSession((s) => s.boot)
  const path = useRouterState({ select: (s) => s.location.pathname })
  const openMenu = useCommandMenu((s) => s.setOpen)
  const branches = useBranches()
  const { branchId, entered, leave, browse, browsing } = useBranch()
  const navigate = useNavigate()
  const picker = path === '/'
  // While going to '/', the router still holds the page just left: it must not mount behind the picker.
  const leaf = useRouterState({ select: (s) => s.matches.at(-1)?.routeId })
  const list = branches.data ?? []
  const name = branchId === null ? 'Tất cả chi nhánh' : (list.find((b) => b.id === branchId)?.name ?? '')
  const links = branchId === null ? NAV.filter((p) => p.all) : NAV
  const unbranched = UNBRANCHED.includes(path)
  const unpicked = unbranched && !entered && list.length > 1 // no branch to name, no pages to link to
  const color = picker || unpicked ? undefined : list.find((b) => b.id === branchId)?.color // "Tất cả" has none

  useEffect(() => {
    window.scrollTo(0, 0)
  }, [path])

  return (
    <>
      <Button
        className='skip fixed left-2 top-2 z-50 -translate-y-20 focus:translate-y-0'
        type='button'
        onClick={() => document.getElementById('page')?.focus()}
      >
        Tới nội dung chính
      </Button>
      <header
        className={`sticky top-0 z-30 border-b ${color ? `${toneClass(color)} border-(--tone) bg-(--tone) [--ring:var(--tone-ink)]` : 'bg-background'}`}
      >
        <div className='mx-auto flex h-14 max-w-[100rem] items-center gap-2 px-3 md:gap-4 md:px-4'>
          {picker ? (
            <span className='flex shrink-0 items-center gap-2 whitespace-nowrap text-lg font-bold text-brand-700 dark:text-primary'>
              <Icon name='home' size={24} />
              Nhà trọ
            </span>
          ) : (
            <Button
              variant='outline'
              className={`h-11 min-w-0 max-w-52 shrink gap-1.5 px-3 font-semibold ${
                color
                  ? `${ON_TONE} text-(--tone-ink) hover:text-(--tone-ink)`
                  : 'border-brand-200 bg-brand-50 text-brand-700 hover:bg-brand-100 dark:border-border dark:bg-accent dark:text-primary'
              }`}
              aria-label={unpicked ? 'Chọn chi nhánh' : `Đổi chi nhánh, đang ở ${name}`}
              onClick={() => {
                browse()
                void navigate({ to: '/' })
              }}
            >
              <Icon name='home' size={20} />
              <span className='truncate'>{unpicked ? 'Chọn chi nhánh' : name}</span>
              <ChevronDown className='shrink-0 opacity-70' />
            </Button>
          )}
          {!picker && !unpicked && (
            <nav
              aria-label='Chính'
              className={`fixed inset-x-0 bottom-0 z-30 grid ${links.length === 2 ? 'grid-cols-2' : 'grid-cols-6'} border-t bg-background pb-[env(safe-area-inset-bottom)] md:static md:ml-1 md:flex md:gap-0.5 md:border-0 md:bg-transparent md:pb-0`}
            >
              {links.map(({ to, label, icon }) => (
                <Link
                  key={to}
                  to={to}
                  activeProps={{ 'aria-current': 'page' }}
                  className={`flex min-h-14 flex-col outline-none focus-visible:ring-[3px] items-center justify-center gap-0.5 whitespace-nowrap text-[11px] tracking-tight min-[400px]:text-xs min-[400px]:tracking-normal font-medium text-muted-foreground md:min-h-11 md:flex-row md:rounded-md md:px-3 md:text-[15px] md:aria-[current=page]:font-semibold ${
                    color
                      ? 'focus-visible:ring-ring aria-[current=page]:text-(--tone-ink) aria-[current=page]:shadow-[inset_0_3px_0_var(--tone-ink)] md:text-foreground md:hover:bg-background/60 md:aria-[current=page]:bg-background md:aria-[current=page]:shadow-none'
                      : 'focus-visible:ring-ring/50 aria-[current=page]:text-brand-700 dark:aria-[current=page]:text-primary md:hover:bg-accent md:aria-[current=page]:bg-brand-50 md:dark:aria-[current=page]:bg-accent'
                  }`}
                >
                  <span className='md:hidden'>
                    <Icon name={icon} />
                  </span>
                  {label}
                </Link>
              ))}
            </nav>
          )}
          <div className='ml-auto flex items-center gap-1.5'>
            <Button
              variant='ghost'
              size='icon'
              className={`size-11 ${
                color
                  ? 'text-foreground hover:bg-background/60 focus-visible:ring-ring dark:hover:bg-background/60'
                  : 'text-muted-foreground'
              }`}
              aria-label='Tìm hoặc lệnh (Ctrl K)'
              title='Tìm hoặc lệnh (Ctrl K)'
              onClick={() => openMenu(true)}
            >
              <Search />
            </Button>
            <AccountMenu
              toned={!!color}
              onLogout={() => {
                leave() // the next login in this tab starts at the picker
                if (unbranched) void navigate({ to: '/' }) // no redirect there, unlike the other pages
                void api('POST', '/auth/logout')
                  .catch(() => {})
                  .then(() => {
                    announce()
                    return boot()
                  })
              }}
            />
          </div>
        </div>
      </header>
      <main id='page' tabIndex={-1} className='mx-auto max-w-[100rem] px-3 pb-24 pt-4 outline-none md:px-4 md:pb-4'>
        {/* No page asks the server before the branch is settled: a wrong branch would show another branch's prices. */}
        <Load query={branches}>
          {(list) =>
            !settled(branchId, list) || (picker && leaf !== '/') ? null : picker && list.length < 2 && !browsing ? (
              <Navigate key='in' to='/tong-quan' replace />
            ) : !picker &&
              entered &&
              branchId === null &&
              list.length > 1 &&
              !NAV.some((p) => p.all && p.to === path) &&
              !unbranched ? (
              <Navigate key='all' to='/tong-quan' replace /> // only two pages cover every branch
            ) : picker || unbranched || allowed(entered, list) ? (
              <Outlet />
            ) : (
              <Navigate key='pick' to='/' replace />
            )
          }
        </Load>
      </main>
      <Backdrop whole={picker} />
      <CommandMenu />
      <Dialogs />
      <Toast />
    </>
  )
}
