import type { ReactNode } from 'react'
import { Icon, type IconName } from '@/lib/icons'
import { Badge } from '@/components/ui/badge'
import { cn } from '@/lib/utils'

export type StatusKind = 'owe' | 'paid' | 'todo' | 'closing' | 'vacant' | 'none'

// Calm scheme: only "owe" is a solid fill; everything else is an outline so the eye lands on what needs doing.
const LOOK: Record<StatusKind, { text: string; cls: string }> = {
  owe: { text: 'Chưa thu', cls: 'border-transparent bg-owe text-owe-foreground' },
  paid: {
    text: 'Đã thu',
    cls: 'border-brand-700 bg-transparent text-brand-700 dark:border-brand-400 dark:text-brand-300'
  },
  todo: {
    text: 'Chưa nhập số',
    cls: 'border-amber-500 bg-amber-50 text-amber-900 dark:border-amber-500/70 dark:bg-amber-950/40 dark:text-amber-100'
  },
  closing: {
    text: 'Trả phòng',
    cls: 'border-violet-600 bg-transparent text-violet-700 dark:border-violet-400 dark:text-violet-300'
  },
  vacant: {
    text: 'Phòng trống',
    cls: 'border-dashed border-zinc-300 bg-transparent text-zinc-600 dark:border-zinc-600 dark:text-zinc-400'
  },
  // has a tenant, nothing to bill this month
  none: {
    text: 'Không cần lập',
    cls: 'border-zinc-200 bg-zinc-50 text-zinc-600 dark:border-zinc-700 dark:bg-zinc-900 dark:text-zinc-400'
  }
}

// The one source of the status words, for legends, filters and screen readers.
export const STATUS_TEXT = Object.fromEntries(Object.entries(LOOK).map(([k, v]) => [k, v.text])) as Record<
  StatusKind,
  string
>

// Room tiles on the map: a thick coloured band along the bottom marks what still needs doing (no yellow, owner pick).
const PLAIN = 'border-zinc-200 bg-white text-zinc-900 dark:border-zinc-700 dark:bg-zinc-800/60 dark:text-zinc-100'
export const TILE: Record<StatusKind, string> = {
  owe: `${PLAIN} border-b-4 border-b-owe dark:border-b-owe`,
  todo: `${PLAIN} border-b-4 border-b-[#5B8FD6] dark:border-b-[#6FA6EE]`,
  paid: 'border-zinc-200 bg-muted text-muted-foreground dark:border-zinc-700', // quiet: nothing left to do
  closing: `${PLAIN} border-b-4 border-b-violet-500 dark:border-b-violet-400`,
  none: `${PLAIN} border-b-4 border-b-zinc-300 text-zinc-500 dark:border-b-zinc-600 dark:text-zinc-400`,
  vacant: 'border-dashed border-zinc-300 bg-card text-zinc-400 dark:border-zinc-600 dark:text-zinc-500'
}

// A room still to bill whose readings are saved: a whole green border instead of the band.
export const NOTED_TEXT = 'Đã ghi số'
export const TILE_NOTED = `${PLAIN} border-brand-700 dark:border-brand-400`
export const tileClass = (r: { state: StatusKind; noted?: boolean }) =>
  r.noted && r.state === 'todo' ? TILE_NOTED : TILE[r.state]

// A room / invoice state as a pill. Text defaults to the Vietnamese label of the kind; children or `text` override it.
export function StatusBadge({
  kind,
  text,
  icon,
  className,
  children
}: {
  kind: StatusKind
  text?: string
  icon?: IconName
  className?: string
  children?: ReactNode
}) {
  const look = LOOK[kind]
  return (
    <Badge className={cn('h-6 px-2.5 text-xs font-semibold', look.cls, className)} data-kind={kind}>
      {icon && <Icon name={icon} size={14} />}
      {children ?? text ?? look.text}
    </Badge>
  )
}
