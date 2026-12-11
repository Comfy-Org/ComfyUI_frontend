import { describe, expect, test } from 'vitest'

import {
  formatNumericWidgetValue,
  precisionFor,
  precisionOption,
  snapSteppedValue,
  snapToRound,
  stepForPrecision
} from '@/lib/litegraph/src/utils/numericWidget'

describe('precisionFor', () => {
  test.for<[string, { round?: unknown; step?: unknown }, number]>([
    ['round wins over step', { round: 0.00001, step: 0.1 }, 5],
    ['quarter round', { round: 0.25, step: 0.01 }, 2],
    ['quarter step without round', { step: 0.25 }, 2],
    ['coarse step', { step: 10 }, 0],
    ['disabled round falls back to step', { round: false, step: 0.01 }, 2],
    ['zero step uses the default step', { step: 0 }, 1],
    ['nothing declared uses the default step', {}, 1]
  ])('%s', ([_label, spec, expected]) => {
    expect(precisionFor(spec)).toBe(expected)
  })
})

describe('precisionOption', () => {
  test.for<[unknown, number | undefined]>([
    [2, 2],
    [2.7, 2],
    [-1, 0],
    [1000, 100],
    [Number.NaN, undefined],
    ['2', undefined],
    [undefined, undefined]
  ])('reads %s as %s', ([value, expected]) => {
    expect(precisionOption(value)).toBe(expected)
  })
})

describe('stepForPrecision', () => {
  test.for<[number, number]>([
    [0, 1],
    [2, 0.01],
    [5, 0.00001]
  ])('%s places step by %s', ([places, expected]) => {
    expect(stepForPrecision(places)).toBe(expected)
  })
})

describe('snapToRound', () => {
  test.for<[number, number, number]>([
    [0.26, 0.25, 0.25],
    [0.75, 0.25, 0.75],
    [0.1 + 0.2, 0.1, 0.3],
    [7.257, 0.01, 7.26]
  ])('snaps %s to the %s grid as %s', ([value, round, expected]) => {
    expect(snapToRound(value, round)).toBe(expected)
  })
})

describe('snapSteppedValue', () => {
  test.for<
    [
      string,
      number,
      number | undefined,
      { round?: unknown; precision?: unknown },
      number
    ]
  >([
    [
      'onto the round grid',
      0.123456 + 0.1,
      0.1,
      { round: 0.05, precision: 2 },
      0.2
    ],
    [
      'onto a round finer than the step',
      0.123456 + 0.1,
      0.1,
      { round: 0.00001, precision: 5 },
      0.22346
    ],
    [
      'to the precision without round',
      0.123456 + 0.1,
      0.1,
      { precision: 1 },
      0.2
    ],
    [
      'keeping a step finer than precision',
      5 + 0.01,
      0.01,
      { precision: 0 },
      5.01
    ],
    ['a quarter step at one decimal', 0.25 + 0.25, 0.25, { precision: 1 }, 0.5],
    ['away float error', 0.1 + 0.2, 0.1, { precision: 1 }, 0.3],
    [
      'away float error in a legacy step',
      0.1 * 0.1 * 3,
      0.1 * 0.1,
      { precision: 2 },
      0.03
    ],
    [
      'onto the round grid with a legacy step',
      0.15000000000000102,
      3 * 0.1,
      { round: 0.05 },
      0.15
    ],
    ['a step finer than 20 decimals', 1e-21, 1e-21, { precision: 20 }, 1e-21],
    ['nothing without step or precision', 0.123456, undefined, {}, 0.123456]
  ])('snaps %s', ([_label, value, step, options, expected]) => {
    expect(snapSteppedValue(value, step, options)).toBe(expected)
  })
})

describe('formatNumericWidgetValue', () => {
  test.for<[string, unknown]>([
    ['symbol', Symbol('legacy')],
    ['object without primitive conversion', Object.create(null)]
  ])('formats %s coercion failures as NaN', ([_label, value]) => {
    expect(formatNumericWidgetValue(value)).toBe('NaN')
  })

  test.for<
    [string, number, number | undefined, string, boolean, string, string]
  >([
    ['whole number', 1, 1, 'en-US', false, '1.0', '1'],
    ['all decimals used', 0.25, 2, 'en-US', false, '0.25', '0.25'],
    ['one trailing zero', 0.5, 2, 'en-US', false, '0.50', '0.5'],
    ['negative zero', -0, 1, 'en-US', false, '0.0', '0'],
    ['float error', 0.1 + 0.2, 2, 'en-US', false, '0.30', '0.3'],
    [
      'typed past precision',
      0.123456,
      2,
      'en-US',
      false,
      '0.123456',
      '0.123456'
    ],
    [
      'tiny typed value',
      0.0000001,
      1,
      'en-US',
      false,
      '0.0000001',
      '0.0000001'
    ],
    [
      'typed past precision with float error',
      1.1 + 2.2,
      1,
      'en-US',
      false,
      '3.3',
      '3.3'
    ],
    ['integer precision', 7, 0, 'en-US', false, '7', '7'],
    [
      'unset precision',
      1000.12345,
      undefined,
      'en-US',
      false,
      '1000.123',
      '1000.123'
    ],
    [
      'unset precision whole number',
      1000,
      undefined,
      'en-US',
      false,
      '1000',
      '1000'
    ],
    ['localized', 1234.5, 2, 'de', false, '1234,50', '1234,5'],
    ['grouped', 12345.5, 2, 'en-US', true, '12,345.50', '12,345.5']
  ])(
    'formats %s padded and trimmed',
    ([_label, value, precision, locale, useGrouping, padded, trimmed]) => {
      expect({
        padded: formatNumericWidgetValue(value, precision, {
          locale,
          useGrouping
        }),
        trimmed: formatNumericWidgetValue(value, precision, {
          locale,
          useGrouping,
          trimZeros: true
        })
      }).toEqual({ padded, trimmed })
    }
  )
})
