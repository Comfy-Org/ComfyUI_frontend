import { defineStore } from 'pinia'
import { ref, computed, watch } from 'vue'
import { useEventListener } from '@vueuse/core'

import { useAppMode } from '@/composables/useAppMode'
import { SubgraphNode } from '@/lib/litegraph/src/subgraph/SubgraphNode'
import type {
  InputWidgetConfig,
  LinearData,
  LinearInput
} from '@/platform/workflow/management/stores/comfyWorkflow'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useSidebarTabStore } from '@/stores/workspace/sidebarTabStore'
import { useApp } from '@/scripts/appInstance'
import type { ComfyApp } from '@/types/comfy'
import { isGraphLoading } from '@/core/graph/graphLoadState'
import { resolveSubgraphInputTarget } from '@/core/graph/subgraph/resolveSubgraphInputTarget'
import type { LGraph } from '@/lib/litegraph/src/litegraph'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import {
  getWidgetIdForNode,
  resolveNode,
  resolveNodeWidget
} from '@/utils/litegraphUtil'
import { parseNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import {
  isWidgetId,
  parseWidgetId,
  widgetId
} from '@comfyorg/graph-model/widgetId'
import type { ViewMode } from '@comfyorg/graph-model/appMode'

function findWidgetByEntityId(
  rootGraph: LGraph,
  widgetId: WidgetId
): IBaseWidget | undefined {
  for (const node of rootGraph.nodes) {
    const widget = node.widgets?.find(
      (w) => getWidgetIdForNode(node, w) === widgetId
    )
    if (widget) return widget
  }
  return undefined
}

export function nodeTypeValidForApp(type: string) {
  return !['Note', 'MarkdownNote'].includes(type)
}

export const useAppModeStore = defineStore('appMode', () => {
  const { getCanvas } = useCanvasStore()
  const settingStore = useSettingStore()
  const workflowStore = useWorkflowStore()
  const { mode, setMode, isAppMode, isBuilderMode, isSelectMode } = useAppMode()

  const showVueNodeSwitchPopup = ref(false)

  const viewMode = computed<ViewMode>(() => (isAppMode.value ? 'app' : 'graph'))

  /**
   * Frame-lagged mirror of {@link viewMode} driving the view-mode toggle's
   * segment morph. The two-frame lag lets a toggle that mounts mid-switch
   * render the previous mode first, then animate in. Kept in the store so it
   * outlives the graph-mode toggle unmounting as the app toggle replaces it.
   */
  const displayViewMode = ref<ViewMode>(viewMode.value)
  let outerFrame: number | undefined
  let innerFrame: number | undefined
  watch(viewMode, (next) => {
    if (outerFrame !== undefined) cancelAnimationFrame(outerFrame)
    if (innerFrame !== undefined) cancelAnimationFrame(innerFrame)
    outerFrame = requestAnimationFrame(() => {
      innerFrame = requestAnimationFrame(() => {
        displayViewMode.value = next
      })
    })
  })

  const selectedInputs = ref<LinearInput[]>([])
  const selectedOutputs = ref<NodeId[]>([])
  const hasOutputs = computed(() => !!selectedOutputs.value.length)
  const hasNodes = computed(() => {
    // Nodes are not reactive, so trigger recomputation when workflow changes
    void workflowStore.activeWorkflow
    void mode.value
    const app = useApp()
    return app.isGraphReady && app.rootGraph.nodes.length > 0
  })

  function pruneLinearData(data: Partial<LinearData> | undefined): {
    inputs: LinearInput[]
    outputs: NodeId[]
  } {
    const rawInputs = data?.inputs ?? []
    const rawOutputs = data?.outputs ?? []
    const app = useApp()
    const rootGraph = app.isGraphReady ? app.rootGraph : undefined
    if (!rootGraph) {
      return {
        inputs: rawInputs,
        outputs: rawOutputs.flatMap((nodeId) => {
          const parsedNodeId = parseNodeId(nodeId)
          return parsedNodeId ? [parsedNodeId] : []
        })
      }
    }
    const inputsById = new Map<LinearInput[0], LinearInput>()
    for (const rawInput of rawInputs) {
      const entry = upgradeAndValidateInput(rawInput, rootGraph)
      if (!entry) continue
      const [id, , config] = entry
      const first = inputsById.get(id)
      if (!first) inputsById.set(id, entry)
      else if (config) first[2] = { ...first[2], ...config }
    }
    return {
      inputs: [...inputsById.values()],
      outputs: rawOutputs.flatMap((nodeId) => {
        const parsedNodeId = parseNodeId(nodeId)
        if (!parsedNodeId) return []
        return isGraphLoading(rootGraph) || resolveNode(parsedNodeId)
          ? [parsedNodeId]
          : []
      })
    }
  }

  function buildEntry(
    widgetId: WidgetId,
    name: string,
    config: InputWidgetConfig | undefined
  ): LinearInput {
    return config === undefined ? [widgetId, name] : [widgetId, name, config]
  }

  function upgradeAndValidateInput(
    input: LinearInput,
    rootGraph: ComfyApp['rootGraph']
  ): LinearInput | null {
    const [storedId, widgetName, config] = input

    if (typeof storedId === 'string' && isWidgetId(storedId)) {
      const widget = findWidgetByEntityId(rootGraph, storedId)
      if (widget) return buildEntry(storedId, widgetName, config)
      const { nodeId, name } = parseWidgetId(storedId)
      if (rootGraph.getNodeById(nodeId)) {
        return buildEntry(
          widgetId(rootGraph.id, nodeId, name),
          widgetName,
          config
        )
      }
      return null
    }

    if (typeof storedId === 'string' && storedId.includes(':')) {
      const [, widget] = resolveNodeWidget(storedId, widgetName)
      if (!widget?.widgetId) return null
      return buildEntry(widget.widgetId, widgetName, config)
    }

    const directNodeId = parseNodeId(storedId)
    const directNode = directNodeId ? rootGraph.getNodeById(directNodeId) : null
    const directWidget = directNode?.widgets?.find((w) => w.name === widgetName)
    if (directNode && directWidget) {
      const derivedId = getWidgetIdForNode(directNode, directWidget)
      if (derivedId) return buildEntry(derivedId, widgetName, config)
    }

    const matches: LinearInput[] = rootGraph.nodes.flatMap((node) => {
      if (!(node instanceof SubgraphNode)) return []
      return node.inputs.flatMap((inputSlot): LinearInput[] => {
        if (!inputSlot.widgetId) return []
        const target = resolveSubgraphInputTarget(node, inputSlot.name)
        if (
          target?.nodeId !== String(storedId) ||
          target.widgetName !== widgetName
        ) {
          return []
        }
        return [buildEntry(inputSlot.widgetId, inputSlot.name, config)]
      })
    })
    if (matches.length === 1) return matches[0]
    if (matches.length > 1) {
      console.warn(
        '[appModeStore] dropping ambiguous legacy selectedInput tuple',
        { storedId, widgetName }
      )
      return null
    }

    console.warn(
      '[appModeStore] dropping legacy selectedInput tuple — no canonical identity available',
      { storedId, widgetName }
    )
    return null
  }

  function warnOnUninterpretableAppConfig(
    data: Partial<LinearData> | undefined,
    resolvedInputs: LinearInput[],
    resolvedOutputs: NodeId[]
  ) {
    const app = useApp()
    if (
      !app.isGraphReady ||
      isGraphLoading(app.rootGraph) ||
      !app.rootGraph.nodes.length
    )
      return

    const hadConfig = !!(data?.inputs?.length || data?.outputs?.length)
    if (!hadConfig || resolvedInputs.length || resolvedOutputs.length) return

    console.warn(
      '[appModeStore] app config could not be interpreted; no inputs or outputs resolved from linearData',
      {
        inputs: data.inputs,
        outputs: data.outputs
      }
    )
  }

  function loadSelections(data: Partial<LinearData> | undefined) {
    const { inputs, outputs } = pruneLinearData(data)
    selectedInputs.value = inputs
    selectedOutputs.value = outputs
    warnOnUninterpretableAppConfig(data, inputs, outputs)
  }

  function resetSelectedToWorkflow() {
    const { activeWorkflow } = workflowStore
    if (!activeWorkflow) return

    const source =
      activeWorkflow.changeTracker.activeState.extra?.linearData ??
      activeWorkflow.initialState.extra?.linearData
    loadSelections(source)
  }

  useEventListener(
    () => {
      const app = useApp()
      return app.isGraphReady ? app.rootGraph.events : undefined
    },
    'configured',
    resetSelectedToWorkflow
  )

  function writeLinearData(inputs: LinearInput[], outputs: NodeId[]) {
    const app = useApp()
    if (!app.isGraphReady || isGraphLoading(app.rootGraph)) return
    app.rootGraph.extra.linearData = {
      inputs: inputs.map(([id, name, config]): LinearInput =>
        config
          ? [id, name, JSON.parse(JSON.stringify(config)) as InputWidgetConfig]
          : [id, name]
      ),
      outputs: [...outputs]
    }
    workflowStore.activeWorkflow?.changeTracker.captureCanvasState()
  }

  watch(
    () =>
      isBuilderMode.value
        ? { inputs: selectedInputs.value, outputs: selectedOutputs.value }
        : null,
    (data) => data && writeLinearData(data.inputs, data.outputs),
    { deep: true }
  )

  let unwatchReadOnly: (() => void) | undefined
  function enforceReadOnly(inSelect: boolean) {
    const canvas = getCanvas()
    canvas.read_only = inSelect
    unwatchReadOnly?.()
    if (inSelect)
      unwatchReadOnly = watch(
        () => canvas.read_only,
        () => (canvas.read_only = true)
      )
  }

  function autoEnableVueNodes(inSelect: boolean) {
    if (!inSelect) return
    if (!settingStore.get('Comfy.VueNodes.Enabled')) {
      settingStore.setInBackground('Comfy.VueNodes.Enabled', true)

      if (!settingStore.get('Comfy.AppBuilder.VueNodeSwitchDismissed')) {
        showVueNodeSwitchPopup.value = true
      }
    }
  }

  watch(isSelectMode, (inSelect) => {
    enforceReadOnly(inSelect)
    autoEnableVueNodes(inSelect)
  })

  function enterBuilder() {
    resetSelectedToWorkflow()

    useSidebarTabStore().activeSidebarTabId = null

    setMode(
      mode.value === 'app' && hasOutputs.value
        ? 'builder:arrange'
        : 'builder:inputs'
    )
  }

  function exitBuilder() {
    resetSelectedToWorkflow()
    setMode('graph')
  }

  function removeSelectedInput(widget: IBaseWidget) {
    const targetEntityId = widget.widgetId
    if (!targetEntityId) return
    const index = selectedInputs.value.findIndex(
      ([id]) => id === targetEntityId
    )
    if (index !== -1) selectedInputs.value.splice(index, 1)
  }

  function updateInputConfig(widget: IBaseWidget, config: InputWidgetConfig) {
    const targetEntityId = widget.widgetId
    if (!targetEntityId) return
    const index = selectedInputs.value.findIndex(
      ([id]) => id === targetEntityId
    )
    if (index === -1) return
    const [id, type, options] = selectedInputs.value[index]
    selectedInputs.value.splice(index, 1, [id, type, { ...options, ...config }])
    if (!isBuilderMode.value)
      writeLinearData(selectedInputs.value, selectedOutputs.value)
  }

  return {
    enterBuilder,
    exitBuilder,
    hasNodes,
    hasOutputs,
    loadSelections,
    pruneLinearData,
    removeSelectedInput,
    resetSelectedToWorkflow,
    selectedInputs,
    selectedOutputs,
    updateInputConfig,
    showVueNodeSwitchPopup,
    viewMode,
    displayViewMode
  }
})
