import { useMemo } from 'react'
import QRCode from 'qrcode'

// QR as an inline <svg><path/></svg> built from the modules: nothing to load at print time, nothing injected as HTML.
// Synchronous: a 171-slip print needs no waiting.
export function QrCode({
  value,
  size,
  className,
  label = 'Mã QR chuyển khoản'
}: {
  value: string
  size?: number
  className?: string
  label?: string
}) {
  const { n, d } = useMemo(() => {
    const { modules } = QRCode.create(value, { errorCorrectionLevel: 'M' })
    const n = modules.size
    let d = ''
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (modules.get(x, y)) d += `M${x} ${y}h1v1h-1z`
    return { n, d }
  }, [value])
  return (
    <svg
      role='img'
      aria-label={label}
      viewBox={`0 0 ${n} ${n}`}
      width={size}
      height={size}
      className={className}
      shapeRendering='crispEdges'
    >
      <rect width={n} height={n} fill='#fff' />
      <path d={d} fill='#000' />
    </svg>
  )
}
