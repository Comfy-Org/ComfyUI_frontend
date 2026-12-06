import { describe, expect, test } from 'vitest'

import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import type { IWidgetOptions } from '@/lib/litegraph/src/litegraph'
import {
  evaluateInput,
  getWidgetStep,
  resolveNodeRootGraphId
} from '@/lib/litegraph/src/litegraph'
import { formatNumericWidgetValue } from '@/lib/litegraph/src/utils/widget'

describe('getWidgetStep', () => {
  test('should return step2 when available', () => {
    const options: IWidgetOptions = {
      step2: 0.5,
      step: 20
    }

    expect(getWidgetStep(options)).toBe(0.5)
  })

  test('should calculate from step when step2 is not available', () => {
    const options: IWidgetOptions = {
      step: 20
    }

    expect(getWidgetStep(options)).toBe(2) // 20 * 0.1 = 2
  })

  test.for<[number, number]>([
    [3, 0.3],
    [1.7, 0.17],
    [10.7, 1.07],
    [17, 1.7],
    [1e-8, 1e-9],
    [1e21, 1e20]
  ])('converts legacy step %d to %d without residue', ([step, expected]) => {
    expect(getWidgetStep({ step })).toBe(expected)
  })

  test('should use default step value of 10 when neither step2 nor step is provided', () => {
    const options: IWidgetOptions = {}

    expect(getWidgetStep(options)).toBe(1) // 10 * 0.1 = 1
  })
  // Zero value is not allowed for step, fallback to 1.
  test('should handle zero values correctly', () => {
    const optionsWithZeroStep2: IWidgetOptions = {
      step2: 0,
      step: 20
    }

    expect(getWidgetStep(optionsWithZeroStep2)).toBe(2)

    const optionsWithZeroStep: IWidgetOptions = {
      step: 0
    }

    expect(getWidgetStep(optionsWithZeroStep)).toBe(1)
  })
})

describe('formatNumericWidgetValue', () => {
  test.for<[string, unknown]>([
    ['symbol', Symbol('legacy')],
    ['object without primitive conversion', Object.create(null)]
  ])('formats %s coercion failures as NaN', ([_label, value]) => {
    expect(formatNumericWidgetValue(value)).toBe('NaN')
  })
})

type GraphIdNode = Pick<LGraphNode, 'graph'>

describe('resolveNodeRootGraphId', () => {
  test('returns node rootGraph id when node belongs to a graph', () => {
    const node = {
      graph: {
        rootGraph: {
          id: 'subgraph-root-id'
        }
      }
    } as GraphIdNode

    expect(resolveNodeRootGraphId(node)).toBe('subgraph-root-id')
  })

  test('returns fallback graph id when node graph is missing', () => {
    const node = {
      graph: null
    } as GraphIdNode

    expect(resolveNodeRootGraphId(node, 'app-root-id')).toBe('app-root-id')
  })
})

describe('evaluateInput', () => {
  test.for<[string, number]>([
    ['42', 42],
    ['3.14', 3.14],
    ['-7', -7],
    ['0', 0]
  ])('plain number: "%s" = %d', ([input, expected]) => {
    expect(evaluateInput(input)).toBe(expected)
  })

  test.for<[string, number]>([
    ['2+3', 5],
    ['(4+2)*3', 18],
    ['3.14*2', 6.28],
    ['10/2+3', 8]
  ])('expression: "%s" = %d', ([input, expected]) => {
    expect(evaluateInput(input)).toBe(expected)
  })

  test.for<[string, string[], number]>([
    ['1,25', ['de-DE'], 1.25],
    ['1.25', ['de-DE'], 1.25],
    ['1.000,5', ['de-DE'], 1000.5],
    ['1.000.000', ['de-DE'], 1000000],
    ['1,000,000', ['en-US', 'nl-NL'], 1000000],
    ['1,5*2', ['de-DE'], 3],
    ['1\u202f000,5', ['fr-FR'], 1000.5],
    ['1,000.5', ['en-US'], 1000.5],
    ['1,25', ['en-US', 'nl-NL'], 1.25],
    ['۱۲٫۷۵', ['fa'], 12.75],
    ['۱٬۰۰۰', ['fa'], 1000],
    ['\u200e−۳٫۵', ['fa'], -3.5],
    ['۲*۴', ['fa'], 8],
    ['\u200e-5', ['he'], -5]
  ])('"%s" in %j = %d', ([input, locales, expected]) => {
    expect(evaluateInput(input, locales)).toBe(expected)
  })

  test.for<[string, string[]]>([
    ['1,000,000', ['fr-FR']],
    ['1.000,5', ['fr-FR']],
    ['1.2.3', ['en-US']],
    [',', ['en-US']],
    ['\u200e', ['fa']]
  ])(
    'rejects "%s" in %j, which is not a number in those locales',
    ([input, locales]) => {
      expect(evaluateInput(input, locales)).toBeUndefined()
    }
  )

  test('empty string returns 0 (Number("") === 0)', () => {
    expect(evaluateInput('')).toBe(0)
  })

  test.for(['abc', 'hello world'])(
    'invalid input returns undefined: "%s"',
    (input) => {
      expect(evaluateInput(input)).toBeUndefined()
    }
  )

  test('division by zero returns undefined', () => {
    expect(evaluateInput('1/0')).toBeUndefined()
  })

  test('0/0 returns undefined (NaN is filtered)', () => {
    expect(evaluateInput('0/0')).toBeUndefined()
  })

  test('scientific notation via Number() fallback', () => {
    expect(evaluateInput('1e5')).toBe(100000)
  })

  test('hex notation via Number() fallback', () => {
    expect(evaluateInput('0xff')).toBe(255)
  })

  test.for(['Infinity', '-Infinity'])(
    '"%s" returns undefined (non-finite rejected)',
    (input) => {
      expect(evaluateInput(input)).toBeUndefined()
    }
  )
})
