<template>
  <Menu
    v-bind="menuProps"
    :items="menuItems"
    :label="menuTitle"
    :reference="menuReference"
    :data-menu-look="classicLook ? 'classic' : undefined"
    update-position-strategy="always"
    @activate="
      useWorkflowStore().activeWorkflow?.changeTracker.captureCanvasState()
    "
  />
</template>

<script setup lang="ts">
import { getMenuAnchorPosition } from '@comfyorg/design-system/lib/menu/menuAnchor'
import type { MenuItem } from '@comfyorg/design-system/lib/menu/types'
import { usePointMenu } from '@comfyorg/design-system/lib/menu/usePointMenu'
import Menu from '@comfyorg/design-system/menu/Menu'
import { reportError } from '@comfyorg/telemetry/reportError'
import { computed, onMounted, onUnmounted, ref, shallowRef } from 'vue'

import { useVueFeatureFlags } from '@/composables/useVueFeatureFlags'
import { resolveNodeDefText } from '@/i18n'
import { withNodeMenuSource } from '@/lib/litegraph/src/canvas/nodeMenuSource'
import { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import {
  projectNodeMenu,
  toLegacyNodeMenu,
} from '@/renderer/extensions/graphContextMenu/nodeMenuBoundary'
import {
  registerNodeOptionsInstance,
  useMoreOptionsMenu,
} from '@/renderer/extensions/graphContextMenu/useMoreOptionsMenu'
import { useNodeCustomization } from '@/renderer/extensions/graphContextMenu/useNodeCustomization'
import { isLGraphNode } from '@/utils/litegraphUtil'

const { menuOptions, invocationContext, bump } = useMoreOptionsMenu()
const { getCurrentShape } = useNodeCustomization()
const canvasStore = useCanvasStore()
const { shouldRenderVueNodes } = useVueFeatureFlags()
const settingStore = useSettingStore()
const classicStyle = computed(
  () => settingStore.get('Comfy.NodeMenu.Style') === 'classic',
)
const classicLook = computed(
  () => !shouldRenderVueNodes.value || classicStyle.value,
)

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
      1,
    )
  },
}

const menuItems = shallowRef<MenuItem[]>([])
const menuTitle = ref<string>()

const CLASSIC_CURSOR_INSET = 10
const CLASSIC_TITLE_HEIGHT = 20

function classicMenuOrigin({ x, y }: { x: number; y: number }) {
  const titleHeight = menuTitle.value ? CLASSIC_TITLE_HEIGHT : 0
  return {
    x: x - CLASSIC_CURSOR_INSET,
    y: y - CLASSIC_CURSOR_INSET - titleHeight,
  }
}

function opensBeforeRelease(event: Event) {
  return event.type === 'contextmenu'
}

function placeAtEvent(event: Event) {
  if (event.type === 'contextmenu') event.preventDefault()
  const anchor = getMenuAnchorPosition(event)
  const { x, y } =
    classicStyle.value && !opensBeforeRelease(event)
      ? classicMenuOrigin(anchor)
      : anchor
  const { left, top } = lgCanvas.canvas.getBoundingClientRect()
  const { scale, offset } = lgCanvas.ds
  worldPosition.value = {
    x: (x - left) / scale - offset[0],
    y: (y - top) / scale - offset[1],
  }
}

const {
  open: isOpen,
  menuProps,
  show: showMenu,
  hide,
  toggle: toggleMenu,
} = usePointMenu(placeAtEvent)

function collectNodeMenu(node: LGraphNode | null | undefined) {
  const source = () =>
    toLegacyNodeMenu(menuOptions.value, getCurrentShape()?.localizedName ?? '')
  const fallback = source()
  if (!node) return fallback
  try {
    return withNodeMenuSource(lgCanvas, source, () =>
      lgCanvas.getNodeMenuOptions(node),
    )
  } catch (error) {
    reportError(error, {
      surface: 'graph',
      errorType: 'error_collecting_node_menu',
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
  menuTitle.value =
    classicLook.value && node
      ? resolveNodeDefText('display_name', node.displayType)
      : undefined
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

function showItems(items: MenuItem[], event: Event, title?: string) {
  menuTitle.value = title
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
