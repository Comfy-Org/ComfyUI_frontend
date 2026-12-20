<template>
  <div>
    <Dialog v-model:open="visible">
      <DialogPortal>
        <DialogOverlay />
        <DialogContent
          :class="
            cn(
              'border-0 bg-transparent p-0 shadow-none duration-100',
              useSearchBoxV2
                ? 'w-full max-w-4xl min-w-lg overflow-visible max-md:min-w-0 sm:max-w-4xl'
                : 'w-3/5 max-w-3xl min-w-96 sm:max-w-3xl',
            )
          "
          @pointer-down-outside="
            (e) =>
              onRekaPointerDownOutside(
                { dismissOnPointerDownOutside: dismissable },
                e,
              )
          "
          @escape-key-down="
            (filterVisible || $event.isComposing) && $event.preventDefault()
          "
        >
          <DialogTitle class="sr-only">{{ $t('g.searchNodes') }}</DialogTitle>
          <div v-if="useSearchBoxV2" role="search" class="relative">
            <NodeSearchContent
              :filters="nodeFilters"
              @add-filter="addFilter"
              @remove-filter="removeFilter"
              @add-node="addNode"
              @hover-node="hoveredNodeDef = $event"
              @ask-agent="askAgentAboutSearch"
            />
            <NodePreviewCard
              v-if="hoveredNodeDef && enableNodePreview"
              :key="hoveredNodeDef.name"
              :node-def="hoveredNodeDef"
              :scale-factor="0.625"
              show-category-path
              inert
              class="absolute top-0 left-full ml-3"
            />
          </div>
          <NodeSearchBox
            v-else
            v-model:filter-visible="filterVisible"
            :filters="nodeFilters"
            @keydown.escape="!$event.isComposing && closeDialog()"
            @add-filter="addFilter"
            @remove-filter="removeFilter"
            @add-node="addNode"
          />
        </DialogContent>
      </DialogPortal>
    </Dialog>
  </div>
</template>

<script setup lang="ts">
import { useEventListener, usePointer, useWindowSize } from '@vueuse/core'
import { cn } from '@comfyorg/tailwind-utils'
import { storeToRefs } from 'pinia'
import { computed, ref, toRaw, watch, watchEffect } from 'vue'

import { revealDynamicInputSlot } from '@/core/graph/widgets/revealDynamicInputSlot'
import type { PointTuple as Point } from '@comfyorg/shared-frontend-utils/geometry'
import { onRekaPointerDownOutside } from '@/components/dialog/dialogDismissGuards'
import Dialog from '@comfyorg/design-system/dialog/Dialog'
import DialogContent from '@comfyorg/design-system/dialog/DialogContent'
import DialogOverlay from '@comfyorg/design-system/dialog/DialogOverlay'
import DialogPortal from '@comfyorg/design-system/dialog/DialogPortal'
import DialogTitle from '@comfyorg/design-system/dialog/DialogTitle'
import type { LiteGraphCanvasEvent } from '@/lib/litegraph/src/litegraph'
import { LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import type { CanvasPointerEvent } from '@comfyorg/graph-model/events'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useAskAgentPort } from '@/platform/workflowErrors/askAgentPort'
import {
  nodeSearchAgentContext,
  useCanInstallNodePacks,
} from './nodeSearchAgentContext'
import { useSurveyFeatureTracking } from '@/platform/surveys/useSurveyFeatureTracking'
import { withNodeAddSource } from '@/platform/telemetry/nodeAdded/nodeAddSource'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useLitegraphService } from '@/services/litegraphService'
import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import { useSearchBoxStore } from '@/stores/workspace/searchBoxStore'
import { LinkReleaseTriggerAction } from '@comfyorg/settings-core/searchBoxTypes'
import type { OptionFilterWithValue } from '@/platform/searchRanking/rankedSearch'

import NodePreviewCard from '@/components/node/NodePreviewCard.vue'

import NodeSearchContent from './v2/NodeSearchContent.vue'
import NodeSearchBox from './NodeSearchBox.vue'

let triggerEvent: CanvasPointerEvent | null = null
let listenerController: AbortController | null = null
let disconnectOnReset = false

const settingStore = useSettingStore()
const searchBoxStore = useSearchBoxStore()
const litegraphService = useLitegraphService()
const { trackFeatureUsed } = useSurveyFeatureTracking('node-search')

const { visible, newSearchBoxEnabled, useSearchBoxV2 } =
  storeToRefs(searchBoxStore)
