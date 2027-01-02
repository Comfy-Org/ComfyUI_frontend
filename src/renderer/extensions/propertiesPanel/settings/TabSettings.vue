<template>
  <div v-if="nodes.length > 0 && groups.length === 0" class="p-4">
    <NodeSettings :nodes :mode-nodes="nodes" />
  </div>
  <div v-else class="border-t">
    <PropertiesAccordionItem
      v-if="nodes.length > 0"
      class="border-b"
      :label="$t('rightSidePanel.nodes')"
    >
      <NodeSettings :nodes :mode-nodes="nodes" class="p-4" />
    </PropertiesAccordionItem>
    <PropertiesAccordionItem
      v-if="groups.length > 0"
      class="border-b"
      :label="$t('rightSidePanel.groups')"
    >
      <NodeSettings :nodes="groups" class="p-4" />
    </PropertiesAccordionItem>
  </div>
</template>

<script setup lang="ts">
import PropertiesAccordionItem from '@comfyorg/design-system/accordion/PropertiesAccordionItem'

import type { LGraphGroup } from '@/lib/litegraph/src/LGraphGroup'
import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'

import NodeSettings from './NodeSettings.vue'

const { nodes, groups } = defineProps<{
  nodes: LGraphNode[]
  groups: LGraphGroup[]
}>()
</script>
