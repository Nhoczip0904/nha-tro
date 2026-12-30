import { useEffect, useRef, type ReactNode } from 'react'
import type { UseQueryResult } from '@tanstack/react-query'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { Skeleton } from '@/components/ui/skeleton'
import { ErrorBox } from './forms'

// Stale answers: every screen reads its data with useQuery, and the queryKey holds everything the answer depends on
// (month, room id, ...), e.g. useQuery({ queryKey: ['invoices', month], queryFn }). A reply for an old key is only
// cached under that key, never shown for the newer one, so a slow old reply cannot replace the screen.
//
// Shows "loading" until the first data, the error with "Thử lại" on failure, else children(data). While the same key
// refetches (after saving something) the old data stays, so the screen does not flash.
// After each answer focus goes to `focus` (a selector inside) or else the page heading, unless the user is typing in
// one of its fields (inputs with data-k), which keep their place.
export function Load<T>({
  query,
  className,
  focus,
  children
}: {
  query: UseQueryResult<T>
  className?: string
  focus?: string
  children: (data: T) => ReactNode
}) {
  const body = useRef<HTMLDivElement>(null)
  const { data, error, isError, isFetching, dataUpdatedAt } = query

  useEffect(() => {
    const el = body.current
    if (!focus || !el || !dataUpdatedAt) return
    const active = document.activeElement
    if (active && el.contains(active) && active.matches('input[data-k]')) return
    ;(el.querySelector<HTMLElement>(focus) ?? el.parentElement?.querySelector<HTMLElement>('h1'))?.focus()
  }, [focus, dataUpdatedAt])

  return (
    // Content fades and rises in once, when the first answer arrives (a refetch keeps the class, so nothing replays).
    <div
      className={cn(
        className,
        data !== undefined &&
          'motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-2 motion-safe:duration-300 motion-safe:ease-out'
      )}
      ref={body}
    >
      {isError && !isFetching ? (
        <>
          <ErrorBox message={error.message} />
          <Button variant='outline' type='button' onClick={() => query.refetch()}>
            Thử lại
          </Button>
        </>
      ) : data === undefined ? (
        // The skeleton waits 200 ms and fades in: a fast answer never flashes it.
        <div
          className='grid gap-3 motion-safe:animate-in motion-safe:fade-in motion-safe:fill-mode-backwards motion-safe:duration-300 motion-safe:[animation-delay:200ms]'
          role='status'
          aria-busy='true'
        >
          <span className='sr-only'>Đang tải…</span>
          <Skeleton className='h-24 w-full rounded-xl' />
          <Skeleton className='h-16 w-full rounded-xl' />
          <Skeleton className='h-16 w-2/3 rounded-xl' />
        </div>
      ) : (
        children(data)
      )}
    </div>
  )
}
