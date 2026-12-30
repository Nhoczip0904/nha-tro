import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { FeesEditor } from './FeesEditor'

const rows = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `Phí ${i}`, amount: '1000' }))

describe('FeesEditor', () => {
  it('cannot go past 20 rows', async () => {
    render(<FeesEditor initial={rows(19)} label='phòng P1' onChange={() => {}} />)
    const add = screen.getByRole('button', { name: /^\+ Thêm khoản phí\s*phòng P1$/ })
    expect(add).toBeEnabled()
    await userEvent.click(add)
    expect(screen.getAllByPlaceholderText('Số tiền')).toHaveLength(20)
    expect(add).toBeDisabled()
  })

  it('starts disabled when already full, and removing a row enables it again and focuses it', async () => {
    render(<FeesEditor initial={rows(20)} label='phòng P1' onChange={() => {}} />)
    const add = screen.getByRole('button', { name: /^\+ Thêm khoản phí\s*phòng P1$/ })
    expect(add).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'Bỏ khoản phí 3, phòng P1' }))
    expect(add).toBeEnabled()
    expect(add).toHaveFocus()
  })

  it('hands the edited rows to onChange and focuses the new row', async () => {
    const onChange = vi.fn()
    render(<FeesEditor initial={[]} label='phòng P1' onChange={onChange} />)
    await userEvent.click(screen.getByRole('button', { name: /^\+ Thêm khoản phí\s*phòng P1$/ }))
    expect(onChange).toHaveBeenLastCalledWith([{ name: '', amount: '' }])
    const name = screen.getByLabelText('Tên khoản phí 1, phòng P1')
    expect(name).toHaveFocus()
    await userEvent.type(name, 'Wifi')
    await userEvent.type(screen.getByLabelText('Số tiền khoản phí 1, phòng P1'), '50.000')
    expect(onChange).toHaveBeenLastCalledWith([{ name: 'Wifi', amount: '50.000' }])
    await userEvent.click(screen.getByRole('button', { name: 'Bỏ khoản phí 1, phòng P1' }))
    expect(onChange).toHaveBeenLastCalledWith([])
  })
})
