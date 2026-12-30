import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { flushSync } from 'react-dom'
import { useQuery } from '@tanstack/react-query'
import { useSend } from '@/app/auth-ui'
import { useSession } from '@/app/session'
import { ErrorBox, Field, PASSWORD_HINT, useAction } from '@/components/forms'
import { QrCode } from '@/components/QrCode'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { api, ApiError } from '@/lib/api'

// start.ps1 listens here; the dev server's own port is not reachable from a phone.
const PORT = 5287

export function PasswordCard() {
  const { busy, error, run } = useAction()
  const [ok, setOk] = useState('')
  const [refused, setRefused] = useState<{ field: string; message: string }>() // the server's 400, shown at its field
  const errorId = useId()
  const at = (name: string) => (refused?.field === name ? refused.message : '')
  const submit = (ev: FormEvent<HTMLFormElement>) => {
    ev.preventDefault()
    setOk('')
    setRefused(undefined)
    const form = ev.currentTarget
    const data = new FormData(form)
    const next = String(data.get('next'))
    run(async () => {
      if (next !== data.get('again')) throw new Error('Hai lần nhập mật khẩu mới không giống nhau.')
      try {
        await api('POST', '/auth/password', { current: String(data.get('current')), next })
      } catch (e) {
        if (!(e instanceof ApiError) || e.status !== 400) throw e
        const field = e.message.startsWith('Mật khẩu hiện tại') ? 'current' : 'next'
        return setRefused({ field, message: e.message })
      }
      form.reset()
      setOk('Đã đổi mật khẩu. Các thiết bị khác đã bị đăng xuất.')
    })
  }
  const input = (name: string, autoComplete: string) => (
    <Input
      name={name}
      type='password'
      autoComplete={autoComplete}
      required
      minLength={autoComplete === 'new-password' ? 8 : undefined}
      maxLength={128}
      className='h-11'
      aria-invalid={!!at(name)}
      aria-describedby={at(name) ? errorId : undefined}
    />
  )
  return (
    <Card>
      <form
        className='grid gap-6'
        onInput={() => {
          setOk('')
          setRefused(undefined)
        }}
        onSubmit={submit}
      >
        <CardHeader>
          <CardTitle className='text-lg'>Đổi mật khẩu</CardTitle>
        </CardHeader>
        <CardContent className='grid gap-4'>
          <div className='grid gap-1.5'>
            <Field label='Mật khẩu hiện tại'>{input('current', 'current-password')}</Field>
            {at('current') && <ErrorBox id={errorId} message={at('current')} />}
          </div>
          <div className='grid gap-1.5'>
            <Field label='Mật khẩu mới' hint={PASSWORD_HINT}>
              {input('next', 'new-password')}
            </Field>
            {at('next') && <ErrorBox id={errorId} message={at('next')} />}
          </div>
          <Field label='Nhập lại mật khẩu mới'>{input('again', 'new-password')}</Field>
          <p className='text-sm text-muted-foreground'>Nên đổi mật khẩu ngay trên máy tính.</p>
          <ErrorBox message={error} />
          <p className='ok text-sm font-medium text-brand-700 empty:hidden dark:text-primary' role='status'>
            {ok}
          </p>
          <div>
            <Button type='submit' className='h-11' disabled={busy}>
              Đổi mật khẩu
            </Button>
          </div>
        </CardContent>
      </form>
    </Card>
  )
}

