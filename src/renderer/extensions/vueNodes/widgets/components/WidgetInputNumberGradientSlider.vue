<template>
  <WidgetLayoutField :widget-id :display-label :input-id fill-width>
    <template #between><slot name="between" /></template>
    <div
      :class="
        cn(
          WidgetInputBaseClass,
          'flex items-center gap-2 pr-2 pl-3 not-disabled:bg-transparent',
          useWidgetHeight(),
        )
      "
    >
      <GradientSlider
        :model-value="modelValue"
        :stops="gradientStops"
        :min="options.min ?? 0"
        :max="options.max ?? 100"
        :step
        :disabled="options.disabled"
        :aria-label="widgetName(widgetId)"
        class="min-w-0 flex-1"
        @update:model-value="slideTo"
      />
      <NumberField
        v-model="modelValue"
        :step
        :min="options.min"
        :max="options.max"
        :disabled="options.disabled"
        :format-options="
          numericFormatOptions(precision, { trimZeros, value: modelValue })
        "
        class="h-auto w-auto shrink-0 bg-transparent focus-within:ring-0 hover:bg-transparent"
        @keydown.capture="stepByKey"
      >
        <NumberFieldInput
          :id="inputId"
          :aria-label="widgetName(widgetId)"
          class="field-sizing-content w-auto max-w-16 flex-none text-right text-xs"
        />
      </NumberField>
    </div>
  </WidgetLayoutField>
</template>

<script setup lang="ts">
import NumberField from '@comfyorg/design-system/number-field/NumberField'
import NumberFieldInput from '@comfyorg/design-system/number-field/NumberFieldInput'
import GradientSlider from '@comfyorg/design-system/slider/GradientSlider'
import type { ColorStop } from '@comfyorg/graph-model/interfaces'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import type {
  IWidgetGradientSliderOptions,
  IWidgetOptions,
} from '@comfyorg/graph-model/widgets'
import { cn } from '@comfyorg/tailwind-utils'
import { computed, useId } from 'vue'

import {
  numericFormatOptions,
  precisionOption,
} from '@/lib/litegraph/src/utils/numericWidget'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useNumberStepCalculation } from '@/renderer/extensions/vueNodes/widgets/composables/useNumberStepCalculation'
import { useSliderStepping } from '@/renderer/extensions/vueNodes/widgets/composables/useSliderStepping'
import {
  widgetName,
  widgetOptions,
} from '@/renderer/extensions/vueNodes/widgets/widgetEntity'
import { useWidgetHeight } from '@/types/widgetTypes'

import { WidgetInputBaseClass } from './layout'
import WidgetLayoutField from './layout/WidgetLayoutField.vue'

const DEFAULT_GRADIENT_STOPS: ColorStop[] = [
  { offset: 0, color: [0, 0, 0] },
  { offset: 1, color: [255, 255, 255] },
]

const { widgetId, displayLabel } = defineProps<{
  widgetId: WidgetId
  displayLabel?: string
}>()

const options = computed<
  IWidgetOptions & Pick<IWidgetGradientSliderOptions, 'gradient_stops'>
>(() => widgetOptions(widgetId))

const modelValue = defineModel<number>({ default: 0 })
const inputId = useId()

const gradientStops = computed<ColorStop[]>(() => {
  const stops = options.value.gradient_stops
  if (stops && stops.length >= 2) return stops
  return DEFAULT_GRADIENT_STOPS
})

const precision = computed(() => precisionOption(options.value.precision))
const trimZeros = computed(() =>
  useSettingStore().get('Comfy.TrimFloatTrailingZeros'),
)

const step = useNumberStepCalculation(options, precision, true)
const { slideTo, stepByKey } = useSliderStepping(modelValue, options, step)
</script>
