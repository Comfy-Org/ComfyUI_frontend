import { reportError } from '@comfyorg/telemetry/reportError'

import { setNodeWidgetValue } from '@/core/graph/widgets/nodeWidgetValues'
import {
  getStoredAssetRoot,
  isGeneratedTempOutput
} from '@/platform/assets/adapters/outputAssetMappers'
import { getStoredOutputIdentity } from '@/platform/assets/adapters/outputAssetResolver'
import type { AssetItem } from '@comfyorg/assets-core/schema'
import { getAssetStoredFilename } from '@/platform/assets/utils/assetStoragePolicy'
import {
  getAssetType,
  getOutputSubfolder
} from '@comfyorg/assets-core/metadata'
import { clearDeletedAssetWidgetValues } from '@/platform/assets/integration/clearDeletedAssetWidgetValues'
import { clearNodePreviewCacheForValues } from '@/platform/assets/integration/clearNodePreviewCacheForValues'
import { markDeletedAssetsAsMissingMedia } from '@/platform/assets/integration/markDeletedAssetsAsMissingMedia'
import { withNodeAddSource } from '@/platform/telemetry/nodeAdded/nodeAddSource'
import { useWorkflowActionsService } from '@/platform/workflow/core/services/workflowActionsService'
import type { WorkflowOpenResult } from '@/platform/workflow/core/services/workflowActionsService'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import {
  extractApiPromptFromAsset,
  extractWorkflowFromAsset
} from '@/platform/workflow/utils/workflowExtractionUtil'
import { useApp } from '@/scripts/appInstance'
import { isGraphLoadFailurePresented } from '@/services/graphLoadFailure'
import { useLitegraphService } from '@/services/litegraphService'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'
import { createAnnotatedPath } from '@/utils/createAnnotatedPath'
import { detectNodeTypeFromFilename } from '@/platform/assets/integration/loaderNodeUtil'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { isLGraphNode, isSelectOnly } from '@/utils/litegraphUtil'
import { isResultItemType } from '@/utils/typeGuardUtil'

