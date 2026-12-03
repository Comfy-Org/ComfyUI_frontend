<script setup lang="ts">
import { computed, ref, useTemplateRef } from 'vue'

import {
  widgetLabel,
  widgetName
} from '@/renderer/extensions/vueNodes/widgets/widgetEntity'
import { useHideLayoutField } from '@/types/widgetTypes'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'

const { widgetId, displayLabel, inputId } = defineProps<{
  widgetId: WidgetId
  displayLabel?: string
  inputId?: string
}>()

const hideLayoutField = useHideLayoutField()
const label = computed(
  () => displayLabel ?? (widgetLabel(widgetId) || widgetName(widgetId))
)

const labelElement = useTemplateRef<HTMLLabelElement>('labelElement')
const isTruncated = ref(false)

function measureTruncation() {
  const el = labelElement.value
  isTruncated.value = !!el && el.scrollWidth > el.clientWidth
}
</script>

<template>
  <label
    v-if="!hideLayoutField"
    ref="labelElement"
    :for="inputId"
    :data-node-tooltip-title="isTruncated ? label : undefined"
    class="max-w-fit min-w-0 flex-1 cursor-[inherit] content-center-safe truncate text-node-foreground select-none"
    data-part="widget-label"
    data-testid="widget-layout-field-label"
    @pointerenter="measureTruncation"
  >
    {{ label }}
  </label>
</template>
