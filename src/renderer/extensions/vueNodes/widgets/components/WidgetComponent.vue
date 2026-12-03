<script setup lang="ts">
import { computed } from 'vue'

import { widgetLive } from '@/renderer/extensions/vueNodes/widgets/widgetEntity'
import { isComponentWidget } from '@/scripts/domWidget'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'

const { widgetId } = defineProps<{
  widgetId: WidgetId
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
    :model-value="componentWidget.value"
    v-bind="componentWidget.props"
    class="size-full"
    @update:model-value="componentWidget.value = $event"
  />
</template>
