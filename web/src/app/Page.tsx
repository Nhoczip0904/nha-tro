import { useEffect, useRef, type ReactNode } from 'react'
import { useRouterState } from '@tanstack/react-router'
import { cn } from '@/lib/utils'

// The colored band at the top of every page: heading (focus target) plus the page's own control (`right`).
// A new screen announces itself (title) and moves focus to the heading, also when only the route params change.
export function Page({
  title,
  right,
  className,
  children
}: {
  title: string
  right?: ReactNode // the page's actions, right of the heading
  className?: string // extra classes on the band, e.g. band-end
  children?: ReactNode
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  const path = useRouterState({ select: (s) => s.location.pathname })
  useEffect(() => {
    document.title = `${title} · Nhà trọ`
    heading.current?.focus({ preventScroll: true })
  }, [title, path])
  return (
    <div className='view grid gap-4 motion-safe:animate-in motion-safe:fade-in motion-safe:duration-300 md:gap-3'>
      <div className={cn('page-head band flex flex-wrap items-center justify-between gap-3', className)}>
        <h1 ref={heading} tabIndex={-1} className='text-2xl font-bold tracking-tight outline-none'>
          {title}
        </h1>
        {right}
      </div>
      {children}
    </div>
  )
}
