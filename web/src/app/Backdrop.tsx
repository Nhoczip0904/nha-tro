import { cn } from '@/lib/utils'
import { useScene } from './scene'

// Decor: a canal in Đồng Tháp by day, the same place at night in dark mode. Whole and pale on the picker; on working
// pages a low strip along the bottom of the window that fades upwards. One element for both, so changing page never
// draws it anew, and an <img> decoded in step: a CSS background is painted some frames after the page over it.
// A fixed layer, not `background-attachment: fixed`, which stutters on phones; svh so it never resizes when the
// phone's address bar folds.
// `auth` (signed out): the picture as it is; on a narrow screen a strip on top that scrolls away, --strip high.
export const Backdrop = ({ whole, auth }: { whole?: boolean; auth?: boolean }) => (
  <img
    src={useScene()}
    alt=''
    aria-hidden='true'
    decoding='sync'
    className={cn(
      'scene pointer-events-none inset-x-0 -z-10 w-full max-w-none object-cover object-bottom print:hidden',
      auth
        ? 'absolute top-0 h-(--strip) min-[801px]:fixed min-[801px]:h-full'
        : ['fixed bottom-0', whole ? 'h-full opacity-60 dark:opacity-70' : 'scene-page h-[60svh]']
    )}
  />
)
