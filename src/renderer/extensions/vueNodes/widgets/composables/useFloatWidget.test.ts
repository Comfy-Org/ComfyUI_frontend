import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { INumericWidget } from '@comfyorg/graph-model/widgets'
import { _for_testing } from '@/renderer/extensions/vueNodes/widgets/composables/useFloatWidget'

vi.mock(import('@/scripts/app'))
vi.mock(import('@/core/graph/widgets/valueControlWidgets'), () => ({
  addValueControlWidgets: vi.fn()
}))

const { onFloatValueChange } = _for_testing

describe('useFloatWidget', () => {
  describe('onFloatValueChange', () => {
    let widget: INumericWidget

    beforeEach(() => {
      widget = {
        type: 'number',
        name: 'test_widget',
        y: 0,
        options: {},
        value: 0
      } as Partial<INumericWidget> as INumericWidget
    })

    it.for([
      {
        input: null,
        min: undefined,
        max: undefined,
        round: undefined,
        expected: 0
      },
      { input: 7.5, min: 1, max: 5, round: undefined, expected: 5 },
      { input: 0.5, min: 1, max: 5, round: undefined, expected: 1 },
      { input: 1.00125, min: 1, max: 5, round: undefined, expected: 1.00125 },
      {
        input: 5.74,
        min: undefined,
        max: undefined,
        round: 0.5,
        expected: 5.74
      },
      { input: 5.3, min: 1, max: 5, round: 0.5, expected: 5 }
    ])(
      'stores $input as $expected with round $round',
      ({ input, min, max, round, expected }) => {
        widget.options.min = min
        widget.options.max = max
        widget.options.round = round
        onFloatValueChange.call(widget, input)
        expect(widget.value).toBe(expected)
      }
    )
  })
})