export function useAssetEditorActions() {
  const workflowActions = useWorkflowActionsService()
  const litegraphService = useLitegraphService()
  const nodeDefStore = useNodeDefStore()

  function annotatedLoaderPath(asset: AssetItem) {
    const assetType =
      getStoredAssetRoot(asset) ??
      (isGeneratedTempOutput(asset) ? 'temp' : getAssetType(asset, 'input'))
    return createAnnotatedPath({
      filename: getAssetStoredFilename(
        asset,
        asset.hash ?? getStoredOutputIdentity(asset)?.hash
      ),
      subfolder: getOutputSubfolder(asset) ?? '',
      type: isResultItemType(assetType) ? assetType : undefined
    })
  }

  function setLoaderFile(
    node: LGraphNode,
    widgetName: string,
    asset: AssetItem
  ) {
    const annotated = annotatedLoaderPath(asset)
    const widget = node.widgets?.find((w) => w.name === widgetName)
    if (widget) {
      widget.value = annotated
      widget.callback?.(annotated)
    }
    node.graph?.setDirtyCanvas(true, true)
  }

  function insertAssetLoader(asset: AssetItem, index = 0) {
    const { nodeType, widgetName } = detectNodeTypeFromFilename(asset.name)
    if (!nodeType || !widgetName) return { kind: 'unsupported' } as const

    const center = litegraphService.getCanvasCenter()
    const node = withNodeAddSource('programmatic', () =>
      litegraphService.addNodeOnGraph(nodeDefStore.nodeDefsByName[nodeType], {
        pos: [center[0] + index * 50, center[1] + index * 50]
      })
    )
    if (!node) return { kind: 'failed' } as const

    setLoaderFile(node, widgetName, asset)
    return { kind: 'success', nodeType } as const
  }

  /** Whether the canvas accepts edits: not read-only and not in select-only mode. */
  function canEditCanvas() {
    const { canvas } = useApp()
    return !canvas.read_only && !isSelectOnly(canvas)
  }

  function takesFile(node: LGraphNode, widgetName: string) {
    const isLinked = node.inputs.some(
      (input, slot) =>
        input.widget?.name === widgetName && node.isInputConnected(slot)
    )
    return !isLinked && !!node.widgets?.some((w) => w.name === widgetName)
  }

  /** The selected node that loads this asset's file type, when the canvas can be edited, exactly one is selected and its file is not set by a link. */
  function findSelectedLoader(asset: AssetItem): LGraphNode | undefined {
    const { nodeType, widgetName } = detectNodeTypeFromFilename(asset.name)
    if (!nodeType || !widgetName) return undefined
    if (!canEditCanvas()) return undefined
    const selected = [...useApp().canvas.selectedItems].filter(isLGraphNode)
    if (selected.length !== 1) return undefined
    const [node] = selected
    return node.type === nodeType && takesFile(node, widgetName)
      ? node
      : undefined
  }

  function loadAssetIntoSelectedNode(asset: AssetItem) {
    const { nodeType, widgetName } = detectNodeTypeFromFilename(asset.name)
    if (!nodeType || !widgetName) return { kind: 'unsupported' } as const
    const node = findSelectedLoader(asset)
    if (!node) return { kind: 'noTarget', nodeType } as const

    try {
      setNodeWidgetValue(node, widgetName, annotatedLoaderPath(asset))
    } catch (error) {
      reportError(error, {
        surface: 'assets',
        errorType: 'error_notifying_loader_file_change'
      })
    }
    node.graph?.setDirtyCanvas(true, true)
    useWorkflowStore().activeWorkflow?.changeTracker.captureCanvasState()
    return { kind: 'success', nodeType } as const
  }

  async function openApiPromptAsWorkflow(
    asset: AssetItem,
    filename: string
  ): Promise<WorkflowOpenResult> {
    try {
      const apiPrompt = await extractApiPromptFromAsset(asset)
      if (!useApp().isApiJson(apiPrompt)) return { success: false }
      await useApp().loadApiJson(apiPrompt, filename, { initiator: 'user' })
      return { success: true }
    } catch (error) {
      console.error('Failed to open API graph as workflow:', error)
      reportError(error, {
        surface: 'assets',
        errorType: 'asset_api_prompt_open_failure'
      })
      return {
        success: false,
        error: error instanceof Error ? error.message : undefined,
        errorPresentation: isGraphLoadFailurePresented(error)
          ? 'handled'
          : undefined
      }
    }
  }

  async function openAssetWorkflow(asset: AssetItem) {
    const { workflow, filename } = await extractWorkflowFromAsset(asset)
    return workflow
      ? await workflowActions.openWorkflowAction(workflow, filename)
      : await openApiPromptAsWorkflow(asset, filename)
  }

  async function exportAssetWorkflow(asset: AssetItem) {
    const { workflow, filename } = await extractWorkflowFromAsset(asset)
    return await workflowActions.exportWorkflowAction(workflow, filename)
  }

  return {
    insertAssetLoader,
    canEditCanvas,
    findSelectedLoader,
    loadAssetIntoSelectedNode,
    openAssetWorkflow,
    exportAssetWorkflow
  }
}

export function reconcileDeletedAssetReferences(deletedVariants: Set<string>) {
  if (!deletedVariants.size) return
  const rootGraph = useApp().rootGraph
  const nodeOutputStore = useNodeOutputStore()
  markDeletedAssetsAsMissingMedia(rootGraph, deletedVariants)
  clearNodePreviewCacheForValues(rootGraph, deletedVariants, (node) =>
    nodeOutputStore.removeNodeOutputsForNode(node)
  )
  clearDeletedAssetWidgetValues(rootGraph, deletedVariants)
  useWorkflowStore().activeWorkflow?.changeTracker.captureCanvasState()
}
