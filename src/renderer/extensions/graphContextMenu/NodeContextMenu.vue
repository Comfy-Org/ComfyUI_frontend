<template>
  <Menu
    v-bind="menuProps"
    :items="menuItems"
    :reference="menuReference"
    update-position-strategy="always"
    @activate="captureCanvasState"
  >
    <template #item="{ item, hasSubmenu }">
      <div class="flex w-full items-center gap-2">
        <span
          v-if="getItemColor(item)"
          data-part="menu-item-swatch"
          class="size-5 rounded-full border"
          :style="{ backgroundColor: getItemColor(item) }"
        />
        <i v-else-if="item.icon" :class="item.icon" />
        <span class="flex-1">{{ item.label }}</span>
        <span
          v-if="item.description"
          class="max-w-40 truncate text-xs text-muted-foreground"
        >
          {{ toValue(item.description) }}
        </span>
        <span
          v-if="item.shortcut"
          data-part="menu-shortcut"
          class="ml-auto rounded-sm border bg-secondary p-1 text-xs text-nowrap text-muted-foreground"
        >
          {{ item.shortcut }}
        </span>
        <i
          v-if="hasSubmenu"
          data-part="menu-submenu-indicator"
          class="icon-[lucide--chevron-right] opacity-60"
        />
      </div>
    </template>
  </Menu>
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref, shallowRef, toValue } from 'vue'

import { reportError } from '@comfyorg/telemetry/reportError'
import Menu from '@comfyorg/design-system/menu/Menu'
import { getMenuAnchorPosition } from '@comfyorg/design-system/lib/menu/menuAnchor'
import { usePointMenu } from '@comfyorg/design-system/lib/menu/usePointMenu'
import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'
import {
  registerNodeOptionsInstance,
  useMoreOptionsMenu
} from '@/renderer/extensions/graphContextMenu/useMoreOptionsMenu'
import { createAddNodeMenuItem } from '@/renderer/extensions/graphContextMenu/addNodeMenu'
import {
  projectLegacyMenu,
  projectNodeMenu,
  toLegacyNodeMenu
} from '@/renderer/extensions/graphContextMenu/nodeMenuBoundary'
import { useNodeCustomization } from '@/renderer/extensions/graphContextMenu/useNodeCustomization'
import { graphMenuHooks } from '@/lib/litegraph/src/canvas/graphMenuHooks'
import { withNodeMenuSource } from '@/lib/litegraph/src/canvas/nodeMenuSource'
import type { IContextMenuOptions } from '@/lib/litegraph/src/types/contextMenu'
import { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useSearchBoxStore } from '@/stores/workspace/searchBoxStore'
import { isLGraphNode } from '@/utils/litegraphUtil'

const { menuOptions, invocationContext, bump } = useMoreOptionsMenu()
const { getCurrentShape } = useNodeCustomization()
const canvasStore = useCanvasStore()

function getItemColor(item: MenuItem): string | undefined {
  return 'color' in item && typeof item.color === 'string'
    ? item.color
    : undefined
}

const worldPosition = ref({ x: 0, y: 0 })

const lgCanvas = canvasStore.getCanvas()
const menuReference = {
  contextElement: lgCanvas.canvas,
  getBoundingClientRect() {
    const { scale, offset } = lgCanvas.ds
    const { left, top } = lgCanvas.canvas.getBoundingClientRect()
    return new DOMRect(
      (worldPosition.value.x + offset[0]) * scale + left,
      (worldPosition.value.y + offset[1]) * scale + top,
      1,
      1
    )
  }
}

const menuItems = shallowRef<MenuItem[]>([])

function placeAtEvent(event: Event) {
  if (event.type === 'contextmenu') event.preventDefault()
  const { x, y } = getMenuAnchorPosition(event)
  const { left, top } = lgCanvas.canvas.getBoundingClientRect()
  const { scale, offset } = lgCanvas.ds
  worldPosition.value = {
    x: (x - left) / scale - offset[0],
    y: (y - top) / scale - offset[1]
  }
}

const {
  open: isOpen,
  menuProps,
  show: showMenu,
  hide,
  toggle: toggleMenu
} = usePointMenu(placeAtEvent)

function collectNodeMenu(node: LGraphNode | null | undefined) {
  const source = () =>
    toLegacyNodeMenu(menuOptions.value, getCurrentShape()?.localizedName ?? '')
  const fallback = source()
  if (
    !node ||
    canvasStore.selectedItems.length !== 1 ||
    !isLGraphNode(canvasStore.selectedItems[0])
  ) {
    return fallback
  }
  try {
    return withNodeMenuSource(lgCanvas, source, () =>
      lgCanvas.getNodeMenuOptions(node)
    )
  } catch (error) {
    reportError(error, {
      surface: 'graph',
      errorType: 'error_collecting_node_menu'
    })
    return fallback
  }
}

function prepare() {
  bump()
  const selected = canvasStore.selectedItems.filter(isLGraphNode)
  const node = invocationContext.value
    ? canvasStore.currentGraph?.getNodeById(invocationContext.value.nodeId)
    : selected[0]
  if (node) LGraphCanvas.active_node = node
  menuItems.value = projectNodeMenu(collectNodeMenu(node), node ?? undefined)
}

function show(event: Event) {
  prepare()
  showMenu(event)
}

function toggle(event: Event) {
  if (!isOpen.value) prepare()
  toggleMenu(event)
}

function captureCanvasState() {
  useWorkflowStore().activeWorkflow?.changeTracker.captureCanvasState()
}

function showGraphMenu(
  values: Parameters<typeof projectLegacyMenu>[0],
  options: IContextMenuOptions
) {
  menuItems.value = projectLegacyMenu(values, options)
  if (options.event) showMenu(options.event)
}

onMounted(() => {
  registerNodeOptionsInstance({ toggle, show, hide, isOpen })
  graphMenuHooks.showMenu = showGraphMenu
  graphMenuHooks.addNodeMenuItem = (event, onCreated) =>
    createAddNodeMenuItem(event, {
      onCreated,
      openSearch: onCreated ? undefined : useSearchBoxStore().showAt
    })
})

onUnmounted(() => {
  registerNodeOptionsInstance(null)
  graphMenuHooks.showMenu = undefined
  graphMenuHooks.addNodeMenuItem = undefined
})
</script>
