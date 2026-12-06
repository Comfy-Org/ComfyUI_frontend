import { describe, expect, it } from 'vitest'

import { addDecimalSteps } from './decimalStep'

describe('addDecimalSteps', () => {
  it.for<[number, number, number, number]>([
    [0.223, 0.001, 1, 0.224],
    [0.4, 0.1, 1, 0.5],
    [1.95, 0.05, 1, 2],
    [0.3, 0.1, -1, 0.2],
    [0.1, 0.05, 4, 0.3],
    [0.00125, 0.1, 1, 0.10125],
    [-0.2, 0.1, 1, -0.1],
    [0.25, 0.1, 0.5, 0.3],
    [1e-8, 2e-8, 3, 7e-8],
    [1e-105, 1e-105, 1, 2e-105],
    [0, Number.MIN_VALUE, 1, Number.MIN_VALUE],
    [Number.MAX_SAFE_INTEGER - 1, 1, 1, Number.MAX_SAFE_INTEGER]
  ])(
    'adds %d + %d * %d exactly as a decimal',
    ([value, step, count, expected]) => {
      expect(addDecimalSteps(value, step, count)).toBe(expected)
    }
  )

  it('does not accumulate residue during repeated forward and reverse steps', () => {
    let value = 0.5
    for (let i = 0; i < 30; i++) value = addDecimalSteps(value, 0.05, 1)
    expect(value).toBe(2)
    for (let i = 0; i < 30; i++) value = addDecimalSteps(value, 0.05, -1)
    expect(value).toBe(0.5)
  })

  it.for([2 ** 60, -(2 ** 60), Number.MAX_SAFE_INTEGER + 1])(
    'preserves native arithmetic for unsafe integer %d',
    (value) => {
      for (const step of [1, 0.05]) {
        for (const count of [104.5, -104.5, 0.5, -0.5, 1]) {
          expect(addDecimalSteps(value, step, count)).toBe(value + step * count)
        }
      }
    }
  )

  it('does not round existing values on a zero displacement', () => {
    expect(addDecimalSteps(0.5000000000000001, 0.05, 0)).toBe(
      0.5000000000000001
    )
  })
})
