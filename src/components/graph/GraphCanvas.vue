<template>
  <div class="absolute inset-0 isolate" :inert="projectSwitch.isSwitching">
    <canvas
      id="graph-canvas"
      ref="canvasRef"
      tabindex="1"
      class="absolute inset-0 size-full touch-none bg-(image:--bg-img) bg-cover bg-center bg-no-repeat"
    />
    <SelectionResizeHandles v-if="comfyAppReady" />
    <TransformPane
      v-if="shouldRenderVueNodes && comfyApp.canvas && comfyAppReady"
      ref="transformPaneRef"
      :canvas="comfyApp.canvas"
      :inert="canvasStore.isPickingNodes"
      @wheel.capture="canvasInteractions.forwardEventToCanvas"
      @pointerdown.capture="forwardPointerDownPanEvent"
      @pointerup.capture="forwardPointerUpPanEvent"
      @pointermove.capture="forwardPointerMovePanEvent"
      @keydown="forwardKeyDownToCanvas"
    >
      <KeepAlive v-for="nodeData in allNodes" :key="nodeData.id">
        <LGraphNode
          v-if="activeNodeIds.has(nodeData.id)"
          :node-data
          :data-node-id="nodeData.id"
        />
      </KeepAlive>
    </TransformPane>
    <LinkOverlayCanvas
      v-if="shouldRenderVueNodes && comfyApp.canvas && comfyAppReady"
      :canvas="comfyApp.canvas"
      @ready="onLinkOverlayReady"
      @dispose="onLinkOverlayDispose"
    />
    <template v-if="comfyAppReady && openSubgraph && !linearMode">
      <SubgraphIoPanel
        v-for="ioNode in [openSubgraph.inputNode, openSubgraph.outputNode]"
        :key="`${openSubgraph.id}:${ioNode.id}`"
        :io-node
      />
    </template>
    <SharedNodeTooltip
      v-if="comfyAppReady"
      :delay-duration="settingStore.get('LiteGraph.Node.TooltipDelay')"
    />
    <SelectionRectangle v-if="comfyAppReady" />
    <SmartGuidesOverlay v-if="comfyAppReady && shouldRenderVueNodes" />
    <DistributeGapHandles v-if="comfyAppReady" />
    <NodeTooltip v-if="tooltipEnabled" />
    <NodeSearchboxPopover ref="nodeSearchboxPopoverRef" />
    <NodeDragPreview />
    <VueNodeSwitchPopup />
    <template v-if="comfyAppReady">
      <TitleEditor />
      <SelectionToolbox v-if="selectionToolboxEnabled" />
      <NodeContextMenu />
      <NodeOutputDetails v-if="flags.lineagePanelEnabled" />
      <DomWidgets v-if="!shouldRenderVueNodes" />
    </template>
    <slot name="legacy-menu" />
  </div>
  <!-- Load splitter overlay only after comfyApp is ready. -->
  <!-- If load immediately, the top-level splitter stateKey won't be correctly
  synced with the stateStorage (localStorage). -->
  <LiteGraphCanvasSplitterOverlay v-if="comfyAppReady">
    <template v-if="showUI" #workflow-tabs>
      <div
        v-if="showTopbarRow"
        :data-testid="
          workflowTabsPosition === 'Topbar'
            ? 'topbar-workflow-tabs'
            : 'topbar-project-switcher'
        "
        class="workflow-tabs-container pointer-events-auto relative flex h-(--workflow-tabs-height) w-full items-center bg-background"
      >
        <div
          v-if="menuInTopbarCorner"
          data-testid="topbar-comfy-menu-corner"
          :inert="canvasStore.isPickingNodes"
          :aria-hidden="canvasStore.isPickingNodes"
          :class="
            cn(
              'flex h-full w-(--sidebar-width) shrink-0 border-r border-border/50 transition-[max-width,opacity] duration-300 ease-in-out [--sidebar-item-height:100%]',
              isSmallSidebar
                ? '[--sidebar-width:var(--sidebar-small-connected-width)]'
                : '[--sidebar-width:var(--sidebar-default-connected-width)]',
              canvasStore.isPickingNodes &&
                'pointer-events-none overflow-hidden border-r-0 opacity-0',
            )
          "
          :style="{
            maxWidth: canvasStore.isPickingNodes
              ? '0px'
              : 'var(--sidebar-width)',
          }"
        >
          <ComfyMenuButton tooltip-side="bottom" />
        </div>
        <div
          data-testid="topbar-tab-bar-divider"
          class="flex h-full min-w-0 flex-1 items-center border-b border-border/50 shadow-md"
        >
          <ProjectSwitcher :show-divider="workflowTabsPosition === 'Topbar'" />
          <WorkflowTabs v-if="workflowTabsPosition === 'Topbar'" />
        </div>
      </div>
    </template>
    <template #side-toolbar>
      <SideToolbar
        v-if="showSideToolbar"
        :hide-menu-button="menuInTopbarCorner"
      />
    </template>
    <template v-if="betaMenuEnabled" #side-bar-panel>
      <div
        :inert="canvasStore.isPickingNodes"
        class="sidebar-content-container size-full overflow-x-hidden overflow-y-auto transition-opacity duration-200 ease-in-out"
        :class="{ 'opacity-0': canvasStore.isPickingNodes }"
      >
        <ExtensionSlot v-if="activeSidebarTab" :extension="activeSidebarTab" />
      </div>
    </template>
    <template v-if="showUI && !isBuilderMode" #topmenu>
      <TopMenuSection />
    </template>
    <template v-if="betaMenuEnabled" #bottom-panel>
      <BottomPanel />
    </template>
    <template v-if="betaMenuEnabled" #right-side-panel>
      <AppBuilder v-if="isBuilderMode" />
      <PromptPanel v-else-if="promptPanelStore.isPromptViewShown" />
      <PropertiesPanel v-else />
    </template>
    <template v-if="showUI" #agent-panel="{ hasOpaqueNeighbor }">
      <component
        :is="DockedAgentPanel"
        v-if="agentDocked && !linearMode"
        :has-opaque-neighbor="hasOpaqueNeighbor"
      />
    </template>
    <template #graph-canvas-panel>
      <MiniMap
        v-if="
          comfyAppReady &&
          minimapEnabled &&
          betaMenuEnabled &&
          !isBuilderMode &&
          !canvasStore.isPickingNodes
        "
        :class="cn('pointer-events-auto', startScreenChromeClass)"
        :inert="isChromeHiddenByStartScreen"
      />
      <GraphCanvasMenu
        v-if="canvasMenuEnabled && !isBuilderMode"
        :class="cn('pointer-events-auto', startScreenChromeClass)"
        :inert="isChromeHiddenByStartScreen"
      />
      <NodeSelectionModeBanner />
      <NewTabStartScreen v-if="comfyAppReady" />
    </template>
  </LiteGraphCanvasSplitterOverlay>
  <canvas
    id="graph-canvas"
    ref="canvasRef"
    tabindex="1"
    class="absolute inset-0 size-full touch-none"
  />

  <!-- TransformPane for Vue node rendering -->
  <TransformPane
    v-if="shouldRenderVueNodes && comfyApp.canvas && comfyAppReady"
    ref="transformPaneRef"
    :canvas="comfyApp.canvas"
    :inert="canvasStore.isPickingNodes"
    @wheel.capture="canvasInteractions.forwardEventToCanvas"
    @pointerdown.capture="forwardPointerDownPanEvent"
    @pointerup.capture="forwardPointerUpPanEvent"
    @pointermove.capture="forwardPointerMovePanEvent"
    @keydown.space="forwardSpaceKeyEvent"
  >
    <KeepAlive v-for="nodeData in allNodes" :key="nodeData.id">
      <LGraphNode
        v-if="renderedNodeIds.has(nodeData.id)"
        :node-data
        :data-node-id="nodeData.id"
      />
    </KeepAlive>
  </TransformPane>

  <NodeBoxOverlay
    v-if="shouldRenderVueNodes && comfyAppReady && isLowQuality"
    :get-boxes="getNodeBoxes"
    :content-version="boxContentVersion"
  />

  <LinkOverlayCanvas
    v-if="shouldRenderVueNodes && comfyApp.canvas && comfyAppReady"
    :canvas="comfyApp.canvas"
    @ready="onLinkOverlayReady"
    @dispose="onLinkOverlayDispose"
  />

  <SelectionRectangle v-if="comfyAppReady" />

  <NodeTooltip v-if="tooltipEnabled" />
  <NodeSearchboxPopover ref="nodeSearchboxPopoverRef" />
  <NodeDragPreview />
  <VueNodeSwitchPopup />

  <!-- Initialize components after comfyApp is ready. useAbsolutePosition requires
  canvasStore.canvas to be initialized. -->
  <template v-if="comfyAppReady">
    <TitleEditor />
    <SelectionToolbox v-if="selectionToolboxEnabled" />
    <NodeContextMenu />
    <!-- Render legacy DOM widgets only when Vue nodes are disabled -->
    <DomWidgets v-if="!shouldRenderVueNodes" />
  </template>
