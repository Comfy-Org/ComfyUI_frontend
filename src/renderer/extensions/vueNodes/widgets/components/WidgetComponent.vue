<script setup lang="ts">
import { computed } from 'vue'

import { widgetLive } from '@/renderer/extensions/vueNodes/widgets/widgetEntity'
import { isComponentWidget } from '@/scripts/domWidget'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import type { WidgetValue } from '@comfyorg/graph-model/widgetValue'

const { widgetId, modelValue } = defineProps<{
  widgetId: WidgetId
  modelValue: WidgetValue
}>()
const emit = defineEmits<{
  'update:modelValue': [value: WidgetValue]
}>()
const componentWidget = computed(() => {
  const widget = widgetLive(widgetId)?.widget
  return widget && isComponentWidget(widget) ? widget : null
})
</script>

<template>
  <component
    :is="componentWidget.component"
    v-if="componentWidget"
    :widget="componentWidget"
    :model-value="modelValue"
    v-bind="componentWidget.props"
    class="size-full"
    @update:model-value="emit('update:modelValue', $event)"
  />
</template>
