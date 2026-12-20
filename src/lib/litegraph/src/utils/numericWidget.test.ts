import { afterEach, describe, expect, test, vi } from 'vitest'

import {
  formatNumericWidgetValue,
  precisionFor,
  precisionOption,
  snapSteppedValue,
} from '@/lib/litegraph/src/utils/numericWidget'

describe('precisionFor', () => {
  test.for<[string, { round?: unknown; step?: unknown }, number]>([
    ['round wins over step', { round: 0.00001, step: 0.1 }, 5],
    ['quarter round', { round: 0.25, step: 0.01 }, 2],
    ['quarter step without round', { step: 0.25 }, 2],
    ['coarse step', { step: 10 }, 0],
    ['disabled round falls back to step', { round: false, step: 0.01 }, 2],
    ['zero step uses the default step', { step: 0 }, 1],
    ['nothing declared uses the default step', {}, 1],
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
    [undefined, undefined],
  ])('reads %s as %s', ([value, expected]) => {
    expect(precisionOption(value)).toBe(expected)
  })
})

describe('snapSteppedValue', () => {
  test.for<
    [
      string,
      number,
      number | undefined,
      { round?: unknown; precision?: unknown },
      number,
    ]
  >([
    [
      'onto the round grid',
      0.123456 + 0.1,
      0.1,
      { round: 0.05, precision: 2 },
      0.2,
    ],
    [
      'onto a round finer than the step',
      0.123456 + 0.1,
      0.1,
      { round: 0.00001, precision: 5 },
      0.22346,
    ],
    [
      'to the precision without round',
      0.123456 + 0.1,
      0.1,
      { precision: 1 },
      0.2,
    ],
    [
      'keeping a step finer than precision',
      5 + 0.01,
      0.01,
      { precision: 0 },
      5.01,
    ],
    ['a positive decimal tie', 0.15, 0.1, { precision: 1 }, 0.2],
    ['a negative decimal tie', -0.15, 0.1, { precision: 1 }, -0.2],
    ['a negative grid tie', -0.15, 0.1, { round: 0.1 }, -0.1],
    ['a grid tie nearest zero', -0.05, 0.1, { round: 0.1 }, 0],
    ['just below the tie', 0.14999999999999997, 0.1, { round: 0.1 }, 0.1],
    ['a quarter step at one decimal', 0.25 + 0.25, 0.25, { precision: 1 }, 0.5],
    ['away float error', 0.1 + 0.2, 0.1, { precision: 1 }, 0.3],
    [
      'away float error in a legacy step',
      0.1 * 0.1 * 3,
      0.1 * 0.1,
      { precision: 2 },
      0.03,
    ],
    [
      'onto the round grid with a legacy step',
      0.15000000000000102,
      3 * 0.1,
      { round: 0.05 },
      0.15,
    ],
    ['a step finer than 20 decimals', 1e-21, 1e-21, { precision: 20 }, 1e-21],
    ['nothing without step or precision', 0.123456, undefined, {}, 0.123456],
  ])('snaps %s', ([_label, value, step, options, expected]) => {
    expect(snapSteppedValue(value, step, options)).toBe(expected)
  })
})

const formatCases: [
  string,
  number,
  number | undefined,
  string,
  boolean,
  string,
  string,
][] = [
  ['whole number', 1, 1, 'en-US', false, '1.0', '1'],
  ['all decimals used', 0.25, 2, 'en-US', false, '0.25', '0.25'],
  ['one trailing zero', 0.5, 2, 'en-US', false, '0.50', '0.5'],
  ['negative zero', -0, 1, 'en-US', false, '0.0', '0'],
  ['float error', 0.1 + 0.2, 2, 'en-US', false, '0.30', '0.3'],
  ['typed past precision', 0.123456, 2, 'en-US', false, '0.123456', '0.123456'],
  ['tiny typed value', 0.0000001, 1, 'en-US', false, '0.0000001', '0.0000001'],
  [
    'typed past precision with float error',
    1.1 + 2.2,
    1,
    'en-US',
    false,
    '3.3',
    '3.3',
  ],
  ['integer precision', 7, 0, 'en-US', false, '7', '7'],
  [
    'unset precision',
    1000.12345,
    undefined,
    'en-US',
    false,
    '1000.123',
    '1000.123',
  ],
  [
    'unset precision whole number',
    1000,
    undefined,
    'en-US',
    false,
    '1000',
    '1000',
  ],
  ['localized', 1234.5, 2, 'de', false, '1234,50', '1234,5'],
  ['grouped', 12345.5, 2, 'en-US', true, '12,345.50', '12,345.5'],
]