</template>

<script lang="ts">
let activeStartup: symbol | undefined
</script>

<script setup lang="ts">
import { until, useElementSize, useEventListener } from '@vueuse/core'
import {
  computed,
  defineAsyncComponent,
  nextTick,
  onBeforeUnmount,
  onMounted,
  onUnmounted,
  ref,
  shallowRef,
  useTemplateRef,
  watch,
  watchEffect,
} from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'

import {
  isMiddleButtonEvent,
  isMiddleButtonHeld,
  isMiddlePointerInput,
} from '@/base/pointerUtils'
import { safeLocalStorage } from '@/base/storage/safeStorage'
import BottomPanel from '@/components/bottomPanel/BottomPanel.vue'
import AppBuilder from '@/components/builder/AppBuilder.vue'
import VueNodeSwitchPopup from '@/components/builder/VueNodeSwitchPopup.vue'
import ExtensionSlot from '@/components/common/ExtensionSlot.vue'
import DomWidgets from '@/components/graph/DomWidgets.vue'
import GraphCanvasMenu from '@/components/graph/GraphCanvasMenu.vue'
import LinkOverlayCanvas from '@/components/graph/LinkOverlayCanvas.vue'
import NodeDragPreview from '@/components/graph/NodeDragPreview.vue'
import { createNodeProgressCanvasSync } from '@/components/graph/nodeProgressCanvasSync'
import NodeSelectionModeBanner from '@/components/graph/NodeSelectionModeBanner.vue'
import NodeTooltip from '@/components/graph/NodeTooltip.vue'
import SelectionToolbox from '@/components/graph/SelectionToolbox.vue'
import SubgraphIoPanel from '@/components/graph/subgraph/SubgraphIoPanel.vue'
import TitleEditor from '@/components/graph/TitleEditor.vue'
import LiteGraphCanvasSplitterOverlay from '@/components/LiteGraphCanvasSplitterOverlay.vue'
import NodeSearchboxPopover from '@/components/searchbox/NodeSearchBoxPopover.vue'
import ComfyMenuButton from '@/components/sidebar/ComfyMenuButton.vue'
import SideToolbar from '@/components/sidebar/SideToolbar.vue'
import WorkflowTabs from '@/components/topbar/WorkflowTabs.vue'
import TopMenuSection from '@/components/TopMenuSection.vue'
import { useToast } from '@/components/ui/toast/toastStore'
import { getSlotLinkCanvasMenu } from '@/composables/graph/slotLinkMenu'
import { installErrorClearingHooks } from '@/composables/graph/useErrorClearingHooks'
import { useNodeBadge } from '@/composables/node/useNodeBadge'
import { useAppMode } from '@/composables/useAppMode'
import { useCanvasDrop } from '@/composables/useCanvasDrop'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { useGlobalLitegraph } from '@/composables/useGlobalLitegraph'
import { useUrlActionLoaders } from '@/composables/useUrlActionLoaders'
import { useVueFeatureFlags } from '@/composables/useVueFeatureFlags'
import { getGraphLoadGeneration } from '@/core/graph/graphLoadState'
import { useNameFieldStore } from '@/core/graph/namedOutputs/nameFieldStore'
import { IS_CONTROL_WIDGET } from '@/core/graph/widgets/controlWidgetMarker'
import { updateControlWidgetLabel } from '@/core/graph/widgets/valueControlWidgets'
import { setSlotMenuSource } from '@/lib/litegraph/src/canvas/slotMenuSource'
import type { LGraph } from '@/lib/litegraph/src/litegraph'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import { removeShareSnapshot } from '@/platform/cloud/signedOutPreview/shareSnapshot'
import { isSignedOutPreview } from '@/platform/cloud/signedOutPreview/signedOutPreview'
import { isCloud } from '@/platform/distribution/types'
import { loadExtensions } from '@/platform/extensions/services/extensionLoader'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import { useLitegraphSettings } from '@/platform/settings/composables/useLitegraphSettings'
import { CORE_SETTINGS } from '@/platform/settings/constants/coreSettings'
import { useSettingStore } from '@/platform/settings/settingStore'
import { bootstrapTracer } from '@/platform/telemetry/perf/bootstrapTracer'
import {
  isWorkspaceTemplateEntryAbandoned,
  markWorkspaceRunEntryConsumed,
  trackWorkspaceTemplateEntry,
  workspaceRunEntry,
} from '@/platform/telemetry/workspaceRunEntry'
import { useThemeService } from '@/platform/theme/themeService'
import { useThemeStore } from '@/platform/theme/themeStore'
import { useWorkflowService } from '@/platform/workflow/core/services/workflowService'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import type { StartupOutcome } from '@/platform/workflow/persistence/base/draftTypes'
import { useWorkflowAutoSave } from '@/platform/workflow/persistence/composables/useWorkflowAutoSave'
import { useWorkflowPersistenceV2 as useWorkflowPersistence } from '@/platform/workflow/persistence/composables/useWorkflowPersistenceV2'
import type { TemplateActivationOptions } from '@/platform/workflow/templates/composables/useTemplateWorkflows'
import { useErrorOverlayStore } from '@/platform/workflowErrors/overlay/errorOverlayStore'
import {
  waitForDeploymentListing,
  waitForDeploymentPick,
} from '@/platform/workspace/composables/waitForDeploymentPick'
import { hasPendingDeploymentSwitchProject } from '@/platform/workspace/deploymentSwitchProject'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import ProjectSwitcher from '@/platform/workspace/projects/ProjectSwitcher.vue'
import { useProjectSwitchStore } from '@/platform/workspace/projects/projectSwitchStore'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { getSlotPosition } from '@/renderer/core/canvas/litegraph/slotCalculations'
import type { NodeBox } from '@/renderer/core/canvas/nodeBoxRenderer'
import { useCanvasInteractions } from '@/renderer/core/canvas/useCanvasInteractions'
import { useLinkDestinationNavigation } from '@/renderer/core/canvas/useLinkDestinationNavigation'
import { getSlotLinkCanvasMenu } from '@/composables/graph/slotLinkMenu'
import { setSlotMenuSource } from '@/lib/litegraph/src/canvas/slotMenuSource'
import { useNameFieldStore } from '@/core/graph/namedOutputs/nameFieldStore'
import { arrangeForLegacyRender } from '@/renderer/core/canvas/litegraph/arrangeForLegacyRender'
import { notifyLayoutChanges } from '@/renderer/core/canvas/litegraph/notifyLayoutChanges'
import { useSmartGuides } from '@/renderer/core/canvas/smartGuides/useSmartGuides'
import { useCanvasInteractions } from '@/renderer/core/canvas/useCanvasInteractions'
import { useLinkDestinationNavigation } from '@/renderer/core/canvas/useLinkDestinationNavigation'
import { shouldIgnoreCopyPaste } from '@/renderer/core/clipboard/clipboardTarget'
import { useGraphClipboard } from '@/renderer/core/clipboard/useGraphClipboard'
import { layoutStore } from '@/renderer/core/layout/store/layoutStore'
import type { Bounds, NodeId } from '@/renderer/core/layout/types'
import { boundsIntersect } from '@/renderer/core/layout/utils/layoutMath'
import TransformPane from '@/renderer/core/layout/transform/TransformPane.vue'
import { useFirstRunEntry } from '@/renderer/extensions/firstRunTour/gettingStarted/firstRunEntry'
import NodeContextMenu from '@/renderer/extensions/graphContextMenu/NodeContextMenu.vue'
import { useCanvasContextMenus } from '@/renderer/extensions/graphContextMenu/useCanvasContextMenus'
import { useContextMenuTranslation } from '@/renderer/extensions/graphContextMenu/useContextMenuTranslation'
import MiniMap from '@/renderer/extensions/minimap/MiniMap.vue'
import { useStartScreenChrome } from '@/renderer/extensions/newTabStart/startScreenShell'
import PropertiesPanel from '@/renderer/extensions/propertiesPanel/PropertiesPanel.vue'
import PromptPanel from '@/renderer/extensions/textEditor/promptPanel/PromptPanel.vue'
import { usePromptPanelStore } from '@/renderer/extensions/textEditor/promptPanelStore'
import LGraphNode from '@/renderer/extensions/vueNodes/components/LGraphNode.vue'
import NodeBoxOverlay from '@/renderer/extensions/vueNodes/components/NodeBoxOverlay.vue'
import { useLowQualityRendering } from '@/renderer/extensions/vueNodes/composables/useLowQualityRendering'
import { useViewportKeepAlive } from '@/renderer/extensions/vueNodes/composables/useViewportKeepAlive'
import { useViewportKeepAlivePins } from '@/renderer/extensions/vueNodes/composables/useViewportKeepAlivePins'
import { createNodeBox } from '@/renderer/extensions/vueNodes/utils/createNodeBox'
import {
  LIGHT_THEME_NODE_LIGHTNESS,
  applyLightThemeColor,
  isRenderableColor
} from '@/renderer/extensions/vueNodes/utils/nodeStyleUtils'
import { UnauthorizedError } from '@/scripts/api'
import { app as comfyApp } from '@/scripts/app'
import { ChangeTracker } from '@/scripts/changeTracker'
import { useNewUserService } from '@/services/useNewUserService'
import { isNodeExcludedFromCulling } from '@/services/vueNodeCullingService'
import {
  collapseOutsideSelectionOnPrimaryPointerDown,
  shouldIgnoreCopyPaste
} from '@/workbench/eventHelpers'
import { storeToRefs } from 'pinia'

