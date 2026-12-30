import { useEffect, useRef, useState, type FormEvent } from 'react'
import { api } from '@/lib/api'
import { ErrorBox } from '@/components/forms'
import { Button } from '@/components/ui/button'
import type { Go } from './AuthScreen'
import {
  AuthField,
  Body,
  CodeField,
  Head,
  LinkButton,
  PRIMARY,
  Resend,
  SHORT_HINT,
  UsernameForManager,
  useSend
} from './auth-ui'

const FIELDS = [
  { id: 'fullName', label: 'Họ tên', opening: 'Họ tên', autoComplete: 'name', maxLength: 100 },
  // the address is what the password manager keeps as the user name
  { id: 'email', label: 'Email', opening: 'Email', type: 'email', autoComplete: 'username', maxLength: 254 },
  { id: 'phone', label: 'Số điện thoại', opening: 'Số điện thoại', type: 'tel', autoComplete: 'tel', maxLength: 20 },
  {
    id: 'password',
    label: 'Mật khẩu',
    opening: 'Mật khẩu',
    type: 'password',
    autoComplete: 'new-password',
    minLength: 8,
    maxLength: 128,
    hint: SHORT_HINT
  }
] as const

export function SignUp({ go }: { go: Go }) {
  const first = useRef<HTMLInputElement>(null)
  const [values, setValues] = useState({ fullName: '', email: '', phone: '', password: '' })
  const { busy, error, at, send } = useSend()

  useEffect(() => {
    first.current?.focus()
  }, [])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const body = { ...values, fullName: values.fullName.trim(), email: values.email.trim() }
    void send(async () => {
      await api('POST', '/auth/register', body, { anonymous: true })
      go({ name: 'mail', email: body.email, password: body.password, sent: true })
    })
  }
  const placed = FIELDS.some((f) => at(f.opening))

  return (
    <form className='grid gap-4.5' onSubmit={submit}>
      <Head title='Đăng ký' />
      <Body className='gap-3'>
        {FIELDS.map(({ opening, ...field }, i) => (
          <AuthField
            key={field.id}
            {...field}
            ref={i === 0 ? first : undefined}
            autoCapitalize={field.id === 'fullName' ? 'words' : 'none'}
            spellCheck={false}
            value={values[field.id]}
            onChange={(e) => setValues((v) => ({ ...v, [field.id]: e.target.value }))}
            error={at(opening)}
          />
        ))}
        <ErrorBox message={placed ? '' : (error?.message ?? '')} />
        <Button type='submit' disabled={busy} className={PRIMARY}>
          Đăng ký
        </Button>
        <p className='text-center text-[15px]'>
          Đã có tài khoản? <LinkButton onClick={() => go({ name: 'login' })}>Đăng nhập</LinkButton>
        </p>
      </Body>
    </form>
  )
}

const isEmail = (text: string) => /^\S+@\S+\.\S+$/.test(text)

// sent: a mail has just gone out (after sign-up); from the sign-in screen none has, so resend is ready at once.
// email and password were just typed and are held in memory for this screen only: the server asks for both with the code.
export function ConfirmEmail({
  email: typed,
  password: held,
  sent,
  go
}: {
  email: string
  password: string
  sent: boolean
  go: Go
}) {
  const first = useRef<HTMLInputElement>(null)
  const codeInput = useRef<HTMLInputElement>(null)
  const [email, setEmail] = useState(typed)
  const [password, setPassword] = useState(held)
  const [code, setCode] = useState('')
  const [askEmail] = useState(() => !isEmail(typed)) // decided once: the box must not vanish while being typed in
  const [refused, setRefused] = useState(false)
  const { busy, error, at, send, clear } = useSend()
  // a refusal may be the password (the server answers it like a wrong code): let it be seen and retyped
  const askPassword = !held || refused

  useEffect(() => {
    ;(first.current ?? codeInput.current)?.focus()
  }, [])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    void send(async () => {
      try {
        await api('POST', '/auth/confirm', { email: email.trim(), code, password }, { anonymous: true })
      } catch (err) {
        setRefused(true)
        throw err
      }
      go({ name: 'wait' })
    })
  }

  return (
    <form className='grid gap-4.5' onSubmit={submit}>
      <Head
        title='Xác nhận email'
        lead={
          sent
            ? 'Nhập mã 6 số vừa gửi tới email của bạn. Mã dùng được trong 10 phút.'
            : 'Nhập mã 6 số trong email, hoặc bấm Gửi lại mã. Mã dùng được trong 10 phút.'
        }
      />
      <Body>
        {askEmail ? (
          <AuthField
            id='email'
            ref={first}
            label='Email'
            type='email'
            autoComplete='username'
            autoCapitalize='none'
            spellCheck={false}
            maxLength={254}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={at('Email')}
          />
        ) : (
          askPassword && <UsernameForManager email={email} />
        )}
        <CodeField id='code' ref={codeInput} value={code} onChange={setCode} error={at('Mã')} />
        {askPassword && (
          <AuthField
            id='password'
            label='Mật khẩu'
            type='password'
            autoComplete='current-password'
            maxLength={128}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            error={at('Mật khẩu')}
            hint='Mật khẩu bạn đặt khi đăng ký. Nếu vừa đăng ký lại với mật khẩu khác, đợi 1 phút rồi đăng ký lần nữa.'
          />
        )}
        <ErrorBox message={at('Mã') || at('Email') || at('Mật khẩu') ? '' : (error?.message ?? '')} />
        <div className='grid gap-1'>
          <Button type='submit' disabled={busy} className={PRIMARY}>
            Xác nhận
          </Button>
          <Resend
            path='/auth/resend'
            email={email.trim()}
            disabled={!isEmail(email.trim())}
            sent={sent}
            after={() => {
              clear()
              setCode('')
              codeInput.current?.focus()
            }}
          />
        </div>
      </Body>
    </form>
  )
}

export function Waiting({ go }: { go: Go }) {
  return (
    <div className='grid gap-4.5'>
      <Head
        title='Đang chờ duyệt'
        focus
        lead='Email đã xác nhận. Quản trị viên duyệt xong, bạn sẽ nhận email và đăng nhập được.'
      />
      <Body>
        <Button type='button' variant='outline' className={PRIMARY} onClick={() => go({ name: 'login' })}>
          Về trang đăng nhập
        </Button>
      </Body>
    </div>
  )
}
