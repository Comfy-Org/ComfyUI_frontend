<template>
  <ContextMenuRoot :modal="false">
    <ContextMenuTrigger as-child :disabled="!showContextMenu">
      <TreeRoot
        v-model:expanded="expandedKeys"
        :items="root.children ?? []"
        :get-key="(item) => item.key"
        :get-children="
          (item) => (item.children?.length ? item.children : undefined)
        "
        class="m-0 min-w-0 p-0 px-2 pb-2"
        @contextmenu="preventEmptyContextMenu"
        @pointerdown="
          $event.pointerType !== 'mouse' && preventEmptyContextMenu($event)
        "
      >
        <TreeVirtualizer
          :key="isCompactTree ? 'compact' : 'default'"
          v-slot="{ item }"
          :estimate-size="isCompactTree ? 56 : 36"
          :text-content="(item) => item.label ?? ''"
        >
          <TreeExplorerV2Node
            :item="
              item as FlattenedItem<RenderedTreeExplorerNode<ComfyNodeDefImpl>>
            "
            @node-click="
              (
                node: RenderedTreeExplorerNode<ComfyNodeDefImpl>,
                e: MouseEvent,
              ) => emit('nodeClick', node, e)
            "
          >
            <template #folder="{ node }">
              <slot name="folder" :node="node" />
            </template>
            <template #node="{ node }">
              <slot name="node" :node="node" />
            </template>
          </TreeExplorerV2Node>
        </TreeVirtualizer>
      </TreeRoot>
    </ContextMenuTrigger>
    <ContextMenuContent>
      <MenuItems :items="menuItems" />
    </ContextMenuContent>
  </ContextMenuRoot>
</template>

<script setup lang="ts">
import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'
import ContextMenuContent from '@comfyorg/design-system/menu/ContextMenuContent'
import MenuItems from '@comfyorg/design-system/menu/MenuItems'
import { useMediaQuery } from '@vueuse/core'
import {
  ContextMenuRoot,
  ContextMenuTrigger,
  TreeRoot,
  TreeVirtualizer,
} from 'reka-ui'
import type { FlattenedItem } from 'reka-ui'
import { computed, provide, ref, toValue } from 'vue'
import { useI18n } from 'vue-i18n'

import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { useNodeBookmarkStore } from '@/stores/nodeBookmarkStore'
import { useSubgraphStore } from '@/stores/subgraphStore'
import type { RenderedTreeExplorerNode } from '@/types/treeExplorerTypes'
import { InjectKeyContextMenuNode } from '@/types/treeExplorerTypes'

import TreeExplorerV2Node from './TreeExplorerV2Node.vue'

const { showContextMenu = false } = defineProps<{
  root: RenderedTreeExplorerNode<ComfyNodeDefImpl>
  showContextMenu?: boolean
}>()

const expandedKeys = defineModel<string[]>('expandedKeys', {
  default: () => [],
})

const emit = defineEmits<{
  nodeClick: [
    node: RenderedTreeExplorerNode<ComfyNodeDefImpl>,
    event: MouseEvent,
  ]
}>()

const contextMenuNode = ref<RenderedTreeExplorerNode<ComfyNodeDefImpl> | null>(
  null,
)
provide(InjectKeyContextMenuNode, contextMenuNode)

const nodeBookmarkStore = useNodeBookmarkStore()
const subgraphStore = useSubgraphStore()
const { t } = useI18n()
const isCompactTree = useMediaQuery('(width < 768px)')

const isCurrentNodeBookmarked = computed(() => {
  const node = contextMenuNode.value
  if (!node?.data) return false
  return nodeBookmarkStore.isBookmarked(node.data)
})

const isCurrentNodeUserBlueprint = computed(() =>
  subgraphStore.isUserBlueprint(contextMenuNode.value?.data?.name),
)

const menuItems = computed<MenuItem[]>(() => {
  const precedingItems: MenuItem[] = [
    {
      label: isCurrentNodeBookmarked.value
        ? t('sideToolbar.nodeLibraryTab.sections.unfavoriteNode')
        : t('sideToolbar.nodeLibraryTab.sections.favoriteNode'),
      icon: isCurrentNodeBookmarked.value
        ? 'icon-[ph--star-fill]'
        : 'icon-[lucide--star]',
      command: handleToggleBookmark,
    },
  ]
  const hasDelete = isCurrentNodeUserBlueprint.value
  const hasPrecedingVisibleItem = precedingItems.some(
    (item) => !item.separator && toValue(item.visible) !== false,
  )
  return [
    ...precedingItems,
    {
      separator: true,
      visible: hasDelete && hasPrecedingVisibleItem,
    },
    {
      label: t('g.edit'),
      icon: 'icon-[lucide--square-pen]',
      visible: hasDelete,
      command: handleEditBlueprint,
    },
    {
      label: t('g.delete'),
      icon: 'icon-[lucide--trash-2]',
      visible: hasDelete,
      class: 'text-destructive',
      command: handleDeleteBlueprint,
    },
  ]
})

function preventEmptyContextMenu(event: Event) {
  if (!contextMenuNode.value?.data) event.preventDefault()
}

function handleToggleBookmark() {
  const node = contextMenuNode.value
  if (node?.data) {
    nodeBookmarkStore.toggleBookmark(node.data)
  }
}

function handleEditBlueprint() {
  const name = contextMenuNode.value?.data?.name
  if (name) {
    void subgraphStore.editBlueprint(name)
  }
}

function handleDeleteBlueprint() {
  const name = contextMenuNode.value?.data?.name
  if (name) {
    void subgraphStore.deleteBlueprint(name)
  }
}
</script>