import { useBootstrapStore } from '@/stores/bootstrapStore'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import { useExecutionStore } from '@/stores/executionStore'
import { useNodeDataStore } from '@/stores/nodeDataStore'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import { useSubgraphStore } from '@/stores/subgraphStore'
import { useSearchBoxStore } from '@/stores/workspace/searchBoxStore'
import { useWorkspaceStore } from '@/stores/workspaceStore'
import { useNodeEmphasis } from '@/systems/nodeEmphasisSystem'
import { useTextPreviewSystem } from '@/systems/textPreviewSystem'
import { forEachNode } from '@/utils/graphTraversalUtil'
import { isSubgraph } from '@/utils/typeGuardUtil'
import { collapseOutsideSelectionOnPrimaryPointerDown } from '@/workbench/eventHelpers'
import { useAgentDockMount } from '@/workbench/extensions/agent/composables/useAgentDockMount'

import DistributeGapHandles from './DistributeGapHandles.vue'
import SelectionRectangle from './SelectionRectangle.vue'
import SelectionResizeHandles from './selectionResize/SelectionResizeHandles.vue'
import SmartGuidesOverlay from './SmartGuidesOverlay.vue'

const { t } = useI18n()
const emit = defineEmits<{
  ready: []
}>()
const canvasRef = ref<HTMLCanvasElement | null>(null)
const { width: canvasWidth, height: canvasHeight } = useElementSize(canvasRef)
const transformPaneRef =
  useTemplateRef<InstanceType<typeof TransformPane>>('transformPaneRef')
const vueNodeDropTarget = computed(() => {
  const element: unknown = transformPaneRef.value?.$el
  return element instanceof HTMLElement ? element : null
})
const nodeSearchboxPopoverRef = shallowRef<InstanceType<
  typeof NodeSearchboxPopover
> | null>(null)
const comfyApp = useApp()
const settingStore = useSettingStore()
// Extensions still listen for `<id>.change` events on the legacy dialog.
settingStore.onSettingChanged(({ id, value, oldValue }) =>
  comfyApp.ui.settings.dispatchChange(id, value, oldValue),
)
const nodeDefStore = useNodeDefStore()
const workspaceStore = useWorkspaceStore()
const { isBuilderMode } = useAppMode()
const canvasStore = useCanvasStore()
const promptPanelStore = usePromptPanelStore()
const workflowStore = useWorkflowStore()
const retainedTemplateRetry =
  shallowRef<ReturnType<typeof captureStartupWorkflow>>()
if (isCloud) {
  watch(
    () => workflowStore.activeWorkflow?.instanceId,
    (id) => {
      if (workspaceRunEntry.leaveWorkflow(id) && isOnStartupHistoryEntry())
        markWorkspaceRunEntryConsumed(window.history)
    },
    { flush: 'sync' },
  )
  watch(
    () =>
      retainedTemplateRetry.value &&
      !isStartupGraphCurrent(retainedTemplateRetry.value),
    (abandoned) => {
      if (abandoned) discardRetainedTemplateRetry()
    },
    { flush: 'sync' },
  )
  const route = useRoute()
  watch(
    () => route.fullPath,
    (next, previous) => {
      const [destination, hash] = next.split('#', 2)
      const [source, previousHash] = previous.split('#', 2)
      const subgraphNavigation =
        destination === route.path &&
        source?.startsWith(`${route.path}?`) &&
        Boolean(hash) &&
        hash !== previousHash
      if (destination !== source && !subgraphNavigation)
        workspaceRunEntry.leaveRoute()
    },
    { flush: 'sync' },
  )
}
const nodeProgressCanvasSync = createNodeProgressCanvasSync(
  workflowStore.nodeToNodeLocatorId,
)
const { linearMode } = storeToRefs(canvasStore)
const openSubgraph = computed(() =>
  isSubgraph(canvasStore.currentGraph) ? canvasStore.currentGraph : undefined,
)
const { docked: agentDocked, DockedAgentPanel } = useAgentDockMount()
const {
  hidden: isChromeHiddenByStartScreen,
  chromeClass: startScreenChromeClass,
} = useStartScreenChrome('bottom')
const NodeOutputDetails = defineAsyncComponent(
  () => import('@/platform/assets/components/details/NodeOutputDetails.vue'),
)
const NewTabStartScreen = defineAsyncComponent(
  () => import('@/renderer/extensions/newTabStart/NewTabStartScreen.vue'),
)
const executionStore = useExecutionStore()
const executionErrorStore = useExecutionErrorStore()
const toast = useToast()
const themeStore = useThemeStore()
const themeService = useThemeService()
const canvasInteractions = useCanvasInteractions()
const bootstrapStore = useBootstrapStore()
const { isI18nReady, i18nError } = storeToRefs(bootstrapStore)
const { isReady: isSettingsReady, error: settingsError } =
  storeToRefs(settingStore)

