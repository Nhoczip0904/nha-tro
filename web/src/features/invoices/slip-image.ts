// The slip as a PNG, drawn on a canvas: always black on white, whatever the app's theme.
import { normalPhone } from '@/lib/phone'
import QRCode from 'qrcode'
import { formatInt, formatMoney } from '@/lib/calc'
import type { SlipContent } from './slip-content'

const WIDTH = 1080 // wide enough to stay sharp on a phone
const PAD = 48
const GAP = 32
const QR = 520
const FONT = '"Be Vietnam Pro", system-ui, sans-serif'
const INK = '#111111'
const SOFT = '#52525b'

export interface TextOp {
  kind: 'text'
  text: string
  x: number
  y: number // baseline
  size: number
  weight: number
  align: 'left' | 'right' | 'center'
  color: string
}
type Op = TextOp | { kind: 'rule'; y: number } | { kind: 'qr'; y: number; size: number; payload: string }
type Measure = (text: string, size: number, weight: number) => number

// Words onto lines no wider than max; a word wider than that is cut.
function wrap(text: string, max: number, width: (t: string) => number) {
  const lines: string[] = []
  let line = ''
  for (const word of text.split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word
    if (width(next) <= max) {
      line = next
      continue
    }
    if (line) lines.push(line)
    line = ''
    for (const ch of word) {
      if (line && width(line + ch) > max) {
        lines.push(line)
        line = ''
      }
      line += ch
    }
  }
  if (line) lines.push(line)
  return lines
}

export function layoutSlip(c: SlipContent, measure: Measure) {
  const ops: Op[] = []
  let y = PAD
  const inner = WIDTH - 2 * PAD
  const lead = (size: number) => Math.round(size * 1.45) // room for stacked Vietnamese marks
  const put = (text: string, x: number, size: number, weight = 400, align: TextOp['align'] = 'left', color = INK) =>
    ops.push({ kind: 'text', text, x, y: y + Math.round(size * 1.05), size, weight, align, color })
  const para = (text: string, size: number, { weight = 400, color = INK, max = inner, center = false } = {}) => {
    for (const line of wrap(text, max, (t) => measure(t, size, weight))) {
      put(line, center ? WIDTH / 2 : PAD, size, weight, center ? 'center' : 'left', color)
      y += lead(size)
    }
  }
  const rule = () => {
    y += 16
    ops.push({ kind: 'rule', y })
    y += 16
  }

  if (c.branch) {
    para(c.branch.name, 34, { weight: 600 })
    if (c.branch.address) para(c.branch.address, 30, { color: SOFT })
    y += 12
  }
  para(c.room, 60, { weight: 700 })
  para(c.title, 40)
  para(c.who, 40, { weight: 600 })
  para(c.state, 34, { color: SOFT })
  rule()
  for (const l of c.lines) {
    const weight = l.strong ? 700 : 400
    const amount = formatInt(l.amount)
    const max = inner - measure(amount, 38, weight) - GAP
    put(amount, WIDTH - PAD, 38, weight, 'right')
    para(l.label, 38, { weight, max })
    if (l.detail) para(l.detail, 30, { color: SOFT, max })
    y += 10
  }
  rule()
  const total = formatMoney(c.total)
  const beside = measure(c.totalLabel, 44, 700) + GAP + measure(total, 56, 700) <= inner
  if (beside) {
    y += 12
    put(c.totalLabel, PAD, 44, 700)
    y -= 12
    put(total, WIDTH - PAD, 56, 700, 'right')
    y += 12 + lead(44)
  } else {
    para(c.totalLabel, 44, { weight: 700 })
    put(total, WIDTH - PAD, 56, 700, 'right')
    y += lead(56)
  }
  if (c.qr) {
    y += 24
    ops.push({ kind: 'qr', y, size: QR, payload: c.qr.payload })
    y += QR + 16
    para(c.qr.line, 30, { center: true })
  }
  return { ops, width: WIDTH, height: y + PAD }
}

async function slipCanvas(c: SlipContent) {
  // Both font files (Latin and Vietnamese) must be in before the first letter is measured.
  const sample = JSON.stringify(c)
  await Promise.all([400, 600, 700].map((w) => document.fonts.load(`${w} 40px ${FONT}`, sample)))
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('canvas')
  const font = (size: number, weight: number) => `${weight} ${size}px ${FONT}`
  const { ops, width, height } = layoutSlip(c, (text, size, weight) => {
    ctx.font = font(size, weight)
    return ctx.measureText(text).width
  })
  canvas.width = width
  canvas.height = height
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, width, height)
  for (const op of ops) {
    if (op.kind === 'text') {
      ctx.font = font(op.size, op.weight)
      ctx.textAlign = op.align
      ctx.fillStyle = op.color
      ctx.fillText(op.text, op.x, op.y)
    } else if (op.kind === 'rule') {
      ctx.fillStyle = '#a1a1aa'
      ctx.fillRect(PAD, op.y, width - 2 * PAD, 2)
    } else {
      const { modules } = QRCode.create(op.payload, { errorCorrectionLevel: 'M' })
      // whole pixels per module keep the code crisp; the white page is its quiet zone
      const cell = Math.floor(op.size / modules.size)
      const left = Math.round((width - cell * modules.size) / 2)
      ctx.fillStyle = '#000000'
      for (let y = 0; y < modules.size; y++) {
        for (let x = 0; x < modules.size; x++) {
          if (modules.get(x, y)) ctx.fillRect(left + x * cell, op.y + y * cell, cell, cell)
        }
      }
    }
  }
  return canvas
}

export async function slipDataUrl(c: SlipContent) {
  return (await slipCanvas(c)).toDataURL('image/png')
}
export async function slipBlob(c: SlipContent) {
  const canvas = await slipCanvas(c)
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('canvas'))), 'image/png')
  )
}

// Windows refuses these in a file name.
export const slipFileName = (room: string, month: string) =>
  `phieu-${room.replace(/[<>:"/\\|?*\p{Cc}]/gu, '-')}-${month}.png`

// The number as zalo.me wants it, only for a Vietnamese mobile; anything else gives no link.
export function zaloPhone(phone: string | null | undefined) {
  const n = normalPhone(phone)
  return n?.length === 10 ? n : null
}
