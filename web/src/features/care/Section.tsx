import type { ReactNode, Ref } from 'react'

// Puts the focus back once the form that had it is gone.
export const focusSoon = (key: string) =>
  setTimeout(() => document.querySelector<HTMLElement>(`[data-k="${key}"]`)?.focus())

// The same, unless the owner is busy somewhere else on the page.
export const focusIfLost = (key: string) =>
  setTimeout(() => {
    if (document.activeElement === document.body) document.querySelector<HTMLElement>(`[data-k="${key}"]`)?.focus()
  })

// One part of a room's details: a heading that can take focus, a note and an action beside it.
export const Section = ({
  title,
  room,
  heading,
  note,
  action,
  children
}: {
  title: string
  room: string // said by screen readers: every row has the same headings
  heading?: Ref<HTMLHeadingElement>
  note?: string
  action?: ReactNode
  children: ReactNode
}) => (
  <section className='grid min-w-0 content-start gap-2'>
    <div className='flex min-h-11 flex-wrap items-center justify-between gap-x-3'>
      <div className='flex flex-wrap items-baseline gap-x-2'>
        <h4
          ref={heading}
          tabIndex={-1}
          className='rounded-sm text-base font-bold outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50'
        >
          {title}
          <span className='sr-only'>{` phòng ${room}`}</span>
        </h4>
        {note && <span className='text-sm text-muted-foreground'>{note}</span>}
      </div>
      {action}
    </div>
    {children}
  </section>
)
