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

    it('should not round values when round option is not set', () => {
      widget.options.round = undefined
      onFloatValueChange.call(widget, 5.7)
      expect(widget.value).toBe(5.7)
    })

    it.for([
      { input: null, min: undefined, max: undefined, expected: 0 },
      { input: 7.5, min: 1, max: 5, expected: 5 },
      { input: 0.5, min: 1, max: 5, expected: 1 },
      { input: 1.00125, min: 1, max: 5, expected: 1.00125 }
    ])(
      'stores $input as $expected when no round option is set',
      ({ input, min, max, expected }) => {
        widget.options.min = min
        widget.options.max = max
        onFloatValueChange.call(widget, input)
        expect(widget.value).toBe(expected)
      }
    )

    it('should round values based on round option', () => {
      widget.options.round = 0.5
      onFloatValueChange.call(widget, 5.7)
      expect(widget.value).toBe(5.5)

      widget.options.round = 0.1
      onFloatValueChange.call(widget, 5.74)
      expect(widget.value).toBe(5.7)

      widget.options.round = 1
      onFloatValueChange.call(widget, 5.7)
      expect(widget.value).toBe(6)
    })

    it('should respect min and max constraints after rounding', () => {
      widget.options.round = 0.5
      widget.options.min = 1
      widget.options.max = 5

      onFloatValueChange.call(widget, 0.7)
      expect(widget.value).toBe(1)

      onFloatValueChange.call(widget, 5.3)
      expect(widget.value).toBe(5)

      onFloatValueChange.call(widget, 3.6)
      expect(widget.value).toBe(3.5)
    })

    it('should handle Number.EPSILON for precision issues', () => {
      widget.options.round = 0.1

      onFloatValueChange.call(widget, 1.35)
      expect(
        widget.value,
        'without Number.EPSILON, 1.35 / 0.1 is 13.499999999999998 and rounds to 1.3'
      ).toBeCloseTo(1.4, 10)

      onFloatValueChange.call(widget, 2.95)
      expect(widget.value).toBeCloseTo(3, 10)
    })
  })
})
