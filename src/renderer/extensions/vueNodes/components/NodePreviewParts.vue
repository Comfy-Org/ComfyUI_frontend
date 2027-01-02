<template>
  <div class="flex min-h-0 flex-1 flex-col gap-1">
    <div
      v-for="part in parts"
      :key="part.kind === 'live' ? `live:${part.source}` : `media:${part.type}`"
      class="flex min-h-0 flex-1 flex-col"
    >
      <LivePreview
        v-if="part.kind === 'live'"
        :image-url="part.url"
        :fits-container
      />
      <NodeContent
        v-else
        :node-id
        :source-execution-id
        :media="part"
        :full-resolution
        :sole-image
        :fits-container
      />
    </div>
  </div>
</template>

<script setup lang="ts">
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'

import type { NodePreviewPart } from '@/systems/nodePreviewSystem'

import LivePreview from './LivePreview.vue'
import NodeContent from './NodeContent.vue'

const { fitsContainer = false } = defineProps<{
  parts: readonly NodePreviewPart[]
  nodeId?: NodeId
  sourceExecutionId?: NodeExecutionId
  fullResolution?: boolean
  soleImage?: boolean
  fitsContainer?: boolean
}>()
</script>
