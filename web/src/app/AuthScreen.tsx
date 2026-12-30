import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { api } from '@/lib/api'
import { ErrorBox, PASSWORD_HINT } from '@/components/forms'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { Backdrop } from './Backdrop'
import { AuthField, Body, Head, LinkButton, PRIMARY, useSend } from './auth-ui'
import { ForgotPassword, NewPassword } from './ResetPassword'
import { ConfirmEmail, SignUp, Waiting } from './SignUp'
import { announce, useSession } from './session'

export type Screen =
  | { name: 'login'; note?: string }
  | { name: 'reg' }
  | { name: 'mail'; email: string; password: string; sent: boolean }
  | { name: 'wait' }
  | { name: 'forgot' }
  | { name: 'code'; email: string }

export type Go = (screen: Screen) => void

// Sign-in is the history entry underneath; every other screen sits in one entry above it, so Back leads to sign-in.
// Only the screen's name is in history, nothing typed (no URL, no storage): after a reload every entry is sign-in.
function useScreen() {
  const [shown, setShown] = useState<{ screen: Screen; n: number }>({ screen: { name: 'login' }, n: 0 })
  const latest = useRef(shown)
  const show = useCallback((screen: Screen) => {
    latest.current = { screen, n: latest.current.n + 1 }
    setShown(latest.current)
  }, [])
  const above = () => !!(history.state as { auth?: string } | null)?.auth

  useEffect(() => {
    const back = () => {
      const { screen } = latest.current
      if (!above()) show(screen.name === 'login' ? screen : { name: 'login' })
    }
    window.addEventListener('popstate', back)
    return () => window.removeEventListener('popstate', back)
  }, [show])

  // Each screen's `go` is good only while that screen is up: a reply that arrives after the person left moves nobody,
  // and what it carried (a password) is kept nowhere.
  const go: Go = (next) => {
    if (shown.n !== latest.current.n) return
    if (next.name === 'login') {
      show(next)
      if (above()) history.back()
      return
    }
    const state = { ...(history.state as object | null), auth: next.name }
    if (above()) history.replaceState(state, '')
    else history.pushState(state, '')
    show(next)
  }
  return { screen: shown.screen, go }
}

// The signed-out screens. mode: 'setup' (first run) or 'login'. canMail: the server can send codes.
export function AuthScreen({ mode, canMail }: { mode: 'setup' | 'login'; canMail?: boolean }) {
  const { screen, go } = useScreen()
  return (
    <main className='auth flex min-h-dvh flex-col pt-[calc(var(--strip)-1.5rem)] min-[801px]:items-end min-[801px]:justify-center min-[801px]:px-[clamp(32px,9vw,150px)] min-[801px]:py-8'>
      <Card className='mx-auto w-full max-w-[480px] flex-1 gap-4.5 rounded-t-3xl rounded-b-none border-0 pt-6 pb-7 shadow-none min-[801px]:mx-0 min-[801px]:max-w-[440px] min-[801px]:flex-none min-[801px]:rounded-[20px] min-[801px]:py-9 min-[801px]:shadow-[0_24px_60px_-20px_rgb(4_40_36/.45)]'>
        {mode === 'setup' || screen.name === 'login' ? (
          <SignIn
            setup={mode === 'setup'}
            canMail={!!canMail}
            note={screen.name === 'login' ? screen.note : ''}
            go={go}
          />
        ) : screen.name === 'reg' ? (
          <SignUp go={go} />
        ) : screen.name === 'mail' ? (
          <ConfirmEmail email={screen.email} password={screen.password} sent={screen.sent} go={go} />
        ) : screen.name === 'wait' ? (
          <Waiting go={go} />
        ) : screen.name === 'forgot' ? (
          <ForgotPassword go={go} />
        ) : (
          <NewPassword email={screen.email} go={go} />
        )}
      </Card>
      <Backdrop auth />
    </main>
  )
}

