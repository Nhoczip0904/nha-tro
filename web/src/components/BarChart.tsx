import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { formatMonth, niceScale } from '@/lib/calc'
import { cn } from '@/lib/utils'

// Charts that have grown since the app loaded: a month or branch change draws the chart anew, and must not replay it.
const grown = new Set<string>()
const GROW_MS = 900 // longer than the last of 12 bars takes (11 × 35ms delay + 420ms)

export interface Series<R> {
  key: keyof R & string
  label: string
  color: string
}

// Inline SVG bar chart: tooltip, roving keyboard focus, table alternative. A null value is a month without data (no bar).
// rows: [{ month, ...values }]; tick formats an axis label, tip a value for the tooltip and the table.
export function BarChart<R extends { month: string }>({
  title,
  rows,
  series,
  marker,
  stacked,
  tick,
  tip,
  height = 190,
  empty = 'Chưa có dữ liệu trong 12 tháng này.',
  onSelect
}: {
  title: string
  rows: R[]
  series: Series<R>[]
  marker?: Series<R> // a line across each bar at this value, to compare the bar with
  stacked?: boolean
  tick: (v: number) => string
  tip: (v: number) => string
  height?: number
  empty?: string
  onSelect?: (index: number) => void // makes each bar a button (click / Enter / Space)
}) {
  const plot = useRef<HTMLDivElement>(null)
  const tooltip = useRef<HTMLDivElement>(null)
  const hits = useRef<(SVGRectElement | null)[]>([])
  const [width, setWidth] = useState(0) // drawing needs the element's width, so nothing is drawn before it is known
  const [active, setActive] = useState<number | null>(null)
  const [tab, setTab] = useState(rows.length - 1) // roving tabindex: the one bar Tab reaches

  useEffect(() => {
    const el = plot.current
    if (!el) return
    const ro = new ResizeObserver(() => setWidth(el.clientWidth)) // a redraw drops keyboard focus: React keeps it
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  // a tap elsewhere closes the tooltip
  useEffect(() => {
    const away = (e: PointerEvent) => {
      if (!(e.target as Element).closest?.('.hit')) setActive(null)
    }
    addEventListener('pointerdown', away)
    return () => removeEventListener('pointerdown', away)
  }, [])

  const val = (r: R, k: keyof R & string) => (r[k] as number | null) ?? 0
  const named = marker ? [...series, marker] : series // everything with a name: legend, tooltip, table
  const totals = rows.map((r) =>
    stacked ? series.reduce((a, x) => a + val(r, x.key), 0) : Math.max(...series.map((x) => val(r, x.key)))
  )
  const tops = marker ? rows.map((r, i) => Math.max(totals[i], val(r, marker.key))) : totals
  const scale = niceScale(Math.max(0, ...tops))
  const isEmpty = tops.every((t) => t === 0)

  const chartId = `${window.location.hash}|${title}` // the history page titles its charts like the overview does
  const [grow, setGrow] = useState(() => !grown.has(chartId))
  const growing = grow && width > 0 && !isEmpty
  useEffect(() => {
    if (!growing) return
    grown.add(chartId)
    const t = setTimeout(() => setGrow(false), GROW_MS)
    return () => clearTimeout(t)
  }, [growing, chartId])

  const W = Math.max(width, 240)
  const H = height
  const wide = W >= 640
  const m = { l: 46, r: 4, t: 8, b: wide ? 20 : 34 }
  const ph = H - m.t - m.b
  const y = (v: number) => m.t + ph - (v / scale.max) * ph
  const band = (W - m.l - m.r) / rows.length
  const bw = Math.min(band * 0.62, 30)
  const mw = Math.min(bw + 8, band - 3) // the marker, always apart from the next month's
  const lanes = stacked ? 1 : series.length // side by side, 2px apart
  const lane = (bw - 2 * (lanes - 1)) / lanes

  // the tooltip lives inside .plot, so these are plot coordinates; keep it inside the plot on both edges
  const anchorX = active == null ? 0 : m.l + band * active + band / 2
  const anchorY = active == null ? 0 : y(tops[active])
  useLayoutEffect(() => {
    const t = tooltip.current
    if (!t || active == null) return
    t.style.left = `${Math.min(Math.max(anchorX - t.offsetWidth / 2, 0), Math.max(W - t.offsetWidth, 0))}px`
    t.style.top = `${Math.max(anchorY - t.offsetHeight - 8, 0)}px`
  }, [active, anchorX, anchorY, W])

  const swatch = (x: Series<R>) => (
    <span
      className={cn(
        'swatch mr-1.5 inline-block',
        x === marker ? 'h-1 w-4 rounded-full align-middle' : 'size-2.5 rounded-[3px]'
      )}
      style={{ background: x.color }}
    />
  )
  const label = (r: R) => `${formatMonth(r.month)}: ` + named.map((x) => `${x.label} ${tip(val(r, x.key))}`).join(', ')

  return (
    <figure className='chart relative m-0 flex min-w-0 flex-col rounded-xl border bg-card px-5 pb-1 pt-3.5 shadow-xs'>
      <figcaption className='mb-1 font-semibold'>{title}</figcaption>
      {named.length > 1 && (
        <ul className='legend m-0 mb-1 flex list-none flex-wrap gap-x-3.5 p-0 text-sm text-muted-foreground'>
          {named.map((x) => (
            <li key={x.key}>
              {swatch(x)}
              {x.label}
            </li>
          ))}
        </ul>
      )}
      <div className='plot relative mt-auto w-full [&_svg]:block' ref={plot}>
        {width > 0 && (
          <svg width={W} height={H} viewBox={`0 0 ${W} ${H}`} role='group' aria-label={title}>
            {scale.ticks.map((t) => (
              <g key={t}>
                <line
                  x1={m.l}
                  x2={W - m.r}
                  y1={y(t)}
                  y2={y(t)}
                  className={t === 0 ? 'axis stroke-zinc-400' : 'grid stroke-border'}
                />
                <text x={m.l - 6} y={y(t) + 4} textAnchor='end' className='tick fill-muted-foreground text-[11px]'>
                  {tick(t)}
                </text>
              </g>
            ))}
            {rows.map((r, i) => {
              const cx = m.l + band * i + band / 2
              let base = 0
              const bars = series.map((x, k) => {
                const v = val(r, x.key)
                const top = y(stacked ? base + v : v)
                const bottom = y(stacked ? base : 0) - (stacked && base > 0 ? 2 : 0)
                if (stacked) base += v
                return (
                  v > 0 && (
                    <rect
                      key={x.key}
                      x={cx - bw / 2 + (stacked ? 0 : k * (lane + 2))}
                      y={top}
                      width={lane}
                      height={Math.max(bottom - top, 1)}
                      rx={2}
                      fill={x.color}
                    />
                  )
                )
              })
              return (
                <g key={r.month}>
                  {/* one group per month, scaled from the axis: stacked parts stay together */}
                  <g
                    className={growing ? 'bar-grow' : undefined}
                    style={growing ? { transformOrigin: `0px ${y(0)}px`, animationDelay: `${i * 35}ms` } : undefined}
                  >
                    {bars}
                    {marker && val(r, marker.key) > 0 && (
                      <rect
                        className='marker stroke-card stroke-[1.5]'
                        x={cx - mw / 2}
                        y={y(val(r, marker.key)) - 3}
                        width={mw}
                        height={6}
                        rx={3}
                        fill={marker.color}
                      />
                    )}
                  </g>
                  <rect
                    ref={(el) => {
                      hits.current[i] = el
                    }}
                    x={m.l + band * i}
                    y={m.t}
                    width={band}
                    height={ph + m.b}
                    className={cn(
                      'hit fill-transparent outline-none focus-visible:stroke-primary focus-visible:stroke-2',
                      onSelect ? 'cursor-pointer' : 'cursor-default',
                      active === i && 'on fill-primary/15'
                    )}
                    tabIndex={i === tab ? 0 : -1}
                    role={onSelect ? 'button' : 'img'}
                    aria-label={label(r)}
                    onMouseEnter={() => setActive(i)}
                    onFocus={() => setActive(i)}
                    onMouseLeave={() => setActive(null)}
                    onBlur={() => setActive(null)}
                    onClick={onSelect && (() => onSelect(i))}
                    // touch: a second tap on the same bar closes the tooltip
                    onPointerDown={(e) => {
                      if (e.pointerType !== 'mouse' && active === i) {
                        e.preventDefault()
                        setActive(null)
                      }
                    }}
                    onKeyDown={(e) => {
                      const d = ({ ArrowLeft: -1, ArrowRight: 1, Home: -999, End: 999 } as Record<string, number>)[
                        e.key
                      ]
                      if (d === undefined) {
                        if (e.key === 'Escape') e.currentTarget.blur()
                        else if (onSelect && (e.key === 'Enter' || e.key === ' ')) {
                          e.preventDefault()
                          onSelect(i)
                        }
                        return
                      }
                      e.preventDefault()
                      const n = Math.min(Math.max(i + d, 0), rows.length - 1)
                      setTab(n)
                      hits.current[n]?.focus()
                    }}
                  />
                  <text
                    x={cx}
                    y={H - (wide ? 4 : 20)}
                    textAnchor='middle'
                    className='tick fill-muted-foreground text-[11px]'
                  >
                    {wide ? formatMonth(r.month) : Number(r.month.slice(5))}
                  </text>
                  {/* narrow axis: name the year under the first month and under every January */}
                  {!wide && (i === 0 || r.month.endsWith('-01')) && (
                    <text x={cx} y={H - 6} textAnchor='middle' className='tick year fill-muted-foreground text-[11px]'>
                      {r.month.slice(0, 4)}
                    </text>
                  )}
                </g>
              )
            })}
          </svg>
        )}
        <div
          className='tooltip pointer-events-none absolute z-10 whitespace-nowrap rounded-lg bg-zinc-900 px-3 py-2 text-sm text-white shadow-md data-[hidden]:hidden [&[hidden]]:hidden'
          role='status'
          hidden={active == null}
          ref={tooltip}
        >
          {active != null && (
            <>
              <strong>{`Tháng ${formatMonth(rows[active].month)}`}</strong>
              {named.map((x) => (
                <div key={x.key}>
                  {swatch(x)}
                  {`${x.label}: ${tip(val(rows[active], x.key))}`}
                </div>
              ))}
            </>
          )}
        </div>
        {width > 0 && isEmpty && (
          <p className='chart-empty pointer-events-none absolute inset-0 grid place-items-center text-muted-foreground'>
            {empty}
          </p>
        )}
      </div>
      <details className='alt overflow-x-auto'>
        <summary className='w-max cursor-pointer py-2 text-sm text-muted-foreground'>Xem dạng bảng</summary>
        <table className='w-full border-collapse text-sm [&_td]:border-b [&_td]:px-2 [&_td]:py-1 [&_td]:text-right [&_th]:border-b [&_th]:px-2 [&_th]:py-1 [&_th]:text-right [&_th:first-child]:text-left'>
          <caption className='sr'>{title}</caption>
          <thead>
            <tr>
              <th scope='col'>Tháng</th>
              {named.map((x) => (
                <th scope='col' key={x.key}>
                  {x.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.month}>
                <th scope='row'>{formatMonth(r.month)}</th>
                {named.map((x) => (
                  <td key={x.key}>{tip(val(r, x.key))}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  )
}
