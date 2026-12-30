import {
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type InputHTMLAttributes,
  type ReactNode,
  type Ref
} from 'react'
import { Icon } from '@/lib/icons'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { ApiError } from '@/lib/api'
import { cn } from '@/lib/utils'
import { formatDate, formatInt, formatMoney, MAX_MONEY, parseWhole, spellDate, today } from '@/lib/calc'

// Native select, styled like the shadcn Input (labels, optgroups and keyboard work as before).
export const selectClass =
  'h-10 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 dark:bg-input/30 dark:[&>*]:bg-popover'

export const DATE_HINT = 'Để trống nếu không nhớ.'
export const PASSWORD_HINT = 'Từ 8 ký tự. Tránh mật khẩu phổ biến, ký tự lặp, dãy liền nhau và tên đăng nhập.'

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className='field grid content-start gap-1.5 text-sm'>
      <span className='field-label font-medium'>{label}</span>
      {children}
      {hint && <span className='hint text-xs text-muted-foreground'>{hint}</span>}
    </label>
  )
}

type InputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'defaultValue' | 'onChange' | 'max'>

// Not type=number: there "15.000" silently means 15. Shows thousands dots once the user leaves the field.
// value: a number (shown with dots) or the text as it was typed. It is only the start: the input keeps its own text,
// and onChange hands it out.
export function NumberInput({
  value,
  max,
  onChange,
  ...rest
}: InputProps & { name: string; value: number | string; max: number; onChange?: (text: string) => void }) {
  const [text, setText] = useState(typeof value === 'number' ? formatInt(value) : value)
  const set = (t: string) => {
    setText(t)
    onChange?.(t)
  }
  return (
    <Input
      type='text'
      inputMode='numeric'
      autoComplete='off'
      required
      {...rest}
      className={cn('tabular-nums', rest.className)}
      value={text}
      onChange={(e) => {
        e.currentTarget.setCustomValidity(
          e.currentTarget.value.trim() && parseWhole(e.currentTarget.value, max) == null
            ? `Nhập số nguyên từ 0 đến ${formatInt(max)}, ví dụ 15000 hoặc 15.000.`
            : ''
        )
        set(e.currentTarget.value)
      }}
      onBlur={() => {
        const n = parseWhole(text, max)
        if (n != null) set(formatInt(n))
      }}
    />
  )
}

// The amount with its dots while it is still being typed. Outside the Field, so it is not part of the field's name.
export function Grouped({ text }: { text: string }) {
  const n = parseWhole(text, MAX_MONEY)
  return (
    <p aria-hidden='true' className='text-sm text-muted-foreground tabular-nums empty:hidden'>
      {n != null && n >= 1000 ? formatMoney(n) : ''}
    </p>
  )
}

// Why the browser refuses a date, in Vietnamese (its own words come in the browser's language).
const dateProblem = ({ validity, min, max }: HTMLInputElement) =>
  validity.badInput
    ? 'Ngày không hợp lệ.'
    : validity.rangeUnderflow
      ? `Chọn ngày từ ${formatDate(min)} trở đi.`
      : validity.rangeOverflow
        ? `Chọn ngày không sau ${formatDate(max)}.`
        : ''

// Optional date, never in the future unless max says otherwise (the server refuses it too).
export function DateInput({
  ref,
  onInput,
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { ref?: Ref<HTMLInputElement> }) {
  const input = useRef<HTMLInputElement>(null)
  useImperativeHandle(ref, () => input.current!, [])
  // A custom message keeps the field invalid: it goes with every redraw (the value or a limit may have changed) and keystroke.
  useLayoutEffect(() => input.current?.setCustomValidity(''))
  return (
    <Input
      type='date'
      min='2000-01-01'
      max={today()}
      {...rest}
      ref={input}
      onInput={(e) => {
        e.currentTarget.setCustomValidity('')
        onInput?.(e)
      }}
      onInvalid={(e) => {
        e.currentTarget.setCustomValidity('')
        e.currentTarget.setCustomValidity(dateProblem(e.currentTarget))
      }}
    />
  )
}

// The date in words under its input: an English browser shows month/day, which is easy to misread.
export function DateField({
  label,
  value,
  onChange,
  hint = DATE_HINT
}: {
  label: string
  value: string
  onChange: (value: string) => void
  hint?: string // '' for a date that cannot be left empty
}) {
  return (
    <Field label={label} hint={hint}>
      <DateInput value={value} onChange={(e) => onChange(e.target.value)} />
      <span className='picked text-xs text-muted-foreground'>{spellDate(value)}</span>
    </Field>
  )
}

// A reading as typed (not type=number, see NumberInput); the page keeps the text (controlled: value + onChange).
export function ReadingInput({
  label,
  ...rest
}: Omit<InputHTMLAttributes<HTMLInputElement>, 'defaultValue' | 'max'> & {
  name: string
  label: string
  value: string
}) {
  return (
    <Input
      type='text'
      inputMode='numeric'
      autoComplete='off'
      placeholder='Số mới'
      enterKeyHint='next'
      aria-label={label}
      {...rest}
      className={cn('h-11 text-right text-lg font-semibold tabular-nums', rest.className)}
    />
  )
}

// children: the ReadingInput.
export function Meter({
  kind,
  unit,
  old,
  children
}: {
  kind: 'Điện' | 'Nước'
  unit: string
  old: number
  children: ReactNode
}) {
  return (
    <div className='meter grid min-w-0 gap-1'>
      <span className='meter-label inline-flex items-center gap-1.5 text-sm font-medium'>
        <Icon name={kind === 'Điện' ? 'bolt' : 'drop'} size={16} />
        {`${kind} (${unit})`}
      </span>
      <span className='meter-old num text-xs text-muted-foreground tabular-nums'>{`Số cũ ${formatInt(old)}`}</span>
      {children}
    </div>
  )
}

export const UsageNote = ({ text }: { text: string | undefined }) => (
  <p role='status' className='text-sm text-amber-800 empty:hidden dark:text-amber-300'>
    {text}
  </p>
)

export const ErrorBox = ({ message, id }: { message: string; id?: string }) => (
  <p id={id} className='error w-fit rounded-sm bg-card text-sm font-medium text-destructive empty:hidden' role='alert'>
    {message}
  </p>
)

// Under the ErrorBox of a form whose record changed elsewhere. The typed text stays until this is pressed; onReload
// refetches and opens the form again.
export function StaleReload({ show, onReload }: { show: boolean; onReload: () => Promise<void> }) {
  if (!show) return null
  return (
    <Button
      type='button'
      variant='outline'
      className='h-11 justify-self-start'
      onClick={() => {
        onReload()
      }}
    >
      Tải lại
    </Button>
  )
}

// Runs fn with `busy` set (disable the button) and the error text in `error` (show it in an ErrorBox).
// `stale`: the server refused because the record was changed elsewhere (show StaleReload).
export function useAction() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [stale, setStale] = useState(false)
  const run = async <T,>(fn: () => Promise<T>) => {
    setError('')
    setBusy(true)
    try {
      const done = await fn()
      setStale(false)
      return done
    } catch (e) {
      setError((e as Error).message)
      // stays through a reload that fails: the form is still the old one
      if (e instanceof ApiError && e.code === 'stale') setStale(true)
    } finally {
      setBusy(false)
    }
  }
  return { busy, error, stale, run }
}
