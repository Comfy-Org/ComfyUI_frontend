<template>
  <WidgetLayoutField :widget-id :display-label :input-id fill-width>
    <template #between><slot name="between" /></template>
    <div
      :class="
        cn(
          WidgetInputBaseClass,
          'flex items-center gap-2 pr-2 pl-3 not-disabled:bg-transparent not-disabled:hover:bg-muted',
          useWidgetHeight(),
        )
      "
    >
      <Slider
        :model-value="[modelValue]"
        v-bind="filteredProps"
        class="grow text-xs"
        :step
        :aria-label="widgetName(widgetId)"
        @update:model-value="updateLocalValue"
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
import Slider from '@comfyorg/design-system/slider/Slider'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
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
import {
  STANDARD_EXCLUDED_PROPS,
  filterWidgetProps,
} from '@/utils/widgetPropFilter'

import { WidgetInputBaseClass } from './layout'
import WidgetLayoutField from './layout/WidgetLayoutField.vue'

const { widgetId, displayLabel } = defineProps<{
  widgetId: WidgetId
  displayLabel?: string
}>()

const options = computed(() => widgetOptions(widgetId))

const modelValue = defineModel<number>({ default: 0 })
const inputId = useId()

const filteredProps = computed(() =>
  filterWidgetProps(options.value, STANDARD_EXCLUDED_PROPS),
)

const precision = computed(() => precisionOption(options.value.precision))
const trimZeros = computed(() =>
  useSettingStore().get('Comfy.TrimFloatTrailingZeros'),
)

const step = useNumberStepCalculation(options, precision, true)
const { slideTo, stepByKey } = useSliderStepping(modelValue, options, step)

function updateLocalValue(newValue: number[] | undefined) {
  if (newValue?.length) slideTo(newValue[0])
}
</script>
