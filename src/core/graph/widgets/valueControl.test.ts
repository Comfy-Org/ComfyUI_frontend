import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import { describe, expect, it, vi } from 'vitest'

import { useSettingStore } from '@/platform/settings/settingStore'

import { IS_CONTROL_WIDGET } from './controlWidgetMarker'
import {
  computeNextControlledValue,
  isValueControlWidget,
} from './valueControl'

const makeNumberWidget = (
  value: number,
  options: Partial<IBaseWidget['options']> = {},
): IBaseWidget =>
  ({
    type: 'number',
    name: 'seed',
    value,
    options,
  }) as unknown as IBaseWidget

const makeComboWidget = (
  value: string | number,
  values: (string | number)[],
): IBaseWidget =>
  ({
    type: 'combo',
    name: 'choice',
    value,
    options: { values },
  }) as unknown as IBaseWidget

describe('isValueControlWidget', () => {
  it('returns true for a marked widget with both lifecycle hooks', () => {
    const widget = {
      [IS_CONTROL_WIDGET]: true,
      beforeQueued: () => {},
      afterQueued: () => {},
    } as unknown as IBaseWidget
    expect(isValueControlWidget(widget)).toBe(true)
  })

  it('returns false when the marker symbol is missing', () => {
    const widget = {
      beforeQueued: () => {},
      afterQueued: () => {},
    } as unknown as IBaseWidget
    expect(isValueControlWidget(widget)).toBe(false)
  })

  it('returns false when lifecycle hooks are missing', () => {
    const widget = {
      [IS_CONTROL_WIDGET]: true,
    } as unknown as IBaseWidget
    expect(isValueControlWidget(widget)).toBe(false)
  })
})

describe('computeNextControlledValue (number)', () => {
  it('returns undefined for fixed mode', () => {
    expect(
      computeNextControlledValue(makeNumberWidget(5), 'fixed'),
    ).toBeUndefined()
  })

  it('increments by step2', () => {
    const widget = makeNumberWidget(5, { min: 0, max: 100, step2: 2 })
    expect(computeNextControlledValue(widget, 'increment')).toBe(7)
  })

  it('decrements by step2', () => {
    const widget = makeNumberWidget(5, { min: 0, max: 100, step2: 3 })
    expect(computeNextControlledValue(widget, 'decrement')).toBe(2)
  })

  it('clamps to max on increment', () => {
    const widget = makeNumberWidget(99, { min: 0, max: 100, step2: 5 })
    expect(computeNextControlledValue(widget, 'increment')).toBe(100)
  })

  it('clamps to min on decrement', () => {
    const widget = makeNumberWidget(1, { min: 0, max: 100, step2: 5 })
    expect(computeNextControlledValue(widget, 'decrement')).toBe(0)
  })

  it.for([
    { value: 0.2, round: 0.01, expected: 0.3 },
    { value: 0.123456, round: 0.05, expected: 0.2 },
  ])(
    'snaps a float stepped from $value to the declared round $round',
    ({ value, round, expected }) => {
      const widget = makeNumberWidget(value, {
        min: 0,
        max: 10,
        step2: 0.1,
        round,
        precision: 2,
      })
      expect(computeNextControlledValue(widget, 'increment')).toBe(expected)
    },
  )

  it('randomizes within range using a seeded random', () => {
    const widget = makeNumberWidget(0, { min: 10, max: 20, step2: 1 })
    vi.spyOn(Math, 'random').mockReturnValue(0.5)
    expect(computeNextControlledValue(widget, 'randomize')).toBe(15)
  })

  it('returns undefined when target value is not numeric', () => {
    const widget = {
      type: 'number',
      name: 'seed',
      value: 'not a number',
      options: {},
    } as unknown as IBaseWidget
    expect(computeNextControlledValue(widget, 'increment')).toBeUndefined()
  })
})