const betaMenuEnabled = computed(
  () => settingStore.get('Comfy.UseNewMenu') !== 'Disabled',
)
const projectsStore = useProjectsStore()
const projectSwitch = useProjectSwitchStore()
const workflowTabsPosition = computed(() =>
  settingStore.get('Comfy.Workflow.WorkflowTabsPosition'),
)
const showTopbarRow = computed(
  () =>
    workflowTabsPosition.value === 'Topbar' ||
    (projectsStore.available && Boolean(projectsStore.selectedProject)),
)
const showSideToolbar = computed(
  () => showUI.value && !isBuilderMode.value && !linearMode.value,
)
const isSmallSidebar = computed(
  () => settingStore.get('Comfy.Sidebar.Size') === 'small',
)
const menuInTopbarCorner = computed(
  () =>
    showSideToolbar.value &&
    showTopbarRow.value &&
    settingStore.get('Comfy.Sidebar.Location') === 'left' &&
    settingStore.get('Comfy.Sidebar.Style') === 'connected',
)
const canvasMenuEnabled = computed(() =>
  settingStore.get('Comfy.Graph.CanvasMenu'),
)
const tooltipEnabled = computed(() => settingStore.get('Comfy.EnableTooltips'))
const nameFieldStore = useNameFieldStore()
const selectionToolboxEnabled = computed(
  () =>
    (settingStore.get('Comfy.Canvas.SelectionToolbox') ||
      !!nameFieldStore.target) &&
    !canvasStore.isPickingNodes,
)
const activeSidebarTab = computed(() => {
  return workspaceStore.sidebarTab.activeSidebarTab
})
const showUI = computed(
  () => !workspaceStore.focusMode && betaMenuEnabled.value,
)

const minimapEnabled = computed(() => settingStore.get('Comfy.Minimap.Visible'))

// Feature flags
const { flags } = useFeatureFlags()
const { shouldRenderVueNodes } = useVueFeatureFlags()

// Error-clearing hooks run regardless of rendering mode (Vue or legacy canvas).
let cleanupErrorHooks: (() => void) | null = null
watch(
  () => canvasStore.currentGraph,
  (graph) => {
    cleanupErrorHooks?.()
    cleanupErrorHooks = graph ? installErrorClearingHooks(graph) : null
  },
)

function exitToLegacyRendering(graph: LGraph | null) {
  layoutStore.clearViewGeometry()
  if (graph) arrangeForLegacyRender(graph)
  canvasStore.canvas?.setDirty(true, true)
}

watch(
  [shouldRenderVueNodes, () => canvasStore.currentGraph],
  ([enabled, graph], previous) => {
    if (previous && previous[0] !== enabled) {
      LiteGraph.vueNodesMode = enabled
      const rootGraphs = new Set(
        workflowStore.openWorkflows.map((workflow) => workflow.graph),
      )
      if (graph) rootGraphs.add(graph.rootGraph)
      for (const rootGraph of rootGraphs) {
        if (!rootGraph) continue
        forEachNode(rootGraph, (node) => {
          if (!enabled) restoreGeometryBeforeVueNodes(node)
          for (const widget of node.widgets ?? []) {
            widget.syncLiveVisibilityOptions?.()
            widget.syncLiveDisabled?.()
          }
        })
      }
    }

    if (enabled) {
      layoutStore.clearViewGeometry()
    } else if (previous?.[0]) {
      exitToLegacyRendering(graph)
    }
  },
  { immediate: true },
)

watchEffect((onCleanup) => {
  const canvas = canvasStore.canvas
  if (canvas) onCleanup(notifyLayoutChanges(canvas))
})

watch(
  () => canvasStore.isInSubgraph,
  (newValue, oldValue) => {
    if (oldValue && !newValue) {
      useWorkflowStore().updateActiveGraph()
    }
  },
)

const nodeDataStore = useNodeDataStore()
const allNodes = computed((): NodeState[] => {
  const { rootGraphId } = canvasStore
  const graphId = canvasStore.currentGraph?.id
  if (!rootGraphId || graphId === undefined) return []
  return nodeDataStore.getGraphNodesFor(rootGraphId, graphId)
})
const allNodeIds = computed(() => allNodes.value.map(({ id }) => id))
const nodeTypesById = computed(
  () => new Map(allNodes.value.map(({ id, type }) => [id, type]))
)
const nodeColors = computed(() => {
  const colors = new Map<
    NodeId,
    { body?: string; title?: string } | undefined
  >()
  for (const node of allNodes.value) {
    const body = applyLightThemeColor(node.bgcolor)
    const title = applyLightThemeColor(node.color)
    colors.set(node.id, {
      body: isRenderableColor(body) ? body : undefined,
      title: isRenderableColor(title) ? title : undefined
    })
  }
  return colors
})
const boxContentVersion = ref(0)
watch(
  [nodeColors, () => canvasStore.currentGraph?._version],
  () => boxContentVersion.value++
)

const nodeBoxCache = new Map<NodeId, NodeBox>()
let cachedLayoutVersion = -1
let cachedGeometryVersion = -1
let cachedContentVersion = -1
let cachedGraph = canvasStore.currentGraph

function invalidateNodeBoxCache(): void {
  const graph = canvasStore.currentGraph
  if (
    cachedLayoutVersion === layoutStore.layoutVersion &&
    cachedGeometryVersion === layoutStore.nodeGeometryVersion &&
    cachedContentVersion === boxContentVersion.value &&
    cachedGraph === graph
  ) {
    return
  }

  nodeBoxCache.clear()
  cachedLayoutVersion = layoutStore.layoutVersion
  cachedGeometryVersion = layoutStore.nodeGeometryVersion
  cachedContentVersion = boxContentVersion.value
  cachedGraph = graph
}

const { pinnedNodeIds } = useViewportKeepAlivePins({
  getRoot: () => vueNodeDropTarget.value,
  getLinkConnector: () => canvasStore.canvas?.linkConnector,
})
const { activeNodeIds } = useViewportKeepAlive({
  nodes: allNodes,
  pinnedNodeIds,
  isEnabled: () => settingStore.get('Comfy.VueNodes.ViewportKeepAlive'),
  getNodeBounds: (nodeId) => {
    const { rootGraphId } = canvasStore
    return rootGraphId
      ? (layoutStore.getNodeLayout(rootGraphId, nodeId)?.bounds ?? null)
      : null
  },
  getViewportSize: () => ({
    width: canvasWidth.value,
    height: canvasHeight.value,
  }),
  getGeometryVersion: () => layoutStore.geometryVersion,
})
const { isLowQuality } = useLowQualityRendering(
  computed(() => canvasStore.canvas ?? undefined)
)
const lodPinnedNodeIds = shallowRef<ReadonlySet<NodeId>>(new Set())
watch(isLowQuality, (lowQuality) => {
  lodPinnedNodeIds.value = lowQuality
    ? new Set(
        [...pinnedNodeIds.value].filter((nodeId) =>
          activeNodeIds.value.has(nodeId)
        )
      )
    : new Set()
})
const renderedNodeIds = computed(() => {
  if (!isLowQuality.value) return activeNodeIds.value

  const nodeIds = new Set(lodPinnedNodeIds.value)
  for (const nodeId of activeNodeIds.value) {
    const nodeType = nodeTypesById.value.get(nodeId)
    if (isNodeExcludedFromCulling(nodeId, nodeType)) nodeIds.add(nodeId)
  }
  return nodeIds
})

