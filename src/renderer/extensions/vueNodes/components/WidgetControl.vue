<template>
  <div :data-node-tooltip="widget.tooltipText" data-node-tooltip-side="top">
    <component
      :is="widget.vueComponent"
      :model-value="widget.value"
      :widget-id="widget.widgetId"
      :display-label
      :node-id
      :node-type
      :node-title
      :invalid="widget.hasError"
      :aria-invalid="widget.hasError || undefined"
      :class="cn('col-span-full', widget.hasError && 'font-bold')"
      @update:model-value="widget.updateHandler"
      @contextmenu="widget.handleContextMenu"
      @removed="emit('removed', $event)"
    />
  </div>
</template>

<script setup lang="ts">
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { cn } from '@comfyorg/tailwind-utils'

import type { WidgetGridItem } from '@/renderer/extensions/vueNodes/types/widgetGrid'

const { widget, displayLabel, nodeId, nodeType, nodeTitle } = defineProps<{
  widget: WidgetGridItem
  displayLabel?: string
  nodeId?: NodeId
  nodeType?: string
  nodeTitle?: string
}>()

const emit = defineEmits<{ removed: [name: string] }>()
</script>
