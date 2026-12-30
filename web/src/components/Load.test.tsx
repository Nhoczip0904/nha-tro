import { render, screen } from '@testing-library/react'
import type { UseQueryResult } from '@tanstack/react-query'
import { Load } from './Load'

const q = (data: unknown) =>
  ({ data, isError: false, isFetching: false, dataUpdatedAt: data ? 1 : 0 }) as UseQueryResult<unknown>

describe('Load', () => {
  it('fades the skeleton in after a short wait, so a fast answer never flashes it', () => {
    render(<Load query={q(undefined)}>{() => null}</Load>)
    const busy = screen.getByRole('status')
    expect(busy.className).toMatch(/motion-safe:animate-in/)
    expect(busy.className).toMatch(/animation-delay/)
  })

  it('fades the content in once it arrives, and only with motion allowed', () => {
    const { container } = render(
      <Load query={q({ a: 1 })} className='grid'>
        {() => <p>ok</p>}
      </Load>
    )
    const box = container.firstElementChild as HTMLElement
    expect(box).toHaveClass('grid', 'motion-safe:animate-in', 'motion-safe:fade-in')
    expect(screen.getByText('ok')).toBeInTheDocument()
  })
})