function* getNodeBoxes(viewport: Bounds): Generator<NodeBox> {
  invalidateNodeBoxCache()

  const colors = nodeColors.value
  const graph = canvasStore.currentGraph
  const colourGetter = canvasStore.canvas?.colourGetter
  const boxOptions = {
    colourGetter,
    getSlotPosition,
    isSlotColorRenderable: isRenderableColor,
    widgetHeight: LiteGraph.NODE_WIDGET_HEIGHT
  }

  for (const { id: nodeId } of allNodes.value) {
    if (renderedNodeIds.value.has(nodeId)) continue

    const cached = nodeBoxCache.get(nodeId)
    if (cached) {
      if (boundsIntersect(cached.bounds, viewport)) yield cached
      continue
    }

    const node = graph?.getNodeById(nodeId)
    if (!node) continue

    const box = createNodeBox(node, colors.get(nodeId), boxOptions)
    nodeBoxCache.set(nodeId, box)
    if (boundsIntersect(box.bounds, viewport)) yield box
  }
}
function onLinkOverlayReady(el: HTMLCanvasElement) {
  if (!canvasStore.canvas) return
  canvasStore.canvas.overlayCanvas = el
  canvasStore.canvas.overlayCtx = el.getContext('2d')
}

function onLinkOverlayDispose() {
  if (!canvasStore.canvas) return
  canvasStore.canvas.overlayCanvas = null
  canvasStore.canvas.overlayCtx = null
}

watchEffect(() => {
  LiteGraph.nodeOpacity = settingStore.get('Comfy.Node.Opacity')
})

watchEffect(() => {
  nodeDefStore.showDeprecated = settingStore.get('Comfy.Node.ShowDeprecated')
})

watchEffect(() => {
  nodeDefStore.showExperimental = settingStore.get(
    'Comfy.Node.ShowExperimental',
  )
})

watchEffect(() => {
  const spellcheckEnabled = settingStore.get('Comfy.TextareaWidget.Spellcheck')
  const textareas = document.querySelectorAll<HTMLTextAreaElement>(
    'textarea.comfy-multiline-input',
  )

  textareas.forEach((textarea: HTMLTextAreaElement) => {
    textarea.spellcheck = spellcheckEnabled
    // Force recheck to ensure visual update
    textarea.focus()
    textarea.blur()
  })
})

watch(
  [
    () => settingStore.get('Comfy.WidgetControlMode'),
    () => comfyApp.rootGraphOrUndefined,
  ],
  () => {
    if (!canvasStore.canvas) return

    const rootGraph = comfyApp.rootGraphOrUndefined
    if (!rootGraph) return

    forEachNode(rootGraph, (n) => {
      if (!n.widgets) return
      for (const w of n.widgets) {
        if (!w[IS_CONTROL_WIDGET]) continue
        updateControlWidgetLabel(w)
        if (!w.linkedWidgets) continue
        for (const l of w.linkedWidgets) {
          updateControlWidgetLabel(l)
        }
      }
    })
    canvasStore.canvas.setDirty(true)
  },
)

watch(
  [() => canvasStore.canvas, () => settingStore.get('Comfy.ColorPalette')],
  async ([canvas, currentPaletteId]) => {
    if (!canvas) return

    await themeService.setActiveTheme(currentPaletteId)
  },
)

watch(
  () => settingStore.get('Comfy.Canvas.BackgroundImage'),
  async () => {
    if (!canvasStore.canvas) return
    const currentPaletteId = themeStore.activePresetId
    if (!currentPaletteId) return

    // Reload color palette to apply background image
    await themeService.setActiveTheme(currentPaletteId)
    // Mark background canvas as dirty
    canvasStore.canvas.setDirty(false, true)
  },
)
watch(
  () => themeStore.activePresetId,
  async (newValue) => {
    await settingStore.set('Comfy.ColorPalette', newValue)
  },
)

/**
 * Propagates execution progress from the store to LiteGraph node objects
 * and triggers a canvas redraw.
 *
 * No `deep: true` needed — `nodeLocationProgressStates` is a computed that
 * returns a new `Record` object on every progress event (the underlying
 * `nodeProgressStates` ref is replaced wholesale by the WebSocket handler).
 *
 * `currentGraph` triggers this watcher on subgraph navigation so stale
 * progress bars are cleared when returning to the root graph.
 */
watch(
  () =>
    [
      executionStore.nodeLocationProgressStates,
      canvasStore.canvas,
      canvasStore.currentGraph,
    ] as const,
  ([nodeLocationProgressStates, canvas]) => {
    nodeProgressCanvasSync.sync(
      nodeLocationProgressStates,
      canvas,
      canvas?.graph ?? canvasStore.currentGraph,
    )
  },
)

onUnmounted(nodeProgressCanvasSync.dispose)

watch(
  () => executionErrorStore.viewedDiagnostics?.nodeErrors ?? null,
  () => {
    comfyApp.canvas?.setDirty(true, true)
  },
)

watch(
  () => canvasStore.rootGraph,
  (root) => {
    if (root) executionErrorStore.syncLegacyErrorFlags(root)
  },
  { immediate: true },
)

watch(
  () => canvasStore.rootGraphId,
  (_, previousRootGraphId) => {
    useErrorOverlayStore().dismissErrorOverlay(previousRootGraphId)
  },
)

watch(
  () => canvasStore.selectedNodeIds,
  () => canvasStore.canvas?.setDirty(true, true),
)

useEventListener(
  canvasRef,
  'litegraph:no-items-selected',
  () => {
    toast.warning(t('toastMessages.nothingSelected'), { duration: 2000 })
  },
  { passive: true },
)

const comfyAppReady = ref(false)
const workflowPersistence = useWorkflowPersistence()
const startupRoute = useRoute()
const startupTemplateQuery = startupRoute.query
const hasTemplateOnlyWorkspaceLaunch =
  isCloud && workspaceRunEntry.hasTemplateOnlyLaunch
const {
  runUrlActionLoaders,
  runEarlyUrlActionTargets,
  hasNewerWorkflowLink,
  hasRetryableDeploymentLink,
  isLinkedTemplateRouteCurrent,
  isOnStartupHistoryEntry,
  clearLinkedTemplateRetry,
} = useUrlActionLoaders()
const restoringAbandonedTemplate =
  isCloud &&
  isWorkspaceTemplateEntryAbandoned(window.history, startupTemplateQuery)
let startupTemplateNavigation: 'pending' | 'abandoned' | 'settled' =
  restoringAbandonedTemplate ? 'abandoned' : 'pending'
let abandonedLaunch:
  | { cleanup?: Promise<void>; actionsStarted: boolean }
  | undefined
let startupLinksComplete = false
let deploymentLookupRetry:
  | { toastId: ReturnType<typeof toast.error>; isCurrent: () => boolean }
  | undefined
const abandonOriginalTemplateEntry =
  isCloud &&
  !restoringAbandonedTemplate &&
  (workspaceRunEntry.hasLinkedTemplateNavigation ||
    hasTemplateOnlyWorkspaceLaunch)
    ? trackWorkspaceTemplateEntry(window.history, startupTemplateQuery)
    : undefined
if (isCloud) {
  watch(() => startupRoute.fullPath, updateStartupTemplateNavigation, {
    flush: 'sync',
  })
}
useCanvasDrop(canvasRef)
useCanvasDrop(vueNodeDropTarget)
useLitegraphSettings()
useNodeBadge()
useSmartGuides()
useNodeEmphasis()
useTextPreviewSystem()

useGlobalLitegraph()
useContextMenuTranslation()
useCanvasContextMenus()
useGraphClipboard()
useWorkflowAutoSave()

