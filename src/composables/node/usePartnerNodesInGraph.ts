import {
  createSharedComposable,
  tryOnScopeDispose,
  useThrottleFn,
} from '@vueuse/core'
import { computed, ref, watch } from 'vue'

import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { api } from '@/scripts/api'
import { useApp } from '@/scripts/appInstance'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import { reduceAllNodes } from '@/utils/graphTraversalUtil'

export interface PartnerNodeInfo {
  nodeName: string
  displayName: string
}

export function scanPartnerNodesInGraph(): PartnerNodeInfo[] {
  if (!useApp().isGraphReady) return []
  const nodeDefStore = useNodeDefStore()
  const partnerNodesByName = reduceAllNodes<Map<string, PartnerNodeInfo>>(
    useApp().rootGraph,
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

export const usePartnerNodesInGraph = createSharedComposable(() => {
  const workflowStore = useWorkflowStore()

  const graphVersion = ref(0)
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
    void graphVersion.value
    return scanPartnerNodesInGraph()
  })

  const hasPartnerNodes = computed(() => partnerNodes.value.length > 0)

  return { partnerNodes, hasPartnerNodes }
})
