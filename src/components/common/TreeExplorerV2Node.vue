<template>
  <TreeItem
    v-slot="{ isExpanded, handleToggle, handleSelect }"
    :value="item.value"
    :level="item.level"
    as-child
  >
    <!-- Node -->
    <div
      v-if="item.value.type === 'node'"
      v-bind="$attrs"
      :class="cn(treeItemClass, 'overflow-hidden max-md:h-14')"
      :style="treeItemIndent(item.level)"
      draggable="true"
      @click.stop="handleClick($event, handleToggle, handleSelect)"
      @contextmenu="handleContextMenu"
      @pointerdown="handleContextMenu"
      @mouseenter="handleMouseEnter"
      @mouseleave="handleMouseLeave"
      @dragstart="handleDragStart"
      @dragend="handleDragEnd"
    >
      <i class="icon-[comfy--node] text-muted-foreground" />
      <span
        class="min-w-0 flex-1 truncate max-md:line-clamp-2 max-md:wrap-break-word max-md:whitespace-normal"
      >
        <slot name="node" :node="item.value">
          {{ item.value.label }}
        </slot>
      </span>
      <div class="flex shrink-0 items-center gap-0.5 max-md:hidden">
        <Button
          v-if="isUserBlueprint"
          variant="muted-textonly"
          size="icon-sm"
          class="opacity-0 group-hover/tree-node:opacity-100"
          :aria-label="$t('g.delete')"
          @click.stop="deleteBlueprint"
        >
          <i class="icon-[lucide--trash-2] bg-destructive" />
        </Button>
        <Button
          v-if="isUserBlueprint"
          variant="muted-textonly"
          size="icon-sm"
          class="opacity-0 group-hover/tree-node:opacity-100"
          :aria-label="$t('g.edit')"
          @click.stop="editBlueprint"
        >
          <i class="icon-[lucide--square-pen]" />
        </Button>
        <Button
          variant="muted-textonly"
          size="icon-sm"
          class="opacity-0 group-hover/tree-node:opacity-100"
          :aria-label="$t('icon.bookmark')"
          @click.stop="toggleBookmark"
        >
          <i :class="isBookmarked ? 'pi pi-bookmark-fill' : 'pi pi-bookmark'" />
        </Button>
      </div>
    </div>

    <!-- Folder -->
    <div
      v-else
      v-bind="$attrs"
      :class="cn(treeItemClass, 'overflow-hidden max-md:h-14')"
      :style="treeItemIndent(item.level)"
      @click.stop="handleClick($event, handleToggle, handleSelect)"
      @contextmenu="clearContextMenuNode"
      @pointerdown="clearContextMenuNode"
    >
      <i
        v-if="item.hasChildren"
        :class="
          cn(
            'icon-[lucide--chevron-down] text-muted-foreground transition-transform',
            !isExpanded && '-rotate-90',
          )
        "
      />
      <i :class="cn(item.value.icon, 'text-muted-foreground')" />
      <span
        class="min-w-0 flex-1 truncate max-md:line-clamp-2 max-md:wrap-break-word max-md:whitespace-normal"
      >
        <slot name="folder" :node="item.value">
          {{ item.value.label }}
        </slot>
      </span>
    </div>
  </TreeItem>

  <Teleport
    v-if="
      canHover && showPreview && item.value.type === 'node' && item.value.data
    "
    to="body"
  >
    <div ref="previewRef" :style="nodePreviewStyle">
      <NodePreviewCard :node-def="item.value.data as ComfyNodeDefImpl" />
    </div>
  </Teleport>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import {
  treeItemClass,
  treeItemIndent,
} from '@comfyorg/design-system/lib/tree/treeStyles'
import { cn } from '@comfyorg/tailwind-utils'
import { useMediaQuery } from '@vueuse/core'
import type { FlattenedItem } from 'reka-ui'
import { TreeItem } from 'reka-ui'
import { computed, inject, useTemplateRef } from 'vue'

import NodePreviewCard from '@/components/node/NodePreviewCard.vue'
import { useNodePreviewAndDrag } from '@/composables/node/useNodePreviewAndDrag'
import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { useNodeBookmarkStore } from '@/stores/nodeBookmarkStore'
import { useSubgraphStore } from '@/stores/subgraphStore'
import { InjectKeyContextMenuNode } from '@/types/treeExplorerTypes'
import type { RenderedTreeExplorerNode } from '@/types/treeExplorerTypes'

defineOptions({
  inheritAttrs: false,
})

const { item } = defineProps<{
  item: FlattenedItem<RenderedTreeExplorerNode<ComfyNodeDefImpl>>
}>()

const emit = defineEmits<{
  nodeClick: [
    node: RenderedTreeExplorerNode<ComfyNodeDefImpl>,
    event: MouseEvent,
  ]
}>()

const contextMenuNode = inject(InjectKeyContextMenuNode)
const nodeBookmarkStore = useNodeBookmarkStore()
const subgraphStore = useSubgraphStore()
const previewRef = useTemplateRef('previewRef')
const canHover = useMediaQuery('(hover: hover)')

const nodeDef = computed(() => item.value.data)

const isBookmarked = computed(() => {
  if (!nodeDef.value) return false
  return nodeBookmarkStore.isBookmarked(nodeDef.value)
})

const isUserBlueprint = computed(() =>
  subgraphStore.isUserBlueprint(nodeDef.value?.name),
)

function toggleBookmark() {
  if (nodeDef.value) {
    nodeBookmarkStore.toggleBookmark(nodeDef.value)
  }
}

function deleteBlueprint() {
  if (nodeDef.value) {
    void subgraphStore.deleteBlueprint(nodeDef.value.name)
  }
}
const editBlueprint = async () => {
  if (!nodeDef.value) {
    console.error('Failed to edit subgraph blueprint lacking backing node data')
    return
  }
  await useSubgraphStore().editBlueprint(nodeDef.value.name)
}

const {
  showPreview,
  nodePreviewStyle,
  handleMouseEnter: baseHandleMouseEnter,
  handleMouseLeave,
  handleDragStart: baseHandleDragStart,
  handleDragEnd,
} = useNodePreviewAndDrag(nodeDef, previewRef)

function handleClick(
  e: MouseEvent,
  handleToggle: () => void,
  handleSelect: () => void,
) {
  handleSelect()
  if (item.value.type === 'folder') {
    handleToggle()
  }
  emit('nodeClick', item.value, e)
}

function handleContextMenu() {
  if (contextMenuNode) {
    contextMenuNode.value = item.value
  }
}

function clearContextMenuNode() {
  if (contextMenuNode) {
    contextMenuNode.value = null
  }
}

function handleMouseEnter(e: MouseEvent) {
  if (item.value.type !== 'node') return
  baseHandleMouseEnter(e)
}

function handleDragStart(e: DragEvent) {
  if (item.value.type !== 'node' || !item.value.data) return
  baseHandleDragStart(e)
}
</script>
