import { useState } from 'react'
import { fireEvent, render, screen } from '@testing-library/react'
import { formatDate, today } from '@/lib/calc'
import { DateInput } from './forms'

const field = () => screen.getByLabelText<HTMLInputElement>('Ngày')
const Wrapped = (props: { min?: string; max?: string }) => {
  const [value, set] = useState('')
  return (
    <>
      <DateInput aria-label='Ngày' value={value} onChange={(e) => set(e.target.value)} {...props} />
      <button onClick={() => set('2026-06-01')}>set</button>
    </>
  )
}
const type = (value: string) => fireEvent.change(field(), { target: { value } })

describe('DateInput limits are refused in Vietnamese', () => {
  it('a future date', () => {
    render(<Wrapped />)
    type('2999-01-01')
    expect(field().checkValidity()).toBe(false)
    expect(field().validationMessage).toBe(`Chọn ngày không sau ${formatDate(today())}.`)
  })
  it('a date before the earliest, and fine again once corrected by code', () => {
    render(<Wrapped min='2026-05-01' max='2100-12-31' />)
    type('2026-04-30')
    expect(field().checkValidity()).toBe(false)
    expect(field().validationMessage).toBe('Chọn ngày từ 01/05/2026 trở đi.')
    fireEvent.click(screen.getByRole('button', { name: 'set' }))
    expect(field().checkValidity()).toBe(true)
    expect(field().validationMessage).toBe('')
  })
})
