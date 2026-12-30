import { toast as sonner } from 'sonner'
import { Toaster } from '@/components/ui/sonner'
import { usePhone } from './media'

// A short message that goes away by itself. For results, not for errors. action: e.g. { label: 'Hoàn tác', onClick }.
export function toast(text: string, opts?: { action?: { label: string; onClick: () => void } }) {
  sonner.success(text, { duration: 5000, action: opts?.action })
}

// Sonner's own phone mode stops at 600px, but our bottom menu shows up to 767px (Tailwind md): same offset for both.
const ABOVE_NAV = 'calc(76px + env(safe-area-inset-bottom))'
// Drawn once in the layout. Above the bottom menu on phones.
export function Toast() {
  const withNav = usePhone()
  return (
    <Toaster
      position='bottom-center'
      offset={withNav ? { bottom: ABOVE_NAV } : undefined}
      mobileOffset={{ bottom: ABOVE_NAV }}
    />
  )
}
