import { useEffect, useState } from 'react'
import { toast as sonner } from 'sonner'
import type { Branch } from '@/lib/branch-store'
import { usePhone } from '@/components/media'
import type { Banks } from './qr'
import { slipContent } from './slip-content'
import { slipBlob, slipDataUrl, slipFileName, zaloPhone } from './slip-image'
import type { Invoice } from './types'

const failed = () => sonner.error('Không tạo được ảnh phiếu. Hãy thử lại.', { duration: 5000 })

// One invoice's slip as a picture: what it says, the drawings and how this device can pass it on.
export function useSlip(
  inv: Invoice,
  bank: Banks,
  branches: Branch[] | undefined,
  {
    disabled, // the bank account is still loading: the picture would lack its QR
    ahead // draw on mount: copying and opening a tab must follow a click at once
  }: { disabled?: boolean; ahead?: boolean } = {}
) {
  const content = slipContent(
    inv,
    bank,
    branches?.find((b) => b.id === inv.branchId)
  )
  const phone = usePhone()
  // inv.phone is that person's own number when tenantId is set; never ask for /tenants, it carries everyone's ID number.
  const mobile = inv.tenantId == null ? null : zaloPhone(inv.phone)
  const canCopy = window.isSecureContext && typeof ClipboardItem !== 'undefined' && !!navigator.clipboard?.write
  // Over plain http a phone can neither copy nor share, but it can press and hold a real picture.
  const hold = phone && !window.isSecureContext && !disabled
  const wantBlob = !!ahead && !disabled
  const wantPicture = hold || wantBlob
  const key = JSON.stringify(content)
  // Kept with the content they were drawn from, so an old drawing is never handed out.
  const [drawn, setDrawn] = useState<{ key: string; src?: string; blob?: Blob; broken?: boolean }>()
  // One effect for both drawings, so a failure is reported once. Each shows up on its own: toBlob can take
  // seconds in a tab that is behind another, and the picture must not wait for it.
  useEffect(() => {
    if (!wantPicture) return
    let live = true
    let told = false
    const c = JSON.parse(key)
    const put = (part: { src?: string; blob?: Blob; broken?: boolean }) =>
      live && setDrawn((d) => ({ ...(d?.key === key ? d : { key }), ...part }))
    const fail = () => {
      if (!live || told) return
      told = true
      put({ broken: true })
      failed()
    }
    slipDataUrl(c).then((src) => put({ src }), fail)
    if (wantBlob) slipBlob(c).then((blob) => put({ blob }), fail)
    return () => {
      live = false
    }
  }, [wantPicture, wantBlob, key])
  const now = wantPicture && drawn?.key === key ? drawn : undefined
  const blob = now?.blob

  // The share sheet on a phone that takes files, else a download.
  const save = async () => {
    try {
      const name = slipFileName(inv.roomName, inv.month)
      const file = new File([blob ?? (await slipBlob(content))], name, { type: 'image/png' })
      if (phone && navigator.canShare?.({ files: [file] })) {
        try {
          return await navigator.share({ files: [file] })
        } catch (e) {
          if ((e as Error).name === 'AbortError') return // the owner closed the share sheet
        }
      }
      const a = document.createElement('a')
      a.href = URL.createObjectURL(file)
      a.download = name
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
    } catch {
      failed()
    }
  }
  return {
    content,
    key,
    phone,
    mobile,
    canCopy,
    hold,
    picture: now?.src,
    blob,
    broken: !!now?.broken, // save() still draws on demand
    save
  }
}
