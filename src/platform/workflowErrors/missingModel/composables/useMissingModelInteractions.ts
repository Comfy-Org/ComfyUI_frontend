import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { getNodeByExecutionId } from '@comfyorg/litegraph/utils/graphTraversalUtil'

import { useAssetDownloadStore } from '@/platform/assets/stores/assetDownloadStore'
import { useAssetsStore } from '@/platform/assets/stores/assetsStore'
import type { UploadModelSuccess } from '@/platform/assets/types/modelImport'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useMissingModelStore } from '@/platform/workflowErrors/missingModel/missingModelStore'
import type { MissingModelViewModel } from '@/platform/workflowErrors/missingModel/types'
import { useApp } from '@/scripts/appInstance'
import { useModelToNodeStore } from '@/stores/modelToNodeStore'
import { resolveNodeDisplayName } from '@/utils/nodeTitleUtil'

export function getModelStateKey(
  modelName: string,
  directory: string | null,
  isAssetSupported: boolean,
): string {
  const prefix = isAssetSupported ? 'supported' : 'unsupported'
  return `${prefix}::${directory ?? ''}::${modelName}`
}

export function getNodeDisplayLabel(
  nodeId: string | number,
  fallback: string,
): string {
  const graph = useApp().rootGraphOrUndefined
  if (!graph) return fallback
  const node = getNodeByExecutionId(graph, String(nodeId))
  return resolveNodeDisplayName(node, {
    emptyLabel: fallback,
    untitledLabel: fallback,
  })
}

export function useMissingModelInteractions() {
  const store = useMissingModelStore()
  const assetsStore = useAssetsStore()
  const assetDownloadStore = useAssetDownloadStore()
  const modelToNodeStore = useModelToNodeStore()
  const workflowStore = useWorkflowStore()

  function toggleModelExpand(key: string) {
    store.modelExpandState[key] = !isModelExpanded(key)
  }

  function isModelExpanded(key: string): boolean {
    return store.modelExpandState[key] ?? false
  }

  /** Apply selected model to referencing nodes, removing only that model from the error list. */
  function confirmLibrarySelect(
    key: string,
    modelName: string,
    referencingNodes: MissingModelViewModel['referencingNodes'],
    directory: string | null,
  ) {
    const value = store.selectedLibraryModel[key]
    if (!value || !useApp().rootGraphOrUndefined) return

    if (directory) {
      const providers = modelToNodeStore.getAllNodeProviders(directory)
      void Promise.allSettled(
        providers.map((provider) =>
          assetsStore.updateModelsForNodeType(provider.nodeDef.name),
        ),
      ).then((results) => {
        for (const r of results) {
          if (r.status === 'rejected') {
            console.warn(
              '[Missing Model] Failed to refresh model cache:',
              r.reason,
            )
          }
        }
      })
    }

    delete store.selectedLibraryModel[key]
    delete store.importTaskIds[key]
    replaceModelOnNodes(modelName, referencingNodes, value)
  }

  function replaceModelOnNodes(
    modelName: string,
    referencingNodes: MissingModelViewModel['referencingNodes'],
    value: string,
  ) {
    const graph = useApp().rootGraphOrUndefined
    if (!graph) return

    for (const ref of referencingNodes) {
      const node = getNodeByExecutionId(graph, String(ref.nodeId))
      if (node) {
        const widget = node.widgets?.find((w) => w.name === ref.widgetName)
        if (widget) {
          const oldValue = widget.value
          widget.value = value
          widget.callback?.(value)
          node.onWidgetChanged?.(widget.name, value, oldValue, widget)
        }
        node.graph?.setDirtyCanvas(true, true)
      }
    }
    workflowStore.activeWorkflow?.changeTracker.captureCanvasState()

    const nodeIdSet = new Set(referencingNodes.map((ref) => String(ref.nodeId)))
    store.removeMissingModelByNameOnNodes(
      toRootGraphId(graph.id),
      modelName,
      nodeIdSet,
    )
  }

  function getDownloadStatus(key: string) {
    const taskId = store.importTaskIds[key]
    if (!taskId) return null
    return (
      assetDownloadStore.downloadList.find((d) => d.taskId === taskId) ?? null
    )
  }

  function handleAsyncPending(
    key: string,
    taskId: string,
    modelType: string | undefined,
    filename: string,
  ) {
    store.importTaskIds[key] = taskId
    if (modelType) {
      assetDownloadStore.trackDownload(taskId, modelType, filename)
    }
  }

  function handleAsyncCompleted(modelType: string | undefined) {
    if (modelType) {
      assetsStore.invalidateModelsForCategory(modelType)
      void assetsStore.updateModelsForTag(modelType)
    }
  }

  function handleUploadedModelImport(key: string, result: UploadModelSuccess) {
    if (result.taskId) {
      handleAsyncPending(key, result.taskId, result.modelType, result.filename)
    } else if (result.status === 'success') {
      handleAsyncCompleted(result.modelType)
    }

    store.selectedLibraryModel[key] = result.filename
  }

  return {
    toggleModelExpand,
    isModelExpanded,
    confirmLibrarySelect,
    replaceModelOnNodes,
    getDownloadStatus,
    handleUploadedModelImport,
  }
}
