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

export function ForgotPassword({ go }: { go: Go }) {
  const input = useRef<HTMLInputElement>(null)
  const [email, setEmail] = useState('')
  const { busy, error, at, send } = useSend()

  useEffect(() => {
    input.current?.focus()
  }, [])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    void send(async () => {
      await api('POST', '/auth/forgot', { email: email.trim() }, { anonymous: true })
      go({ name: 'code', email: email.trim() })
    })
  }

  return (
    <form className='grid gap-4.5' onSubmit={submit}>
      <Head title='Quên mật khẩu' lead='Nhập email của tài khoản. Bạn sẽ nhận mã 6 số để đặt mật khẩu mới.' />
      <Body>
        <AuthField
          id='email'
          ref={input}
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
        <ErrorBox message={at('Email') ? '' : (error?.message ?? '')} />
        <div className='grid justify-items-center gap-1'>
          <Button type='submit' disabled={busy} className={PRIMARY}>
            Gửi mã
          </Button>
          <LinkButton onClick={() => go({ name: 'login' })}>Quay lại đăng nhập</LinkButton>
        </div>
      </Body>
    </form>
  )
}

export function NewPassword({ email, go }: { email: string; go: Go }) {
  const input = useRef<HTMLInputElement>(null)
  const [code, setCode] = useState('')
  const [password, setPassword] = useState('')
  const { busy, error, at, send, clear } = useSend()

  useEffect(() => {
    input.current?.focus()
  }, [])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    void send(async () => {
      await api('POST', '/auth/reset', { email, code, password }, { anonymous: true })
      go({ name: 'login', note: 'Đã đổi mật khẩu. Hãy đăng nhập bằng mật khẩu mới.' })
    })
  }
  const codeError = at('Mã')
  const passError = at('Mật khẩu')

  return (
    <form className='grid gap-4.5' onSubmit={submit}>
      <Head title='Đặt mật khẩu mới' lead='Nếu email này có tài khoản, mã đã được gửi. Mã dùng được trong 10 phút.' />
      <Body>
        <UsernameForManager email={email} />
        <CodeField id='code' ref={input} value={code} onChange={setCode} error={codeError} />
        <AuthField
          id='new-password'
          label='Mật khẩu mới'
          type='password'
          autoComplete='new-password'
          minLength={8}
          maxLength={128}
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={passError}
          hint={SHORT_HINT}
        />
        <ErrorBox message={codeError || passError ? '' : (error?.message ?? '')} />
        <div className='grid gap-1'>
          <Button type='submit' disabled={busy} className={PRIMARY}>
            Lưu mật khẩu mới
          </Button>
          <Resend
            path='/auth/forgot'
            email={email}
            sent
            after={() => {
              clear()
              setCode('')
              input.current?.focus()
            }}
          />
        </div>
      </Body>
    </form>
  )
}
