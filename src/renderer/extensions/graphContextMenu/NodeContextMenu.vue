<template>
  <Menu
    v-bind="menuProps"
    :items="menuItems"
    :label="menuTitle"
    :reference="menuReference"
    :data-menu-look="shouldRenderVueNodes ? undefined : 'classic'"
    update-position-strategy="always"
    @activate="captureCanvasState"
  />
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, ref, shallowRef } from 'vue'

import { reportError } from '@comfyorg/telemetry/reportError'
import { useVueFeatureFlags } from '@/composables/useVueFeatureFlags'
import Menu from '@comfyorg/design-system/menu/Menu'
import { getMenuAnchorPosition } from '@comfyorg/design-system/lib/menu/menuAnchor'
import { usePointMenu } from '@comfyorg/design-system/lib/menu/usePointMenu'
import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'
import {
  registerNodeOptionsInstance,
  useMoreOptionsMenu
} from '@/renderer/extensions/graphContextMenu/useMoreOptionsMenu'
import {
  projectNodeMenu,
  toLegacyNodeMenu
} from '@/renderer/extensions/graphContextMenu/nodeMenuBoundary'
import { useNodeCustomization } from '@/renderer/extensions/graphContextMenu/useNodeCustomization'
import { withNodeMenuSource } from '@/lib/litegraph/src/canvas/nodeMenuSource'
import { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { isLGraphNode } from '@/utils/litegraphUtil'

const { menuOptions, invocationContext, bump } = useMoreOptionsMenu()
const { getCurrentShape } = useNodeCustomization()
const canvasStore = useCanvasStore()
const { shouldRenderVueNodes } = useVueFeatureFlags()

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
const menuTitle = ref<string>()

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
  menuTitle.value = shouldRenderVueNodes.value ? undefined : node?.displayType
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

function showItems(items: MenuItem[], event: Event) {
  menuTitle.value = undefined
  menuItems.value = items
  showMenu(event)
}

onMounted(() => {
  registerNodeOptionsInstance({ toggle, show, showItems, hide, isOpen })
})

onUnmounted(() => {
  registerNodeOptionsInstance(null)
})
</script>
