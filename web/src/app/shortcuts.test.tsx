import { render } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useShortcut } from './shortcuts'

function Probe({ onKey, allowInInputs }: { onKey: (k: string) => void; allowInInputs?: boolean }) {
  useShortcut('/', () => onKey('/'), { allowInInputs })
  useShortcut('ArrowLeft', () => onKey('left'))
  useShortcut('Escape', () => onKey('esc'))
  useShortcut('mod+k', () => onKey('k'))
  return (
    <>
      <input aria-label='ô' />
      <textarea aria-label='ghi chú' />
      <button>nút</button>
      <button aria-pressed='false'>lọc</button>
    </>
  )
}

describe('useShortcut', () => {
  it('fires on the page, not while typing in a field (except Esc and Ctrl/⌘ K)', async () => {
    const onKey = vi.fn()
    const user = userEvent.setup()
    const { getByLabelText } = render(<Probe onKey={onKey} />)
    await user.keyboard('/')
    expect(onKey).toHaveBeenLastCalledWith('/')
    onKey.mockClear()

    await user.click(getByLabelText('ô'))
    await user.keyboard('/{ArrowLeft}')
    expect(onKey).not.toHaveBeenCalled()
    await user.keyboard('{Escape}')
    expect(onKey).toHaveBeenLastCalledWith('esc')
    await user.keyboard('{Control>}k{/Control}')
    expect(onKey).toHaveBeenLastCalledWith('k')
    await user.keyboard('{Meta>}k{/Meta}')
    expect(onKey).toHaveBeenCalledTimes(3)

    onKey.mockClear()
    await user.click(getByLabelText('ghi chú'))
    await user.keyboard('/')
    expect(onKey).not.toHaveBeenCalled()
  })

  it('the arrows are left to a filter chip that has the focus, not to a plain button', async () => {
    const onKey = vi.fn()
    const user = userEvent.setup()
    const { getByRole } = render(<Probe onKey={onKey} />)
    await user.click(getByRole('button', { name: 'lọc' }))
    await user.keyboard('{ArrowLeft}')
    expect(onKey).not.toHaveBeenCalled()
    await user.click(getByRole('button', { name: 'nút' }))
    await user.keyboard('{ArrowLeft}')
    expect(onKey).toHaveBeenLastCalledWith('left')
  })

  it('allowInInputs lets a key through while typing; Ctrl+/ is not "/"', async () => {
    const onKey = vi.fn()
    const user = userEvent.setup()
    const { getByLabelText } = render(<Probe onKey={onKey} allowInInputs />)
    await user.click(getByLabelText('ô'))
    await user.keyboard('/')
    expect(onKey).toHaveBeenCalledWith('/')
    onKey.mockClear()
    await user.keyboard('{Control>}/{/Control}')
    expect(onKey).not.toHaveBeenCalled()
  })

  it('allowInDialog lets a key through while a dialog is open; otherwise it is blocked', async () => {
    const onKey = vi.fn()
    const user = userEvent.setup()
    function Two() {
      useShortcut('a', () => onKey('blocked'))
      useShortcut('b', () => onKey('allowed'), { allowInDialog: true })
      return <div role='dialog' aria-label='d' />
    }
    render(<Two />)
    await user.keyboard('ab')
    expect(onKey.mock.calls).toEqual([['allowed']])
  })

  it('ignores keys already handled (defaultPrevented) or during IME composition, but not Esc', () => {
    const onKey = vi.fn()
    render(<Probe onKey={onKey} />)
    const fire = (init: KeyboardEventInit, prevent = false) => {
      const ev = new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true })
      if (prevent) ev.preventDefault()
      document.body.dispatchEvent(ev)
    }
    fire({ key: '/' }, true)
    fire({ key: '/', isComposing: true })
    expect(onKey).not.toHaveBeenCalled()
    fire({ key: 'Escape', isComposing: true })
    expect(onKey).toHaveBeenCalledWith('esc')
  })

  it('stops listening on unmount', async () => {
    const onKey = vi.fn()
    const { unmount } = render(<Probe onKey={onKey} />)
    unmount()
    await userEvent.keyboard('/')
    expect(onKey).not.toHaveBeenCalled()
  })

  it('a handler that returns false leaves the key alone (no preventDefault)', () => {
    function Quiet() {
      useShortcut('Escape', () => false)
      return null
    }
    render(<Quiet />)
    const ev = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
    document.body.dispatchEvent(ev)
    expect(ev.defaultPrevented).toBe(false)
  })

  it('arrow keys on a switch, slider, tab, radio or combobox are not page shortcuts', async () => {
    const onKey = vi.fn()
    const user = userEvent.setup()
    const { getByRole } = render(
      <>
        <Probe onKey={onKey} />
        <button role='switch' aria-checked='false' aria-label='s' />
        <button role='tab' aria-label='t' />
      </>
    )
    await user.click(getByRole('switch'))
    await user.keyboard('{ArrowLeft}')
    getByRole('tab').focus()
    await user.keyboard('{ArrowLeft}')
    expect(onKey).not.toHaveBeenCalled()
    getByRole('button', { name: 'nút' }).focus()
    await user.keyboard('{ArrowLeft}')
    expect(onKey).toHaveBeenCalledWith('left')
    onKey.mockClear()
    getByRole('tab').focus()
    await user.keyboard('/')
    expect(onKey).toHaveBeenCalledWith('/') // a focused tab does not block the other keys
  })
})
