import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { BarChart } from './BarChart'

const rows = [
  { month: '2026-01', electric: 10 },
  { month: '2026-02', electric: null },
  { month: '2026-03', electric: 30 }
]
const chart = (
  <BarChart
    title='Điện (kWh)'
    rows={rows}
    series={[{ key: 'electric', label: 'Điện', color: '#0f5a56' }]}
    tick={String}
    tip={(v) => `${v} kWh`}
  />
)

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {
        /* sized by the clientWidth stub below */
      }
      disconnect() {}
    }
  )
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(400)
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it('is a table for everyone, and draws one focus target per month once it has a width', () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(cb: () => void) {
        cb()
      }
      observe() {}
      disconnect() {}
    }
  )
  render(chart)
  expect(screen.getByRole('table', { name: 'Điện (kWh)' })).toBeInTheDocument()
  expect(screen.getAllByRole('img')).toHaveLength(3)
  expect(screen.getByRole('img', { name: '02/2026: Điện 0 kWh' })).toBeInTheDocument()
})

it('moves between bars with the arrow keys and shows the tooltip of the focused one', async () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(cb: () => void) {
        cb()
      }
      observe() {}
      disconnect() {}
    }
  )
  render(chart)
  const bars = screen.getAllByRole('img')
  act(() => bars[2].focus())
  expect(screen.getByRole('status')).toHaveTextContent('03/2026Điện: 30 kWh')
  await userEvent.keyboard('{Home}')
  expect(bars[0]).toHaveFocus()
  expect(screen.getByRole('status')).toHaveTextContent('01/2026Điện: 10 kWh')
  await userEvent.keyboard('{Escape}')
  expect(screen.getByRole('status', { hidden: true })).toBeEmptyDOMElement()
})

const sized = () =>
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(cb: () => void) {
        cb()
      }
      observe() {}
      disconnect() {}
    }
  )

it('titles the tooltip "Tháng MM/YYYY" with one "label: value" line per series', () => {
  sized()
  render(chart)
  act(() => screen.getAllByRole('img')[0].focus())
  expect(screen.getByRole('status')).toHaveTextContent('Tháng 01/2026Điện: 10 kWh')
})

it('with onSelect the bars are buttons: click, Enter and Space report the month index', async () => {
  sized()
  const onSelect = vi.fn()
  render(
    <BarChart
      title='Điện (kWh)'
      rows={rows}
      series={[{ key: 'electric', label: 'Điện', color: '#0f5a56' }]}
      tick={String}
      tip={(v) => `${v} kWh`}
      onSelect={onSelect}
    />
  )
  const bars = screen.getAllByRole('button')
  expect(bars).toHaveLength(3)
  await userEvent.click(bars[2])
  expect(onSelect).toHaveBeenLastCalledWith(2)
  act(() => bars[0].focus())
  await userEvent.keyboard('{Enter}')
  expect(onSelect).toHaveBeenLastCalledWith(0)
  await userEvent.keyboard(' ')
  expect(onSelect).toHaveBeenCalledTimes(3)
})

const named = (title: string, data: typeof rows = rows) => (
  <BarChart
    title={title}
    rows={data}
    series={[{ key: 'electric', label: title, color: '#0f5a56' }]}
    tick={String}
    tip={String}
  />
)
const growing = () => document.querySelectorAll('.bar-grow')

it('grows the bars once, one month after another, the first time the chart has data', () => {
  vi.useFakeTimers()
  sized()
  const first = render(named('mọc'))
  expect([...growing()].map((g) => (g as SVGGElement).style.animationDelay)).toEqual(['0ms', '35ms', '70ms'])
  act(() => vi.advanceTimersByTime(900))
  expect(growing()).toHaveLength(0)
  first.rerender(named('mọc', [{ month: '2026-04', electric: 5 }])) // another month: no replay
  expect(growing()).toHaveLength(0)
  first.unmount()
  render(named('mọc')) // the page drew the chart anew (month or branch change)
  expect(growing()).toHaveLength(0)
  vi.useRealTimers()
})

it('waits for data before it grows', () => {
  sized()
  const view = render(named('chờ', [{ month: '2026-01', electric: null }]))
  expect(growing()).toHaveLength(0)
  view.rerender(named('chờ'))
  expect(growing()).toHaveLength(3)
})

it('draws the series of a month side by side, not over each other', () => {
  sized()
  const both = (stacked?: boolean) => (
    <BarChart
      title='Thu chi'
      rows={[{ month: '2026-01', in: 5, out: 9 }]}
      series={[
        { key: 'in', label: 'Đã thu', color: 'red' },
        { key: 'out', label: 'Đã chi', color: 'blue' }
      ]}
      stacked={stacked}
      tick={String}
      tip={String}
    />
  )
  const span = (fill: string) => {
    const r = document.querySelector(`rect[fill="${fill}"]`)
    return [Number(r?.getAttribute('x')), Number(r?.getAttribute('x')) + Number(r?.getAttribute('width'))]
  }
  const view = render(both())
  expect(span('red')[1]).toBeGreaterThan(span('red')[0])
  expect(span('red')[1]).toBeLessThan(span('blue')[0])
  view.rerender(both(true))
  expect(span('red')).toEqual(span('blue'))
})

it('a marker is a line across each bar: in the legend, the tooltip, the table and the scale, but not in the stack', () => {
  sized()
  const { container } = render(
    <BarChart
      title='Thu và chi'
      rows={[
        { month: '2026-01', a: 10, b: 5, spent: 90 },
        { month: '2026-02', a: 10, b: 0, spent: 0 }
      ]}
      series={[
        { key: 'a', label: 'Đã thu', color: 'green' },
        { key: 'b', label: 'Còn nợ', color: 'red' }
      ]}
      marker={{ key: 'spent', label: 'Đã chi', color: 'orange' }}
      stacked
      tick={String}
      tip={String}
    />
  )
  const marks = container.querySelectorAll('.marker')
  expect(marks).toHaveLength(1) // nothing spent, no line
  expect(Number(marks[0].getAttribute('y'))).toBeGreaterThanOrEqual(0) // the axis reaches what was spent
  expect(screen.getByRole('img', { name: '01/2026: Đã thu 10, Còn nợ 5, Đã chi 90' })).toBeInTheDocument()
  act(() => screen.getAllByRole('img')[0].focus())
  expect(screen.getByRole('status')).toHaveTextContent('Đã thu: 10Còn nợ: 5Đã chi: 90')
  expect(screen.getByRole('columnheader', { name: 'Đã chi' })).toBeInTheDocument()
  expect(container.querySelector('.legend')).toHaveTextContent('Đã thuCòn nợĐã chi')
  expect(Number(marks[0].getAttribute('width'))).toBeLessThan((400 - 50) / 2) // never as wide as its month
})

it('a month with only money spent is not an empty chart', () => {
  sized()
  render(
    <BarChart
      title='Chi'
      rows={[{ month: '2026-01', a: 0, spent: 5 }]}
      series={[{ key: 'a', label: 'Đã thu', color: 'green' }]}
      marker={{ key: 'spent', label: 'Đã chi', color: 'orange' }}
      tick={String}
      tip={String}
    />
  )
  expect(screen.queryByText(/Chưa có dữ liệu/)).toBeNull()
})
