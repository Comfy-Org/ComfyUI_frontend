import { toValue } from 'vue'
import type { MaybeRefOrGetter, Ref } from 'vue'
import { useI18n } from 'vue-i18n'

import type { IWidgetOptions } from '@comfyorg/graph-model/widgets'
import { snapSteppedValue } from '@/lib/litegraph/src/utils/numericWidget'
import { evaluateInput } from '@/lib/litegraph/src/utils/widget'

const KEY_STEPS: Partial<Record<string, number>> = {
  ArrowUp: 1,
  ArrowDown: -1,
  PageUp: 10,
  PageDown: -10,
}

/** Writes slider and key steps to `modelValue` snapped to the widget's round or step, and clamped to its range. */
export function useSliderStepping(
  modelValue: Ref<number>,
  options: MaybeRefOrGetter<IWidgetOptions>,
  step: MaybeRefOrGetter<number | undefined>,
) {
  const { locale } = useI18n()

  function slideTo(value: number) {
    const { min = -Infinity, max = Infinity } = toValue(options)
    const snapped = snapSteppedValue(value, toValue(step), toValue(options))
    modelValue.value = Math.min(max, Math.max(min, snapped))
  }

  function stepByKey(event: KeyboardEvent) {
    const count = KEY_STEPS[event.key]
    const size = toValue(step)
    if (count === undefined || size === undefined || event.isComposing) return
    event.preventDefault()
    event.stopPropagation()
    slideTo(draftValue(event) + count * size)
  }

  function draftValue({ target }: KeyboardEvent) {
    const draft =
      target instanceof HTMLInputElement
        ? evaluateInput(target.value, [locale.value, ...navigator.languages])
        : undefined
    return draft === undefined || Number.isNaN(draft) ? modelValue.value : draft
  }

  return { slideTo, stepByKey }
}
