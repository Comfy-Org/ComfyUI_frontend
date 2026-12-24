import type { RootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { defineStore } from 'pinia'
import { computed, onScopeDispose, ref } from 'vue'

import { isGraphLoading } from '@/core/graph/graphLoadState'
import { onRootGraphReleased } from '@/core/graph/rootGraphRelease'
import { st } from '@/i18n'
import { isCloud } from '@/platform/distribution/types'
import { isMissingWarningVisible } from '@/platform/settings/missingWarningVisibility'
import { useSettingStore } from '@/platform/settings/settingStore'
import {
  dedupeMissingNodeTypes,
  removePendingMissingNodeTypesByExecutionIdPrefix,
  removePendingMissingNodeTypesByNodeId,
  removePendingMissingNodeTypesByType,
  updatePendingWarnings,
} from '@/platform/workflow/management/utils/pendingWarnings'
import { findWorkflowOwningRootGraph } from '@/platform/workflow/management/workflowOwningRootGraph'
import type { MissingNodeType } from '@/platform/workflowErrors/nodeReplacement/types'

interface MissingNodesError {
  message: string
  nodeTypes: MissingNodeType[]
}

export const useMissingNodesErrorStore = defineStore(
  'missingNodesError',
  () => {
    const errorsByRoot = ref(new Map<RootGraphId, MissingNodesError>())
    const timesAppeared = ref(0)

    onScopeDispose(
      onRootGraphReleased((rootGraphId) => {
        errorsByRoot.value.delete(rootGraphId)
      }),
    )

    function missingNodesErrorFor(
      rootGraphId: RootGraphId,
    ): MissingNodesError | null {
      return errorsByRoot.value.get(rootGraphId) ?? null
    }

    /** Error to display; `null` while the missing nodes warning is off. */
    function visibleMissingNodesErrorFor(
      rootGraphId: RootGraphId,
    ): MissingNodesError | null {
      return isMissingWarningVisible('nodes')
        ? missingNodesErrorFor(rootGraphId)
        : null
    }

    function setMissingNodeTypes(
      rootGraphId: RootGraphId,
      types: MissingNodeType[],
    ) {
      if (!types.length) {
        errorsByRoot.value.delete(rootGraphId)
        return
      }
      if (!errorsByRoot.value.has(rootGraphId)) timesAppeared.value++
      errorsByRoot.value.set(rootGraphId, {
        message: isCloud
          ? st(
              'rightSidePanel.missingNodePacks.unsupportedTitle',
              'Missing node packs',
            )
          : st('rightSidePanel.missingNodePacks.title', 'Missing Node Packs'),
        nodeTypes: dedupeMissingNodeTypes(types),
      })
    }

    /** Set missing node types. Returns true if the Errors tab and the missing nodes warning are enabled and types were set. */
    function surfaceMissingNodes(
      rootGraphId: RootGraphId,
      types: MissingNodeType[],
    ): boolean {
      setMissingNodeTypes(rootGraphId, types)
      return (
        hasMissingNodes(rootGraphId) &&
        useSettingStore().get('Comfy.RightSidePanel.ShowErrorsTab')
      )
    }

    function removeMissingNodes(
      rootGraphId: RootGraphId,
      remove: (
        types: readonly MissingNodeType[] | undefined,
      ) => MissingNodeType[],
    ) {
      const workflow = findWorkflowOwningRootGraph(rootGraphId)
      const pending = workflow?.pendingWarnings?.missingNodeTypes
      if (workflow && pending && !isGraphLoading(workflow.graph)) {
        updatePendingWarnings(workflow, { missingNodeTypes: remove(pending) })
      }
      const current = errorsByRoot.value.get(rootGraphId)
      if (current) setMissingNodeTypes(rootGraphId, remove(current.nodeTypes))
    }

    function removeMissingNodesByNodeId(
      rootGraphId: RootGraphId,
      nodeId: string,
    ) {
      removeMissingNodes(rootGraphId, (types) =>
        removePendingMissingNodeTypesByNodeId(types, nodeId),
      )
    }

    function removeMissingNodesInContainer(
      rootGraphId: RootGraphId,
      executionId: string,
    ) {
      removeMissingNodes(rootGraphId, (types) =>
        removePendingMissingNodeTypesByExecutionIdPrefix(
          types,
          `${executionId}:`,
        ),
      )
    }

    function removeMissingNodesByType(
      rootGraphId: RootGraphId,
      typesToRemove: string[],
    ) {
      removeMissingNodes(rootGraphId, (types) =>
        removePendingMissingNodeTypesByType(types, typesToRemove),
      )
    }

    function hasMissingNodes(rootGraphId: RootGraphId): boolean {
      return !!visibleMissingNodesErrorFor(rootGraphId)
    }

    function missingNodeCount(rootGraphId: RootGraphId): number {
      return visibleMissingNodesErrorFor(rootGraphId)?.nodeTypes.length ?? 0
    }

    function missingNodeExecutionIds(rootGraphId: RootGraphId): Set<string> {
      const ids = new Set<string>()
      for (const nodeType of visibleMissingNodesErrorFor(rootGraphId)
        ?.nodeTypes ?? []) {
        if (typeof nodeType !== 'string' && nodeType.nodeId != null)
          ids.add(String(nodeType.nodeId))
      }
      return ids
    }

    function updateEveryMissingNodeType(
      update: (nodeType: MissingNodeType) => MissingNodeType,
    ) {
      for (const [rootGraphId, { nodeTypes }] of errorsByRoot.value) {
        setMissingNodeTypes(rootGraphId, nodeTypes.map(update))
      }
    }

    return {
      missingNodesErrorFor,
      visibleMissingNodesErrorFor,
      appearances: computed(() => timesAppeared.value),
      setMissingNodeTypes,
      surfaceMissingNodes,
      removeMissingNodesByNodeId,
      removeMissingNodesInContainer,
      removeMissingNodesByType,
      hasMissingNodes,
      missingNodeCount,
      missingNodeExecutionIds,
      updateEveryMissingNodeType,
    }
  },
)