// Start watching for locale change after the initial value is loaded.
watch(
  () => settingStore.get('Comfy.Locale'),
  async (_newLocale, oldLocale) => {
    if (!oldLocale) return
    await Promise.all([
      until(() => isSettingsReady.value || !!settingsError.value).toBe(true),
      until(() => isI18nReady.value || !!i18nError.value).toBe(true),
    ])
    if (settingsError.value || i18nError.value) {
      console.warn(
        'Somehow the Locale setting was changed while the settings or i18n had a setup error',
      )
    }
    await useCommandStore().execute('Comfy.RefreshNodeDefinitions')
    await useWorkflowService().reloadCurrentWorkflow()
  },
)
const { goToSocketLinkDestination } = useLinkDestinationNavigation()
whenever(
  () => canvasStore.canvas,
  (canvas) => {
    setSlotMenuSource(canvas, (graph, target) =>
      getSlotLinkCanvasMenu(canvas, graph, target, goToSocketLinkDestination),
    )
  },
  { immediate: true },
)
useEventListener(
  () => canvasStore.canvas?.canvas,
  'litegraph:set-graph',
  () => {
    workflowStore.updateActiveGraph()
  },
)

let disposed = false
const lateCustomNodeWork = new AbortController()
const startupOwner = Symbol()

function finishStartup(
  outcome: 'completed' | 'failed',
  terminal?: { error: unknown },
) {
  if (disposed) return
  workflowStore.markTabsRestored()
  if (activeStartup !== startupOwner) return
  if (isCloud && outcome === 'failed') workspaceRunEntry.close()
  activeStartup = undefined
  workspaceStore.spinner = false
  bootstrapTracer.complete(outcome, terminal)
}

function dismissDeploymentLookupToast() {
  const retry = deploymentLookupRetry
  deploymentLookupRetry = undefined
  if (retry) toast.dismiss(retry.toastId)
}

function showDeploymentLookupToast(isCurrent: () => boolean) {
  if (deploymentLookupRetry || !isCurrent()) return
  const toastId = toast.error(t('deploymentSwitcher.lookupUnavailable'), {
    description: t('deploymentSwitcher.lookupUnavailableDetail'),
    action: {
      label: t('deploymentSwitcher.reload'),
      onClick: () => {
        if (deploymentLookupRetry?.toastId === toastId && isCurrent())
          window.location.reload()
      },
    },
  })
  deploymentLookupRetry = { toastId, isCurrent }
}

function ownsWorkspaceRunEntry() {
  return isCloud && !disposed && comfyApp.canvas?.canvas === canvasRef.value
}

function captureStartupWorkflow(
  workflowId = workflowStore.activeWorkflow?.instanceId,
  graph = comfyApp.rootGraph,
) {
  workspaceRunEntry.trackStartupWorkflow(workflowId)
  return {
    workflowId,
    graph,
    graphGeneration: getGraphLoadGeneration(graph),
    workspaceId: isCloud ? useTeamWorkspaceStore().workspaceId : undefined,
  }
}

function isStartupGraphCurrent(
  startup: ReturnType<typeof captureStartupWorkflow>,
) {
  return (
    startup.workflowId === workflowStore.activeWorkflow?.instanceId &&
    startup.graph === comfyApp.rootGraph &&
    startup.graphGeneration === getGraphLoadGeneration(startup.graph)
  )
}

function readBootDeploymentId() {
  const { bootDeployment } = useDeploymentPickStore()
  return bootDeployment === null ? null : bootDeployment?.deployment_id
}

function readListedDeploymentId() {
  const store = useDeploymentPickStore()
  if (store.isVisible) return store.pickedDeploymentId
  if (store.listingRefused) return null
  return store.bootDeployment?.deployment_id
}

function matchesLinkedTemplateDestination(
  activeDeploymentId: string | null | undefined,
) {
  return workspaceRunEntry.canLoadLinkedTemplate({
    activeWorkspaceId: useTeamWorkspaceStore().workspaceId,
    activeDeploymentId,
  })
}

function isBootCatalogConfirmed(listed = readListedDeploymentId()) {
  return (
    listed !== undefined &&
    listed === readBootDeploymentId() &&
    useDeploymentPickStore().changeSinceBoot === null
  )
}

async function prepareStartupDeployment(hasLinkedTemplateNavigation: boolean) {
  if (!isCloud) return true
  const isCurrent = () =>
    !disposed &&
    isLinkedTemplateRouteCurrent() &&
    (!hasLinkedTemplateNavigation ||
      (workspaceRunEntry.hasLinkedTemplateNavigation &&
        isStartupTemplateRouteCurrent()))
  const offerLookupRetry = () => showDeploymentLookupToast(isCurrent)
  const bootWaitCompleted = await bootstrapTracer.settle(
    'bootstrap/deployment-pick',
    () => waitForDeploymentPick(offerLookupRetry),
  )
  if (!bootWaitCompleted) offerLookupRetry()
  if (!hasLinkedTemplateNavigation) return bootWaitCompleted

  return isBootCatalogConfirmed()
}

async function resolveListedDeploymentId(isCurrent: () => boolean) {
  const listed = readListedDeploymentId()
  if (listed !== undefined || hasRetryableDeploymentLink() || !isCurrent())
    return listed
  await waitForDeploymentListing()
  return readListedDeploymentId()
}

async function settleLinkedTemplateDestination(isCurrent: () => boolean) {
  const reloading = await runEarlyUrlActionTargets(isCurrent)
  if (hasRetryableDeploymentLink()) dismissDeploymentLookupToast()
  const listed = reloading
    ? undefined
    : await resolveListedDeploymentId(isCurrent)
  const matchesBoot = isBootCatalogConfirmed(listed)
  return {
    reloading,
    retryOnReload:
      listed === undefined ||
      (!matchesBoot && matchesLinkedTemplateDestination(listed)),
    deploymentConfirmed: matchesBoot && !hasRetryableDeploymentLink(),
  }
}

function isStartupTemplateRouteCurrent() {
  return (
    startupTemplateNavigation === 'pending' && matchesStartupTemplateRoute()
  )
}

function matchesStartupTemplateRoute() {
  return (
    !disposed &&
    !hasNewerWorkflowLink() &&
    isLinkedTemplateRouteCurrent() &&
    ['workflowId', 'template', 'source', 'mode'].every(
      (param) => startupRoute.query[param] === startupTemplateQuery[param],
    )
  )
}

function clearAbandonedLaunch() {
  markWorkspaceRunEntryConsumed(window.history)
  const launch = (abandonedLaunch ??= { actionsStarted: false })
  return (launch.cleanup ??= clearLinkedTemplateRetry().finally(() => {
    launch.cleanup = undefined
  }))
}

async function runAbandonedLaunchActions() {
  const launch = abandonedLaunch
  if (!launch || launch.actionsStarted) return
  await launch.cleanup
  if (disposed || !isLinkedTemplateRouteCurrent() || launch.actionsStarted)
    return
  launch.actionsStarted = true
  await runUrlActionLoaders({ skipStartupTargets: true })
}

function updateStartupTemplateNavigation() {
  if (deploymentLookupRetry?.isCurrent() === false)
    dismissDeploymentLookupToast()
  if (startupTemplateNavigation === 'abandoned') {
    if (matchesStartupTemplateRoute()) {
      void clearAbandonedLaunch()
      if (startupLinksComplete) void runAbandonedLaunchActions()
    }
    return
  }
  if (
    !(
      workspaceRunEntry.hasLinkedTemplateNavigation ||
      hasTemplateOnlyWorkspaceLaunch
    )
  ) {
    if (workspaceRunEntry.isPending && !isOnStartupHistoryEntry())
      workspaceRunEntry.close()
    return
  }
  if (startupTemplateNavigation === 'settled' || matchesStartupTemplateRoute())
    return

  startupTemplateNavigation = 'abandoned'
  abandonOriginalTemplateEntry?.()
  retainedTemplateRetry.value = undefined
  workspaceRunEntry.close()
  void clearLinkedTemplateRetry()
}

