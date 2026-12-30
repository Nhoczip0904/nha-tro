import { useSyncExternalStore } from 'react'

// Phone screens get cards where desktop gets a table; only one of them is in the page.
export const PHONE = '(max-width: 767px)'

export const useMedia = (query: string) =>
  useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia?.(query)
      mq?.addEventListener?.('change', cb)
      return () => mq?.removeEventListener?.('change', cb)
    },
    () => window.matchMedia?.(query).matches ?? false,
    () => false
  )

export const usePhone = () => useMedia(PHONE)