describe('computeNextControlledValue (combo)', () => {
  it.for([
    { vueNodes: true, caseInsensitive: true, expected: 'Beta.pt' },
    { vueNodes: true, caseInsensitive: false, expected: 'alpha.pt' },
    { vueNodes: false, caseInsensitive: true, expected: 'alpha.pt' },
  ])(
    'increments alpha.pt to $expected with Nodes 2.0 $vueNodes and case-insensitive sorting $caseInsensitive',
    ({ vueNodes, caseInsensitive, expected }) => {
      const settings = useSettingStore()
      settings.settingValues['Comfy.VueNodes.Enabled'] = vueNodes
      settings.settingValues['Comfy.VueNodes.CaseInsensitiveModelSort'] =
        caseInsensitive
      const widget = makeComboWidget('alpha.pt', [
        'Beta.pt',
        'Zeta.pt',
        'alpha.pt',
      ])

      expect(computeNextControlledValue(widget, 'increment')).toBe(expected)
    },
  )

  it('increments a zero-valued numeric combo to the next option', () => {
    const widget = makeComboWidget(0, [0, 1, 2])

    expect(computeNextControlledValue(widget, 'increment')).toBe(1)
  })

  it('increments a numeric combo to the next option', () => {
    const widget = makeComboWidget(8, [6, 8, 10])
    const result = computeNextControlledValue(widget, 'increment')

    expect(result).toBe(10)
  })

  it('increments numeric options when the persisted value is a string', () => {
    const widget = makeComboWidget('8', [6, 8, 10])
    const result = computeNextControlledValue(widget, 'increment')

    expect(result).toBe(10)
  })

  it('increments string options when the persisted value is a number', () => {
    const widget = makeComboWidget(8, ['6', '8', '10'])
    const result = computeNextControlledValue(widget, 'increment')

    expect(result).toBe('10')
  })

  it('prefers an exact option over a string-equivalent option', () => {
    const widget = makeComboWidget('1', [1, '1', 2])
    const result = computeNextControlledValue(widget, 'increment')

    expect(result).toBe(2)
  })

  it('wraps a numeric combo past the end on increment-wrap', () => {
    const widget = makeComboWidget(10, [6, 8, 10])
    const result = computeNextControlledValue(widget, 'increment-wrap')

    expect(result).toBe(6)
  })

  it('decrements a numeric combo', () => {
    const widget = makeComboWidget(8, [6, 8, 10])
    const result = computeNextControlledValue(widget, 'decrement')

    expect(result).toBe(6)
  })

  it('selects the seeded index when randomizing a numeric combo', () => {
    const widget = makeComboWidget(6, [6, 8, 10])
    vi.spyOn(Math, 'random').mockReturnValue(0.6)

    const result = computeNextControlledValue(widget, 'randomize')

    expect(result).toBe(8)
  })

  it('matches numeric combo filters against stringified options', () => {
    const widget = makeComboWidget(1, [1, 10, 20])
    const result = computeNextControlledValue(widget, 'increment', {
      comboFilter: '1',
    })

    expect(result).toBe(10)
  })

  it('cycles to the next value on increment', () => {
    const widget = makeComboWidget('a', ['a', 'b', 'c'])
    expect(computeNextControlledValue(widget, 'increment')).toBe('b')
  })

  it('clamps at the end on increment without wrap', () => {
    const widget = makeComboWidget('c', ['a', 'b', 'c'])
    expect(computeNextControlledValue(widget, 'increment')).toBe('c')
  })

  it('wraps to first value on increment-wrap past the end', () => {
    const widget = makeComboWidget('c', ['a', 'b', 'c'])
    expect(computeNextControlledValue(widget, 'increment-wrap')).toBe('a')
  })

  it('cycles to the previous value on decrement', () => {
    const widget = makeComboWidget('b', ['a', 'b', 'c'])
    expect(computeNextControlledValue(widget, 'decrement')).toBe('a')
  })

  it('randomizes by index', () => {
    const widget = makeComboWidget('a', ['a', 'b', 'c', 'd'])
    vi.spyOn(Math, 'random').mockReturnValue(0.6)
    expect(computeNextControlledValue(widget, 'randomize')).toBe('c')
  })

  it('applies a substring filter', () => {
    const widget = makeComboWidget('apple', ['apple', 'banana', 'apricot'])
    expect(
      computeNextControlledValue(widget, 'increment', { comboFilter: 'ap' }),
    ).toBe('apricot')
  })

  it('applies a regex filter when wrapped in slashes', () => {
    const widget = makeComboWidget('foo1', ['foo1', 'bar', 'foo2'])
    expect(
      computeNextControlledValue(widget, 'increment', { comboFilter: '/foo/' }),
    ).toBe('foo2')
  })

  it('steps within a folder in the order of the whole list', () => {
    const settings = useSettingStore()
    settings.settingValues['Comfy.VueNodes.Enabled'] = true
    settings.settingValues['Comfy.VueNodes.CaseInsensitiveModelSort'] = true
    const widget = makeComboWidget('sdxl/B.pt', [
      'sdxl/B.pt',
      'other/z.pt',
      'sdxl/a.pt',
      'sdxl/c.pt',
    ])

    expect(
      computeNextControlledValue(widget, 'increment-wrap', {
        directory: ['sdxl'],
      }),
    ).toBe('sdxl/a.pt')
  })

  it('returns undefined when the filter eliminates all values', () => {
    const widget = makeComboWidget('a', ['a', 'b'])
    expect(
      computeNextControlledValue(widget, 'increment', { comboFilter: 'zzz' }),
    ).toBeUndefined()
  })
})
