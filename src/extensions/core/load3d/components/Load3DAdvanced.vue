<template>
  <Load3D
    :widget="widget"
    :node-id="nodeId"
    :can-use-recording="false"
    :can-use-hdri="false"
    :can-use-background-image="false"
  />
</template>

<script setup lang="ts">
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { ComponentWidget } from '@comfyorg/litegraph/types/domWidget'

import Load3D from '@/extensions/core/load3d/components/Load3D.vue'

defineProps<{
  widget?: ComponentWidget<string[]>
  nodeId?: NodeId
}>()
</script>