const dismissable = ref(true)
const filterVisible = ref(false)
const hoveredNodeDef = ref<ComfyNodeDefImpl | null>(null)
const { width: windowWidth } = useWindowSize()
const { x: pointerX, y: pointerY, pointerType } = usePointer()
// Minimum viewport width for the preview panel to fit beside the dialog
const MIN_WIDTH_FOR_PREVIEW = 1320
const enableNodePreview = computed(
  () =>
    useSearchBoxV2.value &&
    settingStore.get('Comfy.NodeSearchBoxImpl.NodePreview') &&
    windowWidth.value >= MIN_WIDTH_FOR_PREVIEW,
)
function getNewNodeLocation(): Point {
  return triggerEvent
    ? [triggerEvent.canvasX, triggerEvent.canvasY]
    : litegraphService.getCanvasCenter()
}
const nodeFilters = ref<OptionFilterWithValue<ComfyNodeDefImpl, string>[]>([])
function addFilter(filter: OptionFilterWithValue<ComfyNodeDefImpl, string>) {
  const isDuplicate = nodeFilters.value.some(
    (f) => f.filterDef.id === filter.filterDef.id && f.value === filter.value,
  )
  if (!isDuplicate) nodeFilters.value.push(filter)
}
function removeFilter(filter: OptionFilterWithValue<ComfyNodeDefImpl, string>) {
  nodeFilters.value = nodeFilters.value.filter(
    (f) => toRaw(f) !== toRaw(filter),
  )
}
function clearFilters() {
  nodeFilters.value = []
  filterVisible.value = false
  hoveredNodeDef.value = null
}

function closeDialog() {
  visible.value = false
}

const askAgentPort = useAskAgentPort()
const canInstallPacks = useCanInstallNodePacks()
function askAgentAboutSearch(query: string) {
  closeDialog()
  void askAgentPort.askAgentAboutIssues(
    nodeSearchAgentContext(query, 'node search', {
      canInstallPacks: canInstallPacks.value,
    }),
  )
}
const canvasStore = useCanvasStore()

function addNode(
  nodeDef: ComfyNodeDefImpl,
  dragEvent = (pointerType.value === null ? triggerEvent : null) ??
    new MouseEvent('click', {
      clientX: pointerX.value,
      clientY: pointerY.value,
    }),
) {
  const followCursor = settingStore.get('Comfy.NodeSearchBoxImpl.FollowCursor')
  const node = withNodeAddSource('search_modal', () =>
    litegraphService.addNodeOnGraph(
      nodeDef,
      { pos: getNewNodeLocation() },
      { ghost: useSearchBoxV2.value && followCursor, dragEvent },
    ),
  )
  if (!node) return

  if (disconnectOnReset && triggerEvent) {
    revealSlotForDroppedLink(node)
    canvasStore.getCanvas().linkConnector.connectToNode(node, triggerEvent)
  } else if (!triggerEvent) {
    console.warn('The trigger event was undefined when addNode was called.')
  }

  disconnectOnReset = false

  useWorkflowStore().activeWorkflow?.changeTracker?.captureCanvasState()
  window.requestAnimationFrame(closeDialog)
}

function showSearchBox(e: CanvasPointerEvent | null) {
  if (newSearchBoxEnabled.value) {
    if (e?.pointerType === 'touch') {
      setTimeout(() => {
        showNewSearchBox(e)
      }, 128)
    } else {
      showNewSearchBox(e)
    }
  } else {
    canvasStore.getCanvas().showSearchBox(e)
  }
}

function getFirstLink() {
  return canvasStore.getCanvas().linkConnector.renderLinks.at(0)
}

/**
 * Node search offers nodes whose socket for the dragged type only exists under
 * an unselected DynamicCombo option. Both link-release paths -- the search box
 * and the context menu -- must ask for that option before connecting, or the
 * link is dropped with only a console warning.
 */
function revealSlotForDroppedLink(node: LGraphNode) {
  const link = getFirstLink()
  const droppedType = link?.fromSlot.type?.toString()
  if (link?.toType === 'input' && droppedType) {
    revealDynamicInputSlot(node, droppedType)
  }
}

const nodeDefStore = useNodeDefStore()
function showNewSearchBox(e: CanvasPointerEvent | null) {
  trackFeatureUsed()
  const firstLink = getFirstLink()
  if (firstLink) {
    const filter =
      firstLink.toType === 'input'
        ? nodeDefStore.nodeSearchService.inputTypeFilter
        : nodeDefStore.nodeSearchService.outputTypeFilter

    const dataType = firstLink.fromSlot.type?.toString() ?? ''
    addFilter({
      filterDef: filter,
      value: dataType,
    })
  }

  visible.value = true
  triggerEvent = e

  // Prevent the dialog from being dismissed immediately
  dismissable.value = false
  setTimeout(() => {
    dismissable.value = true
  }, 300)
}