function SignIn({ setup, canMail, note, go }: { setup: boolean; canMail: boolean; note?: string; go: Go }) {
  const boot = useSession((s) => s.boot)
  const userRef = useRef<HTMLInputElement>(null)
  const [user, setUser] = useState('')
  const [pass, setPass] = useState('')
  const { busy, error, at, send } = useSend()

  useEffect(() => {
    userRef.current?.focus()
  }, [])

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const username = user.trim()
    void send(async () => {
      try {
        await api('POST', setup ? '/auth/setup' : '/auth/login', { username, password: pass }, { anonymous: true })
      } catch (err) {
        const { status, code } = err as { status?: number; code?: string }
        if (code === 'pending') return go({ name: 'wait' })
        // account already exists: go to sign-in
        if (!(setup && status === 409)) throw err
      }
      // Even if this screen is gone by now: the cookie is set, so the app and the other tabs follow it.
      announce()
      void boot()
    })
  }
  // only setup names the field: a refused sign-in must not say which of the two was wrong
  const fieldError = setup && error?.status === 400
  const userError = fieldError ? at('Tên đăng nhập') : ''
  const passError = fieldError && !userError ? error.message : ''

  return (
    <form className='grid gap-4.5' onSubmit={submit}>
      <Head
        title={setup ? 'Tạo tài khoản' : 'Đăng nhập'}
        lead={
          setup
            ? 'Lần đầu dùng: tạo tài khoản chủ trọ. Bạn sẽ dùng tài khoản này để đăng nhập sau này.'
            : 'Quản lý phòng và tiền trọ của bạn.'
        }
      />
      <Body>
        {/* Described by the focused field below: a live region drawn already filled is often not announced. */}
        <p id='auth-note' className='text-sm font-medium text-brand-700 empty:hidden dark:text-primary'>
          {note}
        </p>
        <AuthField
          id='username'
          ref={userRef}
          aria-describedby={note ? 'auth-note' : undefined}
          label={setup ? 'Tên đăng nhập' : 'Tên đăng nhập hoặc email'}
          autoComplete='username'
          spellCheck={false}
          autoCapitalize='none'
          minLength={3}
          maxLength={setup ? 50 : 254}
          value={user}
          onChange={(e) => setUser(e.target.value)}
          error={userError}
          hint={setup ? 'Từ 3 đến 50 ký tự.' : undefined}
        />
        <AuthField
          id='password'
          label='Mật khẩu'
          type='password'
          minLength={setup ? 8 : 1}
          maxLength={128}
          autoComplete={setup ? 'new-password' : 'current-password'}
          value={pass}
          onChange={(e) => setPass(e.target.value)}
          error={passError}
          hint={setup ? PASSWORD_HINT : undefined}
        />
        <ErrorBox message={userError || passError ? '' : (error?.message ?? '')} />
        <div className='grid justify-items-center gap-1'>
          <Button type='submit' disabled={busy} className={PRIMARY}>
            {setup ? 'Tạo tài khoản' : 'Đăng nhập'}
          </Button>
          {!setup && canMail && <LinkButton onClick={() => go({ name: 'forgot' })}>Quên mật khẩu?</LinkButton>}
          {/* An unconfirmed account gets the ordinary 401 (a stranger must not learn which addresses exist). */}
          {!setup && canMail && error?.status === 401 && (
            <LinkButton
              className='h-auto whitespace-normal font-medium text-balance text-muted-foreground dark:text-muted-foreground'
              onClick={() => go({ name: 'mail', email: user.trim(), password: pass, sent: false })}
            >
              Vừa đăng ký mà chưa xác nhận email? Nhập mã
            </LinkButton>
          )}
        </div>
        {!setup && canMail && (
          <p className='text-center text-[15px]'>
            Chưa có tài khoản? <LinkButton onClick={() => go({ name: 'reg' })}>Đăng ký</LinkButton>
          </p>
        )}
      </Body>
    </form>
  )
}
