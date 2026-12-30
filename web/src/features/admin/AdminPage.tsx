import { useEffect, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Navigate } from '@tanstack/react-router'
import { Page } from '@/app/Page'
import { useSession } from '@/app/session'
import { confirmDialog } from '@/components/Dialogs'
import { ErrorBox, useAction } from '@/components/forms'
import { Load } from '@/components/Load'
import { toast } from '@/components/Toast'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { api } from '@/lib/api'

interface Account {
  id: number
  name: string | null
  username: string | null
  email: string | null
  phone: string | null
  status: 'pending' | 'active' | 'locked'
  isAdmin: boolean
  createdAt: string
  branches: number
  rooms: number
}

const GROUPS = [
  { status: 'pending', title: 'Chờ duyệt', empty: 'Không có ai chờ duyệt.' },
  { status: 'active', title: 'Đang dùng', empty: '' },
  { status: 'locked', title: 'Đã khóa', empty: 'Chưa khóa tài khoản nào.' }
] as const

const day = (iso: string) =>
  new Date(iso).toLocaleDateString('vi-VN', { day: '2-digit', month: '2-digit', year: 'numeric' })

// Accounts only: the server sends no rooms or tenants of anyone.
export function AdminPage() {
  const session = useSession((s) => s.session)
  if (session.kind !== 'in' || !session.user.isAdmin) return <Navigate to='/' replace />
  return <Accounts me={session.user.id} />
}

function Accounts({ me }: { me: number }) {
  const query = useQuery({ queryKey: ['admin-users'], queryFn: () => api<Account[]>('GET', '/admin/users') })
  const { busy, error, run } = useAction()
  const [unsent, setUnsent] = useState('') // approved, but the mail did not go out

  // the number in the avatar menu follows what is on screen
  useEffect(() => {
    if (query.data) {
      useSession.getState().update({ pending: query.data.filter((u) => u.status === 'pending').length })
    }
  }, [query.data])

  const here = useRef(true)
  useEffect(() => {
    here.current = true
    return () => {
      here.current = false
    }
  }, [])

  // The pressed button is gone with its row: focus goes to the page heading. A page already left is left alone.
  const act = (change: () => Promise<void>) => {
    void run(async () => {
      setUnsent('')
      try {
        await change()
      } finally {
        if (here.current) await query.refetch()
        if (here.current) document.querySelector<HTMLElement>('h1')?.focus()
      }
    })
  }
  const post = (u: Account, what: string) => api('POST', `/admin/users/${u.id}/${what}`)

  const approve = (u: Account, name: string) =>
    act(async () => {
      const { mailed } = await api<{ mailed: boolean }>('POST', `/admin/users/${u.id}/approve`)
      if (mailed) toast(`Đã duyệt ${name}.`)
      else setUnsent(`Đã duyệt ${name}, nhưng không gửi được thư báo. Hãy tự báo cho họ.`)
    })
  const reject = async (u: Account, name: string) => {
    const body = 'Đăng ký này bị xóa. Người đó có thể đăng ký lại.'
    if (!(await confirmDialog({ title: `Từ chối ${name}?`, body, okText: 'Từ chối' }))) return
    act(async () => {
      await api('DELETE', `/admin/users/${u.id}`)
      toast(`Đã từ chối ${name}.`)
    })
  }
  const lock = async (u: Account, name: string) => {
    const body = 'Người này bị đăng xuất ngay và không đăng nhập được cho đến khi mở khóa. Dữ liệu vẫn giữ nguyên.'
    if (!(await confirmDialog({ title: `Khóa ${name}?`, body, okText: 'Khóa' }))) return
    act(async () => {
      await post(u, 'lock')
      toast(`Đã khóa ${name}.`)
    })
  }

  const row = (u: Account) => {
    const name = u.name || u.username || u.email || `Tài khoản ${u.id}`
    const button = (label: string, onClick: () => void, variant: 'default' | 'outline' = 'outline') => (
      <Button
        variant={variant}
        className='h-11 flex-1 min-[701px]:flex-none'
        disabled={busy}
        aria-label={`${label} ${name}`}
        onClick={onClick}
      >
        {label}
      </Button>
    )
    return (
      <li
        key={u.id}
        className='grid gap-1.5 border-t py-3.5 min-[701px]:grid-cols-[1.2fr_1fr_230px] min-[701px]:items-center min-[701px]:gap-4'
      >
        <div className='min-w-0'>
          <p className='font-semibold [overflow-wrap:anywhere]'>{u.id === me ? `${name} (bạn)` : name}</p>
          <p className='text-sm text-muted-foreground [overflow-wrap:anywhere]'>{u.email ?? 'Chưa có email'}</p>
        </div>
        <div className='text-sm text-muted-foreground'>
          {u.status === 'pending' ? (
            <>
              <p>{u.phone}</p>
              <p>Đăng ký {day(u.createdAt)}</p>
            </>
          ) : (
            <>
              <p>{`${u.branches} chi nhánh, ${u.rooms} phòng`}</p>
              <p>{u.isAdmin ? 'Quản trị viên' : u.phone}</p>
            </>
          )}
        </div>
        {u.id !== me && (
          <div className='mt-1 flex gap-2 min-[701px]:mt-0 min-[701px]:justify-end'>
            {u.status === 'pending' ? (
              <>
                {button('Từ chối', () => {
                  void reject(u, name)
                })}
                {button('Duyệt', () => approve(u, name), 'default')}
              </>
            ) : u.status === 'active' ? (
              button('Khóa', () => {
                void lock(u, name)
              })
            ) : (
              button('Mở khóa', () =>
                act(async () => {
                  await post(u, 'unlock')
                  toast(`Đã mở khóa ${name}.`)
                })
              )
            )}
          </div>
        )}
      </li>
    )
  }

  return (
    <div className='mx-auto w-full max-w-[960px]'>
      <Page title='Quản trị'>
        <p className='text-muted-foreground'>
          Bạn chỉ thấy thông tin tài khoản, không thấy phòng hay khách thuê của người khác.
        </p>
        <ErrorBox message={error} />
        <p
          className='rounded-lg bg-amber-100 p-3 text-sm font-medium text-amber-900 empty:hidden dark:bg-amber-950 dark:text-amber-200'
          role='status'
        >
          {unsent}
        </p>
        <Load query={query}>
          {(users) => (
            <Card className='gap-0 py-2'>
              <CardContent className='px-4 md:px-6'>
                {GROUPS.map(({ status, title, empty }) => {
                  const list = users.filter((u) => u.status === status)
                  return (
                    <section key={status} aria-labelledby={`group-${status}`} className='pt-4'>
                      <h2 id={`group-${status}`} className='mb-1.5 flex items-center gap-2 text-lg font-semibold'>
                        {title}
                        {status === 'pending' && list.length > 0 && <Count n={list.length} />}
                      </h2>
                      {list.length ? (
                        <ul>{list.map(row)}</ul>
                      ) : (
                        <p className='border-t py-3.5 text-sm text-muted-foreground'>{empty}</p>
                      )}
                    </section>
                  )
                })}
              </CardContent>
            </Card>
          )}
        </Load>
      </Page>
    </div>
  )
}

// Amber: red is kept for money still owed.
export function Count({ n }: { n: number }) {
  return <span className='count rounded-full bg-amber-200 px-2.5 text-sm font-semibold text-[#5b3a00]'>{n}</span>
}