function showContextMenu(e: CanvasPointerEvent) {
  const firstLink = getFirstLink()
  if (!firstLink) return

  const { node, fromSlot, toType } = firstLink
  const commonOptions = {
    e,
    allow_searchbox: true,
    showSearchBox: () => {
      if (newSearchBoxEnabled.value) cancelResetOnContextClose()
      else disconnectOnReset = false
      showSearchBox(e)
    },
  }
  const afterRerouteId = firstLink.fromReroute?.id
  const connectionOptions =
    toType === 'input'
      ? { nodeFrom: node, slotFrom: fromSlot, afterRerouteId }
      : { nodeTo: node, slotTo: fromSlot, afterRerouteId }

  const canvas = canvasStore.getCanvas()
  const menu = canvas.showConnectionMenu({
    ...connectionOptions,
    ...commonOptions,
  })

  if (!menu) {
    console.warn('No menu was returned from showConnectionMenu')
    return
  }

  triggerEvent = e
  listenerController = new AbortController()
  const { signal } = listenerController
  const options = { once: true, signal }

  // Connect the node after it is created via context menu
  useEventListener(
    canvas.canvas,
    'connect-new-default-node',
    (createEvent) => {
      if (!(createEvent instanceof CustomEvent)) {
        console.error('Invalid event')
        return
      }

      const node: unknown = createEvent.detail?.node
      if (!(node instanceof LGraphNode)) {
        console.error('Invalid node')
        return
      }

      disconnectOnReset = false
      createEvent.preventDefault()
      revealSlotForDroppedLink(node)
      canvas.linkConnector.connectToNode(node, e)
    },
    options,
  )

  // Reset when the context menu is closed
  const cancelResetOnContextClose = useEventListener(
    menu.controller.signal,
    'abort',
    reset,
    options,
  )
}

// Disable litegraph's default behavior of release link and search box.
watchEffect(() => {
  const { canvas } = canvasStore
  if (!canvas) return

  LiteGraph.release_link_on_empty_shows_menu = false
  canvas.allow_searchbox = false

  useEventListener(
    canvas.linkConnector.events,
    'dropped-on-canvas',
    handleDroppedOnCanvas,
  )
})

function canvasEventHandler(e: LiteGraphCanvasEvent) {
  if (e.detail.subType === 'empty-double-click') {
    showSearchBox(e.detail.originalEvent)
  } else if (e.detail.subType === 'group-double-click') {
    const group = e.detail.group
    const [_, y] = group.pos
    const relativeY = e.detail.originalEvent.canvasY - y
    // Show search box if the click is NOT on the title bar
    if (relativeY > group.titleHeight) {
      showSearchBox(e.detail.originalEvent)
    }
  }
}

const linkReleaseAction = computed(() =>
  settingStore.get('Comfy.LinkRelease.Action'),
)

const linkReleaseActionShift = computed(() =>
  settingStore.get('Comfy.LinkRelease.ActionShift'),
)

// Prevent normal LinkConnector reset (called by CanvasPointer.finally)
function preventDefault(e: Event) {
  return e.preventDefault()
}
function cancelNextReset(e: CustomEvent<CanvasPointerEvent>) {
  e.preventDefault()

  const canvas = canvasStore.getCanvas()
  canvas.linkConnector.state.snapLinksPos = [e.detail.canvasX, e.detail.canvasY]
  useEventListener(canvas.linkConnector.events, 'reset', preventDefault, {
    once: true,
  })
}

function handleDroppedOnCanvas(e: CustomEvent<CanvasPointerEvent>) {
  disconnectOnReset = true
  const action = e.detail.shiftKey
    ? linkReleaseActionShift.value
    : linkReleaseAction.value
  switch (action) {
    case LinkReleaseTriggerAction.SEARCH_BOX:
      if (newSearchBoxEnabled.value) cancelNextReset(e)
      else e.preventDefault()
      showSearchBox(e.detail)
      break
    case LinkReleaseTriggerAction.CONTEXT_MENU:
      cancelNextReset(e)
      showContextMenu(e.detail)
      break
    case LinkReleaseTriggerAction.NO_ACTION:
    default:
      break
  }
}

// Resets litegraph state
function reset() {
  listenerController?.abort()
  listenerController = null
  triggerEvent = null

  const canvas = canvasStore.getCanvas()
  canvas.linkConnector.events.removeEventListener('reset', preventDefault)
  if (disconnectOnReset) canvas.linkConnector.disconnectLinks()

  canvas.linkConnector.reset()
  canvas.setDirty(true, true)
}

// Reset connecting links when the search box is closed
watch(visible, () => {
  if (visible.value) return
  clearFilters()
  reset()
})

useEventListener(document, 'litegraph:canvas', canvasEventHandler)
defineExpose({ showSearchBox })
</script>
