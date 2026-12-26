import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import type { NodeState } from '@comfyorg/graph-model/nodeState'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import { computed } from 'vue'

import { useAppMode } from '@/composables/useAppMode'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import type {
  ProcessedWidget,
  WidgetUiCallbacks,
} from '@/renderer/extensions/vueNodes/composables/processedWidgetRenderModel'
import { computeProcessedWidgets } from '@/renderer/extensions/vueNodes/composables/processedWidgetRenderModel'
import { useNodeEventHandlers } from '@/renderer/extensions/vueNodes/composables/useNodeEventHandlers'
import { useNodeTooltips } from '@/renderer/extensions/vueNodes/composables/useNodeTooltips'
import { nodeHasError } from '@/renderer/extensions/vueNodes/utils/nodeErrorState'
import { useApp } from '@/scripts/appInstance'
import { nodeTypeValidForApp } from '@/stores/appModeStore'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import { getNodeByState } from '@/utils/graphTraversalUtil'

export { computeProcessedWidgets }
export type { ProcessedWidget }

function getHostNode(nodeData: NodeState): LGraphNode | null {
  const rootGraph = useApp().rootGraphOrUndefined
  return rootGraph ? getNodeByState(rootGraph, nodeData) : null
}

export function useProcessedWidgets(
  nodeDataGetter: () => NodeState | undefined,
  widgetIdsGetter: () => readonly WidgetId[] | undefined = () => undefined,
  {
    contextMenu = true,
    mountDomWidgets = true,
  }: { contextMenu?: boolean; mountDomWidgets?: boolean } = {},
) {
  const canvasStore = useCanvasStore()
  const executionErrorStore = useExecutionErrorStore()
  const settingStore = useSettingStore()
  const { isSelectInputsMode } = useAppMode()
  const { handleNodeRightClick } = useNodeEventHandlers()

  const nodeType = computed(() => nodeDataGetter()?.type || '')
  const { getWidgetTooltip } = useNodeTooltips(nodeType)

  const ui: WidgetUiCallbacks = {
    getTooltipText: getWidgetTooltip,
    handleNodeRightClick: contextMenu ? handleNodeRightClick : undefined,
  }

  const showAdvanced = computed(
    () =>
      nodeDataGetter()?.showAdvanced ||
      settingStore.get('Comfy.Node.AlwaysShowAdvancedWidgets'),
  )

  const canSelectInputs = computed(() => {
    const nodeData = nodeDataGetter()
    if (!nodeData) return false
    return (
      isSelectInputsMode.value &&
      nodeData.mode === LGraphEventMode.ALWAYS &&
      nodeTypeValidForApp(nodeData.type) &&
      !nodeHasError(
        nodeData,
        executionErrorStore.viewedDiagnostics,
        getHostNode(nodeData),
      )
    )
  })

  const processedWidgets = computed((): ProcessedWidget[] =>
    computeProcessedWidgets({
      nodeData: nodeDataGetter(),
      widgetIds: widgetIdsGetter(),
      graphId: canvasStore.rootGraphId,
      showAdvanced: showAdvanced.value,
      isGraphReady: useApp().isGraphReady,
      rootGraph: useApp().rootGraphOrUndefined ?? null,
      ui,
      mountDomWidgets,
    }),
  )

  return {
    canSelectInputs,
    nodeType,
    processedWidgets,
  }
}
