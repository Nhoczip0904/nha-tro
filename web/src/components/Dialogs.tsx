import { Fragment, useEffect, useRef, type ReactNode } from 'react'
import { create } from 'zustand'
import { useCommandMenu } from '@/app/command-store'
import { useSession } from '@/app/session'
import { useBranch } from '@/lib/branch-store'
import { useMonth } from '@/lib/month-store'
import { PHONE } from '@/components/media'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Drawer, DrawerContent, DrawerHeader, DrawerTitle } from '@/components/ui/drawer'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'

// The two overlays of the app: the confirm dialog and the side panel (forms, details). They are opened by calling a
// function, from anywhere, and drawn by <Dialogs /> once in the layout. Esc closes them and focus goes back to
// whatever had it when they opened (the button that opened them).
interface Confirm {
  title: string
  body: string
  okText: string
  resolve: (ok: boolean) => void
  opener: Element | null
}
interface Panel {
  id: number
  title: string
  body: ReactNode
  opener: Element | null
  phone: boolean
}
const useOverlay = create<{ confirm: Confirm | null; panel: Panel | null }>(() => ({ confirm: null, panel: null }))

// Resolves true only when the OK button is pressed; Cancel and Esc give false.
export function confirmDialog({ title, body, okText }: { title: string; body: string; okText: string }) {
  return new Promise<boolean>((resolve) => {
    useOverlay.getState().confirm?.resolve(false) // one confirm at a time: the replaced one is answered "no"
    useOverlay.setState({ confirm: { title, body, okText, resolve, opener: document.activeElement } })
  })
}

// Closes whatever is open (a pending confirm is answered "no"). Also after sign-out: nothing may come back at the next sign-in.
export function closeOverlays() {
  useOverlay.getState().confirm?.resolve(false)
  useOverlay.setState({ confirm: null, panel: null })
}
useSession.subscribe((s, prev) => {
  if (prev.session.kind === 'in' && s.session.kind !== 'in') {
    closeOverlays()
    useCommandMenu.setState({ open: false })
  }
})

// Another branch: the open panel and the chosen room belong to the old one (the month stays).
useBranch.subscribe((s, prev) => {
  if (s.branchId !== prev.branchId) {
    closeOverlays()
    useMonth.setState({ room: null })
  }
})

// The side panel for forms and details: a sheet on the right, a drawer from the bottom on phones. Returns { close }.
// Drawer or Sheet is chosen once, when the panel opens: turning the phone must not remount the body (typed text).
const isPhone = () => window.matchMedia?.(PHONE).matches ?? false
let lastPanel = 0
export function openPanel(title: string, body: ReactNode, _opts?: { side?: 'right' }) {
  const id = ++lastPanel
  // Reopened over itself (Tải lại): focus still goes back to what opened the first one.
  const opener = useOverlay.getState().panel?.opener ?? document.activeElement
  useOverlay.setState({ panel: { id, title, body, opener, phone: isPhone() } })
  return { close: () => useOverlay.getState().panel?.id === id && useOverlay.setState({ panel: null }) }
}

// When an overlay is gone, hand focus back to the element that had it before.
function useRestoreFocus(opener: Element | null | undefined, id: unknown) {
  useEffect(
    () => () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [id]
  )
}

function ConfirmHost() {
  const req = useOverlay((s) => s.confirm)
  const cancel = useRef<HTMLButtonElement>(null)
  useRestoreFocus(req?.opener, req)
  const answer = (ok: boolean) => {
    if (!req) return
    useOverlay.setState({ confirm: null })
    req.resolve(ok)
  }
  return (
    <Dialog open={!!req} onOpenChange={(open) => open || answer(false)}>
      <DialogContent
        id='confirm'
        role='alertdialog'
        showCloseButton={false}
        onOpenAutoFocus={(e) => {
          e.preventDefault()
          cancel.current?.focus()
        }}
        onCloseAutoFocus={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>{req?.title}</DialogTitle>
          <DialogDescription>{req?.body}</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button ref={cancel} variant='outline' onClick={() => answer(false)}>
            Giữ lại
          </Button>
          <Button variant='destructive' onClick={() => answer(true)}>
            {req?.okText}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function PanelHost() {
  const panel = useOverlay((s) => s.panel)
  const phone = useRef(false)
  if (panel) phone.current = panel.phone // kept while the closing animation runs
  useRestoreFocus(panel?.opener, panel?.id)
  const close = (open: boolean) => open || useOverlay.setState({ panel: null })
  const body = (
    <div className='min-h-0 flex-1 overflow-y-auto px-4 pb-6'>
      <Fragment key={panel?.id}>{panel?.body}</Fragment>
    </div>
  )
  return phone.current ? (
    <Drawer open={!!panel} onOpenChange={close} direction='bottom'>
      <DrawerContent id='modal' aria-describedby={undefined} onCloseAutoFocus={(e) => e.preventDefault()}>
        <DrawerHeader>
          <DrawerTitle>{panel?.title}</DrawerTitle>
        </DrawerHeader>
        {body}
      </DrawerContent>
    </Drawer>
  ) : (
    <Sheet open={!!panel} onOpenChange={close}>
      <SheetContent
        id='modal'
        aria-describedby={undefined}
        className='w-full gap-0 sm:max-w-md'
        onCloseAutoFocus={(e) => e.preventDefault()}
      >
        <SheetHeader>
          <SheetTitle>{panel?.title}</SheetTitle>
          <SheetDescription className='sr-only'>{panel?.title}</SheetDescription>
        </SheetHeader>
        {body}
      </SheetContent>
    </Sheet>
  )
}

export function Dialogs() {
  return (
    <>
      <ConfirmHost />
      <PanelHost />
    </>
  )
}
