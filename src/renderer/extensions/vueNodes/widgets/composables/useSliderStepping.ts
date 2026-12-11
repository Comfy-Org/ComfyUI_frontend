import { toValue } from 'vue'
import type { MaybeRefOrGetter, Ref } from 'vue'

import type { IWidgetOptions } from '@comfyorg/graph-model/widgets'
import { snapSteppedValue } from '@/lib/litegraph/src/utils/numericWidget'

const KEY_STEPS: Partial<Record<string, number>> = {
  ArrowUp: 1,
  ArrowDown: -1,
  PageUp: 10,
  PageDown: -10
}

/** Writes slider and key steps to `modelValue` snapped to the widget's round or step, and clamped to its range. */
export function useSliderStepping(
  modelValue: Ref<number>,
  options: MaybeRefOrGetter<IWidgetOptions>,
  step: MaybeRefOrGetter<number | undefined>
) {
  function slideTo(value: number) {
    const { min = -Infinity, max = Infinity } = toValue(options)
    const snapped = snapSteppedValue(value, toValue(step), toValue(options))
    modelValue.value = Math.min(max, Math.max(min, snapped))
  }

  function stepByKey(event: KeyboardEvent) {
    const count = KEY_STEPS[event.key]
    const size = toValue(step)
    if (count === undefined || size === undefined) return
    event.preventDefault()
    event.stopPropagation()
    slideTo(modelValue.value + count * size)
  }

  return { slideTo, stepByKey }
}
