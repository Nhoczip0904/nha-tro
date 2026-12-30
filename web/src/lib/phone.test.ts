import { normalPhone, toPhone } from './phone'

it.each([
  ['0912 345 678', '0912345678'],
  ['+84912345678', '0912345678'],
  [' +84 912.345-678 ', '0912345678'],
  ['024 3825 1234', '02438251234']
])('%s is the number %s', (typed, stored) => {
  expect(normalPhone(typed)).toBe(stored)
  expect(toPhone(typed, null)).toBe(stored)
})

it.each(['abc123', '12345', '0912345678x', '0212345678', '0123456789', '09123456789', '+85912345678'])(
  '%s is refused',
  (typed) => {
    expect(normalPhone(typed)).toBeNull()
    expect(toPhone(typed, null)).toBeUndefined()
  }
)

it('blank stays blank; an unchanged old value passes as it is', () => {
  expect(toPhone(' - . ', null)).toBe('')
  expect(normalPhone(null)).toBeNull()
  expect(toPhone('0901 (mẹ)', '0901 (mẹ)')).toBe('0901 (mẹ)')
  expect(toPhone('0901 (bố)', '0901 (mẹ)')).toBeUndefined()
})
