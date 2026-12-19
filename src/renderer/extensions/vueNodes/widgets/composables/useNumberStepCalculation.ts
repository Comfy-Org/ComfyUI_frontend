import { computed, toValue } from 'vue'
import type { MaybeRefOrGetter } from 'vue'

import { decimalUnit, divideDecimalByTen } from '@/utils/mathUtil'

interface NumberWidgetOptions {
  step?: number
  step2?: number
  precision?: number
}

export function useNumberStepCalculation(
  optionsArg: MaybeRefOrGetter<NumberWidgetOptions | undefined>,
  precisionArg: MaybeRefOrGetter<number | undefined>,
  returnUndefinedForDefault = false
) {
  return computed(() => {
    const options = toValue(optionsArg)
    const precision = toValue(precisionArg)
    if (options?.step2 !== undefined) {
      return options.step2
    }
    const step = options?.step
    if (step !== undefined && step > 10) {
      return divideDecimalByTen(Number(step))
    }

    if (precision === undefined) {
      return returnUndefinedForDefault ? undefined : 0
    }

    return decimalUnit(precision)
  })
}
