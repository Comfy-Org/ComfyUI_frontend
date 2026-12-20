import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { reportError } from '@comfyorg/telemetry/reportError'

import { useToast } from '@/components/ui/toast/toastStore'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useApp } from '@/scripts/appInstance'
import { useSubgraphNavigationStore } from '@/stores/subgraphNavigationStore'
import { useAgentConsent } from '@/workbench/extensions/agent/composables/agent/useAgentConsent'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'
import type {
  AgentNodeAsk,
  NodeAskInputMethod,
} from '@/workbench/extensions/agent/types/agentNodeAsk'
import { captureNodeReference } from '@/workbench/extensions/agent/utils/captureNodeReference'

export function useAskAgentAboutNodes() {
  const { t } = useI18n()
  const panelStore = useAgentPanelStore()
  const workflowStore = useWorkflowStore()
  const { withConsent } = useAgentConsent()

  const canAskAgent = computed(() => panelStore.enabled)

  function captureTargets(nodes: readonly LGraphNode[]) {
    const viewedGraph = useApp().canvasOrUndefined?.graph ?? null
    const hostPath =
      viewedGraph?.isRootGraph === false
        ? useSubgraphNavigationStore().currentHostPath
        : []
    return nodes.map((node) =>
      captureNodeReference({
        node,
        locatorId: workflowStore.nodeToNodeLocatorId(node),
        viewedGraph,
        hostPath,
      }),
    )
  }

  async function askAgentAboutNodes(
    text: string,
    nodes: readonly LGraphNode[],
    inputMethod: NodeAskInputMethod = 'selection_toolbox',
  ): Promise<void> {
    const question = text.trim()
    if (!panelStore.enabled || !question || !nodes.length) return
    const activeWorkflow = workflowStore.activeWorkflow
    const references = captureTargets(nodes)
    if (references.some((node) => node === undefined)) {
      useToast().warning(t('agent.unknownNodeInstance'))
      return
    }
    const request: AgentNodeAsk = {
      text: question,
      nodes: references.filter((node) => node !== undefined),
      workflowPath: activeWorkflow?.path,
      workflowInstanceId: activeWorkflow?.instanceId,
      inputMethod,
    }

    const send = (): void => {
      if (!panelStore.enabled) return
      const current = workflowStore.activeWorkflow
      if (
        request.workflowInstanceId !== undefined &&
        (current?.instanceId !== request.workflowInstanceId ||
          current.path !== request.workflowPath)
      )
        return
      panelStore.view = { screen: 'chat' }
      panelStore.open('selection_toolbox')
      panelStore.pendingNodeAsk = request
    }

    if (panelStore.isVisible) {
      send()
      return
    }

    panelStore.suppressRestoredOpen()
    try {
      await withConsent('button_click', send)
    } catch (error) {
      reportError(error, {
        surface: 'agent',
        errorType: 'agent_consent_setting_load_failure',
      })
    }
  }

  return { canAskAgent, askAgentAboutNodes }
}