// Add or change the address: password, then the code sent to that address.
export function EmailCard() {
  const present = useSession((s) => (s.session.kind === 'in' ? s.session.user.email : null))
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [sent, setSent] = useState(false)
  const [ok, setOk] = useState('')
  const codeInput = useRef<HTMLInputElement>(null)
  const emailInput = useRef<HTMLInputElement>(null)
  const errorId = useId()
  const { busy, error, at, send, clear } = useSend()

  useEffect(() => {
    if (sent) codeInput.current?.focus()
  }, [sent])

  const submit = (ev: FormEvent) => {
    ev.preventDefault()
    setOk('')
    void send(async () => {
      if (!sent) {
        await api('POST', '/auth/email', { email: email.trim(), password })
        setPassword('')
        return setSent(true)
      }
      await api('POST', '/auth/email/confirm', { code })
      await useSession.getState().boot(true) // the address the server saved, not the one typed last
      setEmail('')
      setCode('')
      setSent(false)
      setOk('Đã lưu email.')
    })
  }
  const field = (label: string, opening: string, input: React.ComponentProps<typeof Input>) => (
    <div className='grid gap-1.5'>
      <Field label={label}>
        <Input
          required
          {...input}
          className='h-11'
          aria-invalid={!!at(opening)}
          aria-describedby={at(opening) ? errorId : undefined}
        />
      </Field>
      {at(opening) && <ErrorBox id={errorId} message={at(opening)} />}
    </div>
  )
  const placed = sent ? at('Mã') : at('Email') || at('Mật khẩu')

  return (
    <Card>
      <form className='grid gap-6' onSubmit={submit}>
        <CardHeader>
          <CardTitle className='text-lg'>Email</CardTitle>
        </CardHeader>
        <CardContent className='grid gap-4'>
          <p className='text-sm text-muted-foreground [overflow-wrap:anywhere]'>
            {present ? (
              <>
                Đang dùng: <span className='font-medium text-foreground'>{present}</span>
              </>
            ) : (
              'Chưa có email.'
            )}
          </p>
          {sent ? (
            <>
              <p className='text-sm'>Nhập mã 6 số vừa gửi tới địa chỉ mới. Mã dùng được trong 10 phút.</p>
              {field('Mã 6 số', 'Mã', {
                ref: codeInput,
                inputMode: 'numeric',
                autoComplete: 'one-time-code',
                minLength: 6,
                value: code,
                onChange: (e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))
              })}
            </>
          ) : (
            <>
              {field('Email mới', 'Email', {
                ref: emailInput,
                type: 'email',
                autoComplete: 'email',
                maxLength: 254,
                value: email,
                onChange: (e) => setEmail(e.target.value)
              })}
              {field('Mật khẩu đang dùng', 'Mật khẩu', {
                type: 'password',
                autoComplete: 'current-password',
                maxLength: 128,
                value: password,
                onChange: (e) => setPassword(e.target.value)
              })}
            </>
          )}
          <ErrorBox message={placed ? '' : (error?.message ?? '')} />
          <p className='ok text-sm font-medium text-brand-700 empty:hidden dark:text-primary' role='status'>
            {ok}
          </p>
          <div className='flex flex-wrap gap-2'>
            <Button type='submit' className='h-11' disabled={busy}>
              {sent ? 'Xác nhận email' : 'Gửi mã'}
            </Button>
            {sent && (
              <Button
                type='button'
                variant='outline'
                className='h-11'
                onClick={() => {
                  clear()
                  setCode('')
                  flushSync(() => setSent(false))
                  emailInput.current?.focus()
                }}
              >
                Nhập lại địa chỉ
              </Button>
            )}
          </div>
        </CardContent>
      </form>
    </Card>
  )
}

export function PhoneCard() {
  const query = useQuery({
    queryKey: ['settings-phone'],
    queryFn: () => api<{ open: boolean; addresses: string[] } | null>('GET', '/settings/phone')
  })
  const open = query.data?.open
  const addresses = open ? query.data?.addresses : undefined
  return (
    <Card>
      <CardHeader>
        <CardTitle className='text-lg'>Mở trên điện thoại</CardTitle>
      </CardHeader>
      <CardContent className='grid gap-4 text-sm'>
        <ul className='grid list-disc gap-1 pl-5 text-muted-foreground'>
          <li>Điện thoại và máy tính dùng cùng một wifi; máy tính phải đang bật và đang chạy web.</li>
          <li>Kết nối không mã hóa. Người khác trên cùng wifi có thể đọc được mật khẩu và CCCD của người thuê.</li>
        </ul>
        {open === false && (
          <p className='[overflow-wrap:anywhere]'>
            Chưa mở cho điện thoại. Trên máy tính, chạy <code>mo-cho-dien-thoai.ps1</code> bằng quyền quản trị (xem
            README), rồi tắt web và chạy lại <code>start.ps1</code>.
          </p>
        )}
        {query.isError && <ErrorBox message={`Không tải được địa chỉ. ${query.error.message}`} />}
        {addresses?.length === 0 && <p>Chưa thấy địa chỉ mạng. Hãy kiểm tra máy tính đã vào wifi chưa.</p>}
        {addresses?.map((ip) => {
          const url = `http://${ip}:${PORT}`
          return (
            <div className='flex flex-wrap items-center gap-4 border-t pt-4' key={ip}>
              <div className='shrink-0 rounded-md border bg-white p-2'>
                <QrCode size={128} label={`QR mở ${url}`} value={url} />
              </div>
              <p className='min-w-0 font-medium select-all [overflow-wrap:anywhere]'>{url}</p>
            </div>
          )
        })}
        {!!addresses && addresses.length > 1 && (
          <p className='text-muted-foreground'>Có nhiều địa chỉ: thử lần lượt, dùng cái điện thoại mở được.</p>
        )}
      </CardContent>
    </Card>
  )
}
