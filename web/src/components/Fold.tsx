import { useState, type ReactNode } from 'react'

// `opened`: the Set of open ids, kept by the page, so a redraw keeps them open.
type Opened = Set<string | number>

export function Fold({
  id,
  opened,
  head,
  onToggle,
  children
}: {
  id: string | number
  opened: Opened
  head: ReactNode
  onToggle?: (open: boolean) => void
  children?: ReactNode
}) {
  const [initial] = useState(() => opened.has(id)) // the browser owns `open` after that
  return (
    <details
      className='group rounded-xl border bg-card'
      open={initial}
      onToggle={(e) => {
        if (e.currentTarget.open) opened.add(id)
        else opened.delete(id)
        onToggle?.(e.currentTarget.open)
      }}
    >
      <summary data-k={`row-${id}`} className='flex min-h-12 cursor-pointer list-none items-center gap-3 px-4 py-2'>
        {head}
      </summary>
      <div className='fold-body border-t px-4 py-3'>{children}</div>
    </details>
  )
}
