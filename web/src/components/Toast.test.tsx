import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { Toast, toast } from './Toast'

describe('toast', () => {
  it('shows the text; the action button (Hoàn tác) calls its handler', async () => {
    render(<Toast />)
    const undo = vi.fn()
    act(() => {
      toast('Đã thu 1.500.000 đ phòng P101', { action: { label: 'Hoàn tác', onClick: undo } })
    })
    expect(await screen.findByText('Đã thu 1.500.000 đ phòng P101')).toBeInTheDocument()
    await userEvent.click(await screen.findByRole('button', { name: 'Hoàn tác' }))
    expect(undo).toHaveBeenCalledTimes(1)
  })

  it('old call shape toast(text) still shows a message', async () => {
    render(<Toast />)
    act(() => {
      toast('Đã lưu.')
    })
    expect(await screen.findByText('Đã lưu.')).toBeInTheDocument()
  })

  it('sits above the bottom menu below 768px (also between 601 and 767px), not on wide screens', async () => {
    const mm = (matches: boolean) =>
      vi
        .spyOn(window, 'matchMedia')
        .mockImplementation(
          (q) => ({ matches, media: q, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList
        )
    mm(true)
    const { container, unmount } = render(<Toast />)
    act(() => {
      toast('a')
    })
    await screen.findByText('a')
    const bottom = () => container.ownerDocument.querySelector<HTMLElement>('[data-sonner-toaster]')?.style
    expect(bottom()?.getPropertyValue('--offset-bottom')).toContain('76px')
    expect(bottom()?.getPropertyValue('--mobile-offset-bottom')).toContain('76px')
    unmount()
    vi.restoreAllMocks()
    mm(false)
    render(<Toast />)
    act(() => {
      toast('b')
    })
    await screen.findByText('b')
    expect(bottom()?.getPropertyValue('--offset-bottom')).not.toContain('76px')
    vi.restoreAllMocks()
  })
})
