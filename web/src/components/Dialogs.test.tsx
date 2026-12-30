import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { useSession } from '@/app/session'
import { useCommandMenu } from '@/app/command-store'
import { useBranch } from '@/lib/branch-store'
import { useMonth } from '@/lib/month-store'
import { confirmDialog, Dialogs, openPanel } from './Dialogs'

const setup = () => {
  render(
    <>
      <button>opener</button>
      <Dialogs />
    </>
  )
  const opener = screen.getByRole('button', { name: 'opener' })
  opener.focus()
  let answer!: Promise<boolean>
  act(() => {
    answer = confirmDialog({ title: 'Xóa phòng P1?', body: 'Không khôi phục được.', okText: 'Xóa phòng' })
  })
  return { opener, answer }
}

describe('overlay state', () => {
  it('a second confirm resolves the first with false', async () => {
    const first = confirmDialog({ title: 'A', body: 'a', okText: 'OK' })
    render(<Dialogs />)
    const second = confirmDialog({ title: 'B', body: 'b', okText: 'OK' })
    expect(await first).toBe(false)
    await userEvent.keyboard('{Escape}')
    expect(await second).toBe(false)
  })
  it('leaving the signed-in state closes the Ctrl K menu', () => {
    useSession.setState({
      session: { kind: 'in', user: { id: 1, isAdmin: false, pending: 0, email: null, canMail: false } }
    })
    useCommandMenu.setState({ open: true })
    act(() => useSession.setState({ session: { kind: 'login' } }))
    expect(useCommandMenu.getState().open).toBe(false)
  })

  it('leaving the signed-in state drops a pending confirm (false)', async () => {
    useSession.setState({
      session: { kind: 'in', user: { id: 1, isAdmin: false, pending: 0, email: null, canMail: false } }
    })
    render(<Dialogs />)
    const p = confirmDialog({ title: 'A', body: 'a', okText: 'OK' })
    act(() => useSession.setState({ session: { kind: 'login' } }))
    expect(await p).toBe(false)
  })
})

describe('confirmDialog', () => {
  it('shows the texts and puts focus on the safe button', async () => {
    const { answer } = setup()
    const dlg = await screen.findByRole('alertdialog')
    expect(dlg).toHaveTextContent('Xóa phòng P1?')
    expect(dlg).toHaveTextContent('Không khôi phục được.')
    expect(screen.getByRole('button', { name: 'Giữ lại' })).toHaveFocus()
    await userEvent.keyboard('{Escape}') // the open request is app-wide state: leave none behind
    expect(await answer).toBe(false)
  })

  it('resolves true on OK and returns focus to the opener', async () => {
    const { opener, answer } = setup()
    await userEvent.click(await screen.findByRole('button', { name: 'Xóa phòng' }))
    expect(await answer).toBe(true)
    await waitFor(() => expect(opener).toHaveFocus())
  })

  it('resolves false on cancel', async () => {
    const { opener, answer } = setup()
    await userEvent.click(await screen.findByRole('button', { name: 'Giữ lại' }))
    expect(await answer).toBe(false)
    await waitFor(() => expect(opener).toHaveFocus())
  })

  it('resolves false on Esc and returns focus', async () => {
    const { opener, answer } = setup()
    await screen.findByRole('alertdialog')
    await userEvent.keyboard('{Escape}')
    expect(await answer).toBe(false)
    await waitFor(() => expect(opener).toHaveFocus())
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })
})

describe('openPanel', () => {
  it('shows the title and body, closes by handle, and returns focus', async () => {
    render(
      <>
        <button>opener</button>
        <Dialogs />
      </>
    )
    const opener = screen.getByRole('button', { name: 'opener' })
    opener.focus()
    let handle!: { close: () => void }
    act(() => {
      handle = openPanel('Thêm phòng', <input aria-label='Tên phòng' />)
    })
    const dlg = await screen.findByRole('dialog', { name: 'Thêm phòng' })
    expect(dlg).toContainElement(screen.getByLabelText('Tên phòng'))
    act(() => handle.close())
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(screen.queryByLabelText('Tên phòng')).toBeNull()
    expect(opener).toHaveFocus()
  })

  it('Esc closes the panel and focus goes back to the opener', async () => {
    render(
      <>
        <button>opener</button>
        <Dialogs />
      </>
    )
    const opener = screen.getByRole('button', { name: 'opener' })
    opener.focus()
    act(() => {
      openPanel('Sửa', <input aria-label='Tên' />)
    })
    await screen.findByRole('dialog', { name: 'Sửa' })
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(opener).toHaveFocus()
  })
})

describe('panel on a phone (Drawer)', () => {
  const mm = (matches: boolean) =>
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (q) =>
        ({
          matches,
          media: q,
          addEventListener: () => {},
          removeEventListener: () => {},
          addListener: () => {},
          removeListener: () => {},
          dispatchEvent: () => false,
          onchange: null
        }) as MediaQueryList
    )
  afterEach(() => vi.restoreAllMocks())

  it('uses the 767px breakpoint (Tailwind md)', async () => {
    const spy = mm(true)
    render(<Dialogs />)
    act(() => {
      openPanel('Sửa', <p>x</p>)
    })
    await screen.findByRole('dialog', { name: 'Sửa' })
    expect(spy).toHaveBeenCalledWith('(max-width: 767px)')
    await userEvent.keyboard('{Escape}')
  })

  it('opens a drawer, Esc closes it and focus returns to the opener', async () => {
    mm(true)
    render(
      <>
        <button>opener</button>
        <Dialogs />
      </>
    )
    const opener = screen.getByRole('button', { name: 'opener' })
    opener.focus()
    act(() => {
      openPanel('Sửa', <input aria-label='Tên' />)
    })
    const dlg = await screen.findByRole('dialog', { name: 'Sửa' })
    expect(dlg).toHaveAttribute('data-vaul-drawer')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(opener).toHaveFocus()
  })

  it('keeps the typed value when the screen flips after opening', async () => {
    let matches = true
    const listeners = new Set<() => void>()
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (q) =>
        ({
          get matches() {
            return matches
          },
          media: q,
          addEventListener: (_: string, f: () => void) => listeners.add(f),
          removeEventListener: (_: string, f: () => void) => listeners.delete(f),
          dispatchEvent: () => false
        }) as unknown as MediaQueryList
    )
    render(<Dialogs />)
    act(() => {
      openPanel('Sửa', <input aria-label='Tên' />)
    })
    await userEvent.type(await screen.findByLabelText('Tên'), 'P101')
    matches = false
    act(() => listeners.forEach((f) => f()))
    expect(screen.getByLabelText('Tên')).toHaveValue('P101')
    await userEvent.keyboard('{Escape}')
  })

  it('changing the branch closes the open panel and the chosen room, and keeps the month', async () => {
    useBranch.setState({ branchId: 1 })
    useMonth.setState({ month: '2026-10', room: 7 })
    render(<Dialogs />)
    act(() => {
      openPanel('Sửa', <input aria-label='Tên' />)
    })
    await screen.findByLabelText('Tên')
    act(() => useBranch.getState().setBranch(2))
    await waitFor(() => expect(screen.queryByLabelText('Tên')).toBeNull())
    expect(useMonth.getState().room).toBeNull()
    expect(useMonth.getState().month).toBe('2026-10')
  })
})