describe('formatNumericWidgetValue', () => {
  test.for<[string, unknown]>([
    ['symbol', Symbol('legacy')],
    ['object without primitive conversion', Object.create(null)],
  ])('formats %s coercion failures as NaN', ([_label, value]) => {
    expect(formatNumericWidgetValue(value)).toBe('NaN')
  })

  test.for(formatCases)(
    'formats %s padded and trimmed',
    ([_label, value, precision, locale, useGrouping, padded, trimmed]) => {
      expect({
        padded: formatNumericWidgetValue(value, precision, {
          locale,
          useGrouping,
        }),
        trimmed: formatNumericWidgetValue(value, precision, {
          locale,
          useGrouping,
          trimZeros: true,
        }),
      }).toEqual({ padded, trimmed })
    },
  )

  test('omits the minus sign on a value that rounds to zero', () => {
    expect(formatNumericWidgetValue(-0, 2)).toBe('0.00')
    expect(formatNumericWidgetValue(-1e-101, 2)).toBe('0.00')
    expect(formatNumericWidgetValue(-0.25, 2)).toBe('-0.25')
  })
})

describe("on engines without signDisplay 'negative'", () => {
  async function loadWithoutNegativeSignDisplay() {
    const NativeNumberFormat = Intl.NumberFormat
    function LegacyNumberFormat(
      locales?: string | string[],
      options?: Intl.NumberFormatOptions,
    ) {
      if (options?.signDisplay === 'negative')
        throw new RangeError('invalid value "negative" for option signDisplay')
      return new NativeNumberFormat(locales, options)
    }
    vi.stubGlobal('Intl', { ...Intl, NumberFormat: LegacyNumberFormat })
    vi.resetModules()
    return await import('@/lib/litegraph/src/utils/numericWidget')
  }

  afterEach(() => {
    vi.resetModules()
  })

  test('leaves signDisplay out of the format options', async () => {
    const { numericFormatOptions } = await loadWithoutNegativeSignDisplay()
    const options = numericFormatOptions(2)
    expect(options).not.toHaveProperty('signDisplay')
    expect(() => new Intl.NumberFormat('en-US', options)).not.toThrow()
  })

  test.for(formatCases)(
    'formats %s padded and trimmed',
    async ([
      _label,
      value,
      precision,
      locale,
      useGrouping,
      padded,
      trimmed,
    ]) => {
      const { formatNumericWidgetValue } =
        await loadWithoutNegativeSignDisplay()
      expect({
        padded: formatNumericWidgetValue(value, precision, {
          locale,
          useGrouping,
        }),
        trimmed: formatNumericWidgetValue(value, precision, {
          locale,
          useGrouping,
          trimZeros: true,
        }),
      }).toEqual({ padded, trimmed })
    },
  )

  test('omits the minus sign on a value that rounds to zero', async () => {
    const { formatNumericWidgetValue } = await loadWithoutNegativeSignDisplay()
    expect(formatNumericWidgetValue(-0, 2)).toBe('0.00')
    expect(formatNumericWidgetValue(-1e-101, 2)).toBe('0.00')
    expect(formatNumericWidgetValue(-1e-101, 2, { trimZeros: true })).toBe('0')
    expect(formatNumericWidgetValue(-0.25, 2)).toBe('-0.25')
    expect(formatNumericWidgetValue(-3, 0)).toBe('-3')
  })
})
