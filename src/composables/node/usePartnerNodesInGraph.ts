import {
  createSharedComposable,
  tryOnScopeDispose,
  useThrottleFn,
} from '@vueuse/core'
import { computed, ref, watch } from 'vue'

import type { LGraph } from '@/lib/litegraph/src/litegraph'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { api } from '@/scripts/api'
import { useApp } from '@/scripts/appInstance'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import { reduceAllNodes } from '@/utils/graphTraversalUtil'

export interface PartnerNodeInfo {
  nodeName: string
  displayName: string
}

/**
 * Scan `graph` (subgraphs included) for partner nodes, deduped by def name.
 */
export function partnerNodesIn(graph: LGraph): PartnerNodeInfo[] {
  const nodeDefStore = useNodeDefStore()
  const partnerNodesByName = reduceAllNodes<Map<string, PartnerNodeInfo>>(
    graph,
    (found, node) => {
      const nodeDef = nodeDefStore.fromLGraphNode(node)
      if (nodeDef?.api_node) {
        found.set(nodeDef.name, {
          nodeName: nodeDef.name,
          displayName: nodeDef.display_name || nodeDef.name,
        })
      }
      return found
    },
    new Map(),
  )
  return [...partnerNodesByName.values()]
}

/**
 * Scan the active graph (subgraphs included) for partner nodes right now,
 * deduped by def name. Synchronous and unthrottled so callers that gate a
 * queue decision see the current graph, not a throttled snapshot.
 */
export function scanPartnerNodesInGraph(): PartnerNodeInfo[] {
  if (!useApp().isGraphReady) return []
  return partnerNodesIn(useApp().rootGraph)
}

/**
 * Reactive list of partner nodes (node defs with `api_node: true`) in the
 * active graph, including nodes nested in subgraphs, deduped by def name.
 */
export const usePartnerNodesInGraph = createSharedComposable(() => {
  const workflowStore = useWorkflowStore()

  const graphVersion = ref(0)
  // Leading + trailing: gate state reacts to a topology change immediately, yet
  // a drag still re-scans at most twice per burst rather than every frame.
  const bumpGraphVersion = useThrottleFn(
    () => {
      graphVersion.value++
    },
    200,
    true,
    true,
  )

  const onGraphChanged = () => {
    void bumpGraphVersion()
  }
  api.addEventListener('graphChanged', onGraphChanged)
  tryOnScopeDispose(() => {
    api.removeEventListener('graphChanged', onGraphChanged)
  })
  watch(
    () => workflowStore.activeWorkflow,
    () => {
      void bumpGraphVersion()
    },
  )

  const partnerNodes = computed<PartnerNodeInfo[]>(() => {
    // Dependency on graphVersion: re-scan when the graph mutates.
    void graphVersion.value
    return scanPartnerNodesInGraph()
  })

  const hasPartnerNodes = computed(() => partnerNodes.value.length > 0)

  return { partnerNodes, hasPartnerNodes }
})
