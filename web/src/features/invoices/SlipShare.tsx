import { Copy, ImageDown, MessageCircle } from 'lucide-react'
import { toast as sonner } from 'sonner'
import type { Branch } from '@/lib/branch-store'
import { toast } from '@/components/Toast'
import { Button } from '@/components/ui/button'
import type { Banks } from './qr'
import { slipBlob } from './slip-image'
import type { Invoice } from './types'
import { useSlip } from './useSlip'

// Sending the slip as a picture: save or share it, copy it, open the person's Zalo chat.
export function SlipShare({
  inv,
  bank,
  branches,
  disabled
}: {
  inv: Invoice
  bank?: Banks
  branches?: Branch[]
  disabled?: boolean // the bank account is still loading: the picture would lack its QR
}) {
  const { content, mobile, canCopy, hold, picture, save } = useSlip(inv, bank, branches, { disabled })
  const copy = () => {
    const refused = () => sonner.error('Không sao chép được ảnh. Hãy dùng Lưu ảnh.', { duration: 5000 })
    try {
      // the picture is promised inside the click: the browser refuses a clipboard write that starts later
      const item = new ClipboardItem({ 'image/png': slipBlob(content) })
      navigator.clipboard.write([item]).then(() => toast('Đã sao chép ảnh phiếu.'), refused)
    } catch {
      refused()
    }
  }
  const sr = <span className='sr-only'>{` phòng ${inv.roomName}`}</span>
  return (
    <div role='group' aria-label={`Gửi phiếu phòng ${inv.roomName}`} className='grid gap-2 border-t pt-3'>
      <div className='flex flex-wrap items-center gap-2'>
        <span aria-hidden='true' className='text-sm font-medium'>
          Gửi phiếu
        </span>
        <Button type='button' variant='outline' className='h-11' disabled={disabled} onClick={save}>
          <ImageDown />
          Lưu ảnh{sr}
        </Button>
        {canCopy && (
          <Button type='button' variant='outline' className='h-11' disabled={disabled} onClick={copy}>
            <Copy />
            Sao chép ảnh{sr}
          </Button>
        )}
        {mobile && (
          <Button asChild variant='outline' className='h-11'>
            <a href={`https://zalo.me/${mobile}`} target='_blank' rel='noopener noreferrer'>
              <MessageCircle />
              Mở Zalo{sr}
            </a>
          </Button>
        )}
      </div>
      {hold && picture && (
        <figure className='flex items-center gap-3'>
          <img src={picture} alt={`Ảnh phiếu phòng ${inv.roomName}`} className='w-32 rounded-md border' />
          <figcaption className='text-sm text-muted-foreground'>Nhấn giữ ảnh để chia sẻ qua Zalo</figcaption>
        </figure>
      )}
    </div>
  )
}