async function loadStartupTemplate(
  hasLinkedTemplateNavigation: boolean,
  deploymentConfirmed: boolean,
  activation?: TemplateActivationOptions,
) {
  let activatedWorkflow: ReturnType<typeof captureStartupWorkflow> | undefined
  if (startupTemplateNavigation === 'abandoned')
    return { template: undefined, activatedWorkflow }
  if (!hasLinkedTemplateNavigation && !hasTemplateOnlyWorkspaceLaunch) {
    const template = await workflowPersistence.loadTemplateFromUrlIfPresent(
      false,
      activation,
    )
    return { template, activatedWorkflow }
  }

  const canActivate = () =>
    isStartupTemplateRouteCurrent() &&
    (hasTemplateOnlyWorkspaceLaunch
      ? workspaceRunEntry.hasTemplateOnlyLaunch
      : isBootCatalogConfirmed() &&
        matchesLinkedTemplateDestination(readBootDeploymentId()))
  if ((hasLinkedTemplateNavigation && !deploymentConfirmed) || !canActivate())
    return { template: undefined, activatedWorkflow }

  const template = await workflowPersistence.loadTemplateFromUrlIfPresent(
    true,
    {
      isReady: () => canActivate() && activation?.isReady?.() !== false,
      isCurrent: () => canActivate() && activation?.isCurrent?.() !== false,
      beforeActivate: () => workspaceRunEntry.trackStartupWorkflow(undefined),
      onActivated(workflow) {
        activatedWorkflow = captureStartupWorkflow(
          workflow.instanceId,
          workflow.graph ?? undefined,
        )
      },
    },
  )
  return {
    template: activatedWorkflow ? template : undefined,
    activatedWorkflow,
  }
}

async function finishWorkspaceRunEntry(
  startup: ReturnType<typeof captureStartupWorkflow>,
  deploymentConfirmed: boolean,
  loadedTemplateId?: string,
) {
  if (!ownsWorkspaceRunEntry() || !isOnStartupHistoryEntry()) return
  const canConfirmDeployment =
    deploymentConfirmed || !workspaceRunEntry.hasLinkedTemplateNavigation
  if (
    workspaceRunEntry.isPending &&
    canConfirmDeployment &&
    readListedDeploymentId() === undefined
  )
    await useDeploymentPickStore().loadOnce()
  if (!ownsWorkspaceRunEntry() || !isOnStartupHistoryEntry()) return

  const activeWorkspaceId = useTeamWorkspaceStore().workspaceId
  const settledWorkspaceEntry = workspaceRunEntry.bind({
    workflowId: isStartupGraphCurrent(startup) ? startup.workflowId : undefined,
    activeWorkspaceId,
    deploymentConfirmed:
      canConfirmDeployment &&
      startup.workspaceId === activeWorkspaceId &&
      isBootCatalogConfirmed(),
    graph: startup.graph,
    graphGeneration: startup.graphGeneration,
    loadedTemplateId,
    activeDeploymentId: readBootDeploymentId(),
  })
  if (settledWorkspaceEntry) markWorkspaceRunEntryConsumed(window.history)
}

function needsTemplateCatalogReload(
  startup: ReturnType<typeof captureStartupWorkflow>,
) {
  const listed = readListedDeploymentId()
  return (
    listed !== undefined &&
    !isBootCatalogConfirmed(listed) &&
    isStartupGraphCurrent(startup) &&
    matchesLinkedTemplateDestination(listed)
  )
}

function retainLinkedTemplateRetry(
  startup: ReturnType<typeof captureStartupWorkflow>,
) {
  if (
    !workspaceRunEntry.hasLinkedTemplateNavigation ||
    !isStartupGraphCurrent(startup)
  )
    return false

  retainedTemplateRetry.value = startup
  return true
}

function discardRetainedTemplateRetry() {
  dismissDeploymentLookupToast()
  retainedTemplateRetry.value = undefined
  if (workspaceRunEntry.isPending) {
    workspaceRunEntry.close()
    markWorkspaceRunEntryConsumed(window.history)
  }
  void clearLinkedTemplateRetry()
}

async function preserveLinkedTemplateRetry(
  startup: ReturnType<typeof captureStartupWorkflow>,
  reloading: boolean,
) {
  if (!retainLinkedTemplateRetry(startup) && !reloading)
    await clearLinkedTemplateRetry()
}

function closeUnclaimedWorkspaceRunEntry() {
  if (
    !retainedTemplateRetry.value &&
    ownsWorkspaceRunEntry() &&
    workspaceRunEntry.isPending
  )
    workspaceRunEntry.close()
}

async function loadStartupLinks(
  startup: ReturnType<typeof captureStartupWorkflow>,
  deploymentConfirmed: boolean,
  loadedTemplateId: string | undefined,
  deferTemplateCleanup: boolean,
  retryOnReload: boolean,
) {
  let attributionStarted = false
  try {
    const sharedStatus =
      await workflowPersistence.loadSharedWorkflowFromUrlIfPresent()
    if (startupTemplateNavigation === 'abandoned') return sharedStatus
    const reloading = (await runUrlActionLoaders()) === true
    if (disposed || hasNewerWorkflowLink()) return sharedStatus

    const canRetry =
      deferTemplateCleanup &&
      !hasTemplateOnlyWorkspaceLaunch &&
      (reloading ||
        retryOnReload ||
        hasRetryableDeploymentLink() ||
        needsTemplateCatalogReload(startup))
    if (canRetry) await preserveLinkedTemplateRetry(startup, reloading)
    if (canRetry || reloading) return sharedStatus

    if (deferTemplateCleanup && !isStartupTemplateRouteCurrent())
      return sharedStatus
    if (deferTemplateCleanup) {
      startupTemplateNavigation = 'settled'
      dismissDeploymentLookupToast()
      await workflowPersistence.clearTemplateUrlIntent()
    }
    attributionStarted = true
    void finishWorkspaceRunEntry(startup, deploymentConfirmed, loadedTemplateId)
    return sharedStatus
  } finally {
    if (!attributionStarted) closeUnclaimedWorkspaceRunEntry()
  }
}

async function showReadyEditor() {
  const { useReleaseStore } =
    await import('@/platform/updates/common/releaseStore')
  if (disposed) return
  const releaseStore = useReleaseStore()
  void releaseStore.initialize()
  emit('ready')
  void useSubgraphStore().fetchSubgraphs()
}

async function loadDeferredLinkedTemplate(
  startupWorkflow: ReturnType<typeof captureStartupWorkflow>,
) {
  await showReadyEditor()
  if (disposed) return

  const isCurrent = isStartupTemplateRouteCurrent
  const isReady = () =>
    isCurrent() &&
    workspaceRunEntry.hasLinkedTemplateNavigation &&
    isStartupGraphCurrent(startupWorkflow)
  const destination = await settleLinkedTemplateDestination(isReady)
  if (disposed || !isLinkedTemplateRouteCurrent()) return
  if (destination.reloading) {
    retainLinkedTemplateRetry(startupWorkflow)
    return
  }

  if (!isReady()) {
    return {
      ...destination,
      retryOnReload: false,
      template: undefined,
      activatedWorkflow: undefined,
    }
  }

  const loaded = await loadStartupTemplate(
    true,
    destination.deploymentConfirmed,
    {
      isReady,
      isCurrent,
    },
  )
  if (isLinkedTemplateRouteCurrent()) return { ...destination, ...loaded }
}

