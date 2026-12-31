<script setup lang="ts">
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import { cn } from '@comfyorg/tailwind-utils'
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import ScrubableNumberInput from '@/components/common/ScrubableNumberInput.vue'
import {
  formatNumericWidgetValue,
  precisionOption,
  snapSteppedValue,
} from '@/lib/litegraph/src/utils/numericWidget'
import { evaluateInput } from '@/lib/litegraph/src/utils/widget'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useNumberStepCalculation } from '@/renderer/extensions/vueNodes/widgets/composables/useNumberStepCalculation'
import {
  useWidgetBorderStyle,
  widgetLabel,
  widgetName,
  widgetOptions,
} from '@/renderer/extensions/vueNodes/widgets/widgetEntity'
import {
  INPUT_EXCLUDED_PROPS,
  filterWidgetProps,
} from '@/utils/widgetPropFilter'

import WidgetLayoutFieldLabel from './layout/WidgetLayoutFieldLabel.vue'

const { locale } = useI18n()
const inputId = useId()

const { widgetId, displayLabel, rootClass } = defineProps<{
  widgetId: WidgetId
  displayLabel?: string
  rootClass?: string
}>()

const options = computed(() => widgetOptions(widgetId))
const borderStyle = useWidgetBorderStyle(() => widgetId)

const modelValue = defineModel<number>({ default: 0 })

const displayValue = computed(() => {
  const value = modelValue.value
  if ((value as unknown) === '' || !isFinite(value)) return `${value}`

  return formatNumericWidgetValue(value, precision.value, {
    locale: locale.value,
    useGrouping: useGrouping.value,
    trimZeros: trimZeros.value,
  })
})

const displayGroupSeparator = computed(
  () =>
    new Intl.NumberFormat(locale.value)
      .formatToParts(1111111)
      .find(({ type }) => type === 'group')?.value,
)

function parseValue(raw: string): number | undefined {
  const separator = displayGroupSeparator.value
  const ungrouped =
    useGrouping.value && separator ? raw.replaceAll(separator, '') : raw
  if (ungrouped.trim() === '' && raw.trim() !== '') return undefined
  return evaluateInput(ungrouped, [locale.value, ...navigator.languages])
}

interface NumericWidgetOptions {
  min: number
  max: number
  step?: number
  step2?: number
  precision?: number
  disabled?: boolean
  useGrouping?: boolean
}

const filteredProps = computed(() => {
  const filtered = filterWidgetProps(options.value, INPUT_EXCLUDED_PROPS)
  return filtered as Partial<NumericWidgetOptions>
})

const disabled = computed(() => options.value.disabled ?? false)

const precision = computed(() => precisionOption(options.value.precision))
const trimZeros = computed(() =>
  useSettingStore().get('Comfy.TrimFloatTrailingZeros'),
)

const step = useNumberStepCalculation(options, precision)

function snapStep(value: number) {
  return snapSteppedValue(value, step.value, options.value)
}

const useGrouping = computed(() => {
  return options.value.useGrouping === true
})

const sliderClip = computed(() => {
  const { max, min, step } = filteredProps.value
  if (
    min === undefined ||
    max === undefined ||
    step === undefined ||
    (max - min) / step >= 100
  )
    return undefined
  const ratio = (modelValue.value - min) / (max - min)
  return `inset(0 ${100 - Math.round(ratio * 100)}% 0 0)`
})

const inputAttrs = computed(() => ({
  id: inputId,
  'aria-label': widgetLabel(widgetId) || widgetName(widgetId),
  'aria-valuenow': modelValue.value,
  'aria-valuemin': filteredProps.value.min,
  'aria-valuemax': filteredProps.value.max,
  role: 'spinbutton',
  tabindex: 0,
}))
</script>

<template>
  <ScrubableNumberInput
    v-model="modelValue"
    data-testid="widget-number-row"
    :min="filteredProps.min"
    :max="filteredProps.max"
    :step
    :display-value
    :disabled
    :parse-value
    :snap-step
    :input-attrs
    :class="cn('cursor-ew-resize touch-pan-y', borderStyle, rootClass)"
    @pointerdown.stop
    @pointermove.stop
    @pointerup.stop
  >
    <template #label>
      <WidgetLayoutFieldLabel
        :widget-id
        :display-label
        :input-id
        class="pl-2"
        data-leading
      />
    </template>
    <template #between><slot name="between" /></template>
    <template #background>
      <div
        v-if="sliderClip !== undefined"
        class="pointer-events-none absolute inset-0 -z-10 rounded-md bg-foreground/10"
        :style="{ clipPath: sliderClip }"
      />
    </template>
    <slot />
  </ScrubableNumberInput>
</template>
