<script setup lang="ts">
import { computed } from 'vue'

import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { resolveWidgetFromHostNode } from '@/renderer/extensions/vueNodes/widgets/utils/resolvePromotedWidget'
import { isComponentWidget } from '@/scripts/domWidget'
import type { NodeId } from '@/types/nodeId'
import type { SimplifiedWidget } from '@/types/simplifiedWidget'

const { nodeId, widget } = defineProps<{
  nodeId: NodeId
  widget: SimplifiedWidget
}>()
const canvasStore = useCanvasStore()
const componentWidget = computed(() => {
  const host = canvasStore.canvas?.graph?.getNodeById(nodeId)
  const resolved = resolveWidgetFromHostNode(host ?? undefined, widget.name)
  return resolved && isComponentWidget(resolved.widget) ? resolved.widget : null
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