async function completeStartupLinks(
  startupWorkflow: ReturnType<typeof captureStartupWorkflow>,
  deploymentConfirmed: boolean,
  urlTemplate: Awaited<ReturnType<typeof loadStartupTemplate>>['template'],
  hasLinkedTemplateNavigation: boolean,
  startupOutcome: StartupOutcome | undefined,
) {
  const showFallbackFirst = hasLinkedTemplateNavigation && !deploymentConfirmed
  let retryOnReload = false
  if (showFallbackFirst) {
    const deferred = await loadDeferredLinkedTemplate(startupWorkflow)
    if (!deferred || disposed) return
    urlTemplate = deferred.template
    deploymentConfirmed = deferred.deploymentConfirmed
    retryOnReload = deferred.retryOnReload
    if (deferred.activatedWorkflow) startupWorkflow = deferred.activatedWorkflow
  }
  const sharedStatus = await loadStartupLinks(
    startupWorkflow,
    deploymentConfirmed,
    urlTemplate?.id,
    hasLinkedTemplateNavigation || hasTemplateOnlyWorkspaceLaunch,
    retryOnReload,
  )

  if (!showFallbackFirst) await showReadyEditor()

  await nextTick()
  try {
    await useFirstRunEntry().handleUrlWorkflow(
      startupOutcome,
      urlTemplate?.source === 'default' ? urlTemplate.id : undefined,
      sharedStatus,
    )
  } catch (error) {
    console.error('[GraphCanvas] Failed to offer the first-run tour:', error)
  }
}

async function restoreStartupWorkflow(
  hasLinkedTemplateNavigation: boolean,
  deploymentConfirmed: boolean,
) {
  if (isSignedOutPreview()) {
    return {
      outcome: 'url-intent' as const,
      template: undefined,
      activatedWorkflow: undefined,
    }
  }
  const outcome = await workflowPersistence.initializeWorkflow()
  await workflowPersistence.restoreWorkflowTabsState()
  const result = await loadStartupTemplate(
    hasLinkedTemplateNavigation,
    deploymentConfirmed,
  )
  if (!workflowStore.activeWorkflow)
    await useWorkflowService().loadDefaultWorkflow()
  await useFirstRunEntry().handleStartupOutcome(outcome)
  return { ...result, outcome }
}

onMounted(async () => {
  if (isCloud && !hasPendingDeploymentSwitchProject()) api.prefetchNodeDefs()
  activeStartup = startupOwner
  bootstrapTracer.resumeWatchdog()
  comfyApp.vueAppReady = true
  workspaceStore.spinner = true
  let startupOutcome: StartupOutcome | undefined
  const hasLinkedTemplateNavigation =
    !isSignedOutPreview() &&
    !restoringAbandonedTemplate &&
    workspaceRunEntry.hasLinkedTemplateNavigation
  let urlTemplate: Awaited<ReturnType<typeof loadStartupTemplate>>['template']
  let deploymentConfirmed: boolean
  let startupWorkflow: ReturnType<typeof captureStartupWorkflow>
  let bootstrapOutcome: 'completed' | 'failed' = 'failed'
  let startupError: { error: unknown } | undefined
  try {
    if (restoringAbandonedTemplate) {
      workspaceRunEntry.close()
      await clearAbandonedLaunch()
    }
    ChangeTracker.init()

    await until(() => isSettingsReady.value || !!settingsError.value).toBe(true)

    if (settingsError.value) {
      bootstrapTracer.noteFailure('bootstrap/settings', settingsError.value)
      if (settingsError.value instanceof UnauthorizedError) {
        startupError = { error: settingsError.value }
        for (const key of ['Comfy.userId', 'Comfy.userName']) {
          const removal = safeLocalStorage.remove(key)
          if (!removal.ok) throw removal.error
        }
        window.location.reload()
        return
      }
      throw settingsError.value
    }

    CORE_SETTINGS.forEach(settingStore.addSetting)

    await Promise.all([
      until(() => isI18nReady.value || !!i18nError.value).toBe(true),
      bootstrapTracer.settle('bootstrap/new-user', () =>
        useNewUserService().initializeIfNewUser(),
      ),
    ])
    if (i18nError.value) {
      console.warn(
        '[GraphCanvas] Failed to load custom nodes i18n:',
        i18nError.value,
      )
    }

    await bootstrapTracer.settle('bootstrap/extensions-load', () =>
      loadExtensions(lateCustomNodeWork.signal),
    )

    const canvas = canvasRef.value
    if (!canvas) throw new TypeError('GraphCanvas mounted without a canvas')
    deploymentConfirmed = await prepareStartupDeployment(
      hasLinkedTemplateNavigation,
    )
    if (disposed) return
    await comfyApp.setup(canvas)
    await themeService.loadCustomThemePresets()
    if (disposed) return
    canvasStore.canvas = comfyApp.canvas
    canvasStore.canvas.render_canvas_border = false
    useSearchBoxStore().setPopoverRef(nodeSearchboxPopoverRef.value)

    window.app = comfyApp
    Object.defineProperty(window, 'graph', {
      configurable: true,
      get: () => comfyApp.rootGraph,
    })

    comfyAppReady.value = true

    if (comfyApp.canvas?.graph) {
      cleanupErrorHooks = installErrorClearingHooks(comfyApp.canvas.graph)
    }

    const loaded = await bootstrapTracer.settle(
      'bootstrap/workflow-restore',
      () =>
        restoreStartupWorkflow(
          hasLinkedTemplateNavigation,
          deploymentConfirmed,
        ),
    )
    startupOutcome = loaded.outcome
    urlTemplate = loaded.template
    startupWorkflow = loaded.activatedWorkflow ?? captureStartupWorkflow()
    bootstrapOutcome = 'completed'
  } catch (error) {
    if (isSignedOutPreview()) removeShareSnapshot()
    startupError = { error }
    throw error
  } finally {
    finishStartup(bootstrapOutcome, startupError)
  }
  await completeStartupLinks(
    startupWorkflow,
    deploymentConfirmed,
    urlTemplate,
    hasLinkedTemplateNavigation,
    startupOutcome,
  )
  startupLinksComplete = true
  await runAbandonedLaunchActions()
})

onBeforeUnmount(() => {
  if (isSignedOutPreview()) removeShareSnapshot()
  dismissDeploymentLookupToast()
  if (startupTemplateNavigation === 'pending') abandonOriginalTemplateEntry?.()
  if (ownsWorkspaceRunEntry()) workspaceRunEntry.close()
})

onUnmounted(() => {
  disposed = true
  lateCustomNodeWork.abort()
  void nextTick(() => {
    if (activeStartup !== startupOwner) return
    activeStartup = undefined
    workspaceStore.spinner = false
    bootstrapTracer.suspendWatchdog()
  })
  cleanupErrorHooks?.()
  cleanupErrorHooks = null
})

useEventListener(
  canvasRef,
  'pointerdown',
  collapseOutsideSelectionOnPrimaryPointerDown,
  { capture: true },
)

function forwardPointerDownPanEvent(e: PointerEvent) {
  collapseOutsideSelectionOnPrimaryPointerDown(e)
  forwardPanEvent(e, isMiddlePointerInput)
}

function forwardPointerMovePanEvent(e: PointerEvent) {
  forwardPanEvent(e, isMiddleButtonHeld)
}

function forwardPointerUpPanEvent(e: PointerEvent) {
  forwardPanEvent(e, isMiddleButtonEvent)
}

function forwardKeyDownToCanvas(e: KeyboardEvent) {
  const target = e.target
  if (
    e.defaultPrevented ||
    (target instanceof HTMLElement &&
      (target.isContentEditable ||
        target.closest('input, textarea, select, button, video, audio')))
  )
    return

  comfyApp.canvas?.processKey(e)
}

function forwardPanEvent(
  e: PointerEvent,
  isMiddleInput: (event: PointerEvent) => boolean,
) {
  if (!isMiddleInput(e)) return
  if (shouldIgnoreCopyPaste(e.target) && document.activeElement === e.target)
    return

  canvasInteractions.forwardEventToCanvas(e)
}
</script>
