import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { api, ApiError } from '@/lib/api'
import { ErrorBox } from '@/components/forms'
import { Button } from '@/components/ui/button'
import { CardContent, CardHeader } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Icon } from '@/lib/icons'
import { cn } from '@/lib/utils'

// The pieces the signed-out screens share. Sizes and colours of the approved mockup; `.auth` in globals.css has the rest.
const BOX = 'h-12 rounded-[10px] md:text-base dark:bg-transparent'
export const PRIMARY = 'h-12 w-full rounded-[10px] text-base font-semibold'
export const SHORT_HINT = 'Ít nhất 8 ký tự.'

// The heading of a screen: names the window and, when `focus`, takes the focus (a screen without fields).
export function Head({ title, lead, focus }: { title: string; lead?: ReactNode; focus?: boolean }) {
  const h1 = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    document.title = `${title} · Nhà trọ`
    if (focus) h1.current?.focus()
    return () => {
      document.title = 'Nhà trọ'
    }
  }, [title, focus])
  return (
    <CardHeader className='block px-5 min-[801px]:px-9'>
      <p className='flex items-center gap-2 text-lg font-bold text-brand-700 dark:text-primary'>
        <Icon name='home' size={22} />
        Nhà trọ
      </p>
      <h1
        ref={h1}
        tabIndex={-1}
        className='mt-3.5 text-[26px] leading-tight font-bold text-balance outline-none min-[801px]:text-[30px]'
      >
        {title}
      </h1>
      {lead && <p className='mt-1.5 text-muted-foreground'>{lead}</p>}
    </CardHeader>
  )
}

export function Body({ children, className }: { children: ReactNode; className?: string }) {
  return <CardContent className={cn('grid gap-4 px-5 min-[801px]:px-9', className)}>{children}</CardContent>
}

type AuthFieldProps = ComponentProps<'input'> & { id: string; label: string; error?: string; hint?: string }

export function AuthField({ label, error, hint, className, ...input }: AuthFieldProps) {
  const errorId = `${input.id}-error`
  const hintId = `${input.id}-hint`
  const described = [error && errorId, hint && hintId, input['aria-describedby']].filter(Boolean).join(' ')
  return (
    <div className='grid gap-1.5'>
      <Label htmlFor={input.id} className='text-[15px] font-semibold'>
        {label}
      </Label>
      <Input
        name={input.id}
        required
        {...input}
        className={cn(BOX, className)}
        aria-invalid={!!error}
        aria-describedby={described || undefined}
      />
      {error && <ErrorBox id={errorId} message={error} />}
      {hint && (
        <span id={hintId} className='text-sm text-muted-foreground'>
          {hint}
        </span>
      )}
    </div>
  )
}

// Six digits. No maxLength: it would cut a pasted "123 456" short before the spaces are dropped.
export function CodeField({
  value,
  onChange,
  ...rest
}: Omit<AuthFieldProps, 'label' | 'value' | 'onChange'> & { value: string; onChange: (code: string) => void }) {
  return (
    <AuthField
      label='Mã 6 số'
      inputMode='numeric'
      autoComplete='one-time-code'
      minLength={6}
      {...rest}
      className='text-center text-2xl font-semibold tracking-[.5em] tabular-nums md:text-2xl'
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
    />
  )
}

export function LinkButton({ className, ...props }: ComponentProps<typeof Button>) {
  return (
    <Button
      type='button'
      variant='link'
      className={cn(
        'h-auto min-h-11 px-1 text-[15px] font-semibold text-brand-700 underline underline-offset-3 dark:text-primary',
        className
      )}
      {...props}
    />
  )
}

// The password manager needs to know whose password is being typed, on a screen that does not show the address.
export function UsernameForManager({ email }: { email: string }) {
  return (
    <input
      className='sr-only'
      type='email'
      name='username'
      autoComplete='username'
      value={email}
      readOnly
      tabIndex={-1}
      aria-hidden='true'
    />
  )
}

// The server's 60 s start once the mail is out, which can take 15 s; a request before that is dropped without a word.
const RESEND_MS = 75_000

// Seconds left since the last start(); 0 = ready. Counted from the clock: a background tab slows timers.
function useCountdown(running: boolean) {
  const [until, setUntil] = useState(() => (running ? Date.now() + RESEND_MS : 0))
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!until) return
    const tick = setInterval(() => {
      setNow(Date.now())
      if (Date.now() >= until) clearInterval(tick)
    }, 1000)
    return () => clearInterval(tick)
  }, [until])
  return {
    left: Math.max(0, Math.ceil((until - now) / 1000)),
    start: () => {
      setNow(Date.now())
      setUntil(Date.now() + RESEND_MS)
    }
  }
}

// "Gửi lại mã", off for a while after each mail. The seconds are seen, not read out: not part of the button's name.
export function Resend({
  path,
  email,
  sent,
  disabled,
  after
}: {
  path: string
  email: string
  sent: boolean
  disabled?: boolean
  after: () => void
}) {
  const { left, start } = useCountdown(sent)
  const { busy, error, send } = useSend()
  const [note, setNote] = useState('')
  return (
    <div className='grid justify-items-center'>
      <LinkButton
        // waiting: plain grey at full strength, the seconds must stay readable
        className='disabled:text-muted-foreground disabled:no-underline disabled:opacity-100 dark:disabled:text-muted-foreground'
        disabled={disabled || busy || left > 0}
        onClick={() => {
          setNote('')
          void send(async () => {
            await api('POST', path, { email }, { anonymous: true })
            start()
            setNote('Đã gửi. Hãy xem hộp thư.')
            after()
          })
        }}
      >
        {/* one box: the button's flex gap would split the line */}
        <span>
          Gửi lại mã
          {left > 0 && <span aria-hidden='true'> ({left} giây)</span>}
        </span>
      </LinkButton>
      <p className='text-sm text-muted-foreground empty:hidden' role='status'>
        {note}
      </p>
      <ErrorBox message={error?.message ?? ''} />
    </div>
  )
}

// One request at a time; the refusal is kept whole (status and code decide where it shows).
export function useSend() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<ApiError>()
  const send = async (fn: () => Promise<unknown>) => {
    setError(undefined)
    setBusy(true)
    try {
      await fn()
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError((e as Error).message, 0))
    } finally {
      setBusy(false)
    }
  }
  // a bad field (400) whose message opens with these words: the server names the field that way
  const at = (opening: string) => (error?.status === 400 && error.message.startsWith(opening) ? error.message : '')
  return { busy, error, at, send, clear: () => setError(undefined) }
}
