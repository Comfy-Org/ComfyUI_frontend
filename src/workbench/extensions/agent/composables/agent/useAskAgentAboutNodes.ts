import { computed } from 'vue'

import { reportError } from '@comfyorg/telemetry/reportError'

import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasSnippetStore } from '@/workbench/extensions/agent/canvasSnippets/canvasSnippetStore'
import { DEV_CANVAS_SNIPPETS } from '@/workbench/extensions/agent/canvasSnippets/devCanvasSnippets'
import { useAgentConsent } from '@/workbench/extensions/agent/composables/agent/useAgentConsent'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'
import type {
  AgentNodeAsk,
  NodeAskInputMethod
} from '@/workbench/extensions/agent/types/agentNodeAsk'

/**
 * Sends a question about canvas nodes to the current chat in the agent panel,
 * opening the panel after consent when it is closed.
 */
export function useAskAgentAboutNodes() {
  const panelStore = useAgentPanelStore()
  const workflowStore = useWorkflowStore()
  const { withConsent } = useAgentConsent()

  const canAskAgent = computed(() => panelStore.enabled)

  async function askAgentAboutNodes(
    text: string,
    nodes: readonly LGraphNode[],
    inputMethod: NodeAskInputMethod = 'selection_toolbox'
  ): Promise<void> {
    const question = text.trim()
    if (!panelStore.enabled || !question || !nodes.length) return
    if (DEV_CANVAS_SNIPPETS) {
      const snippets = useCanvasSnippetStore()
      const snippet = snippets.ask(
        question,
        nodes.map((node) => ({
          id: String(node.id),
          title: node.title || node.type
        }))
      )
      const composer = document
        .querySelector('[data-testid="ask-agent-composer"]')
        ?.getBoundingClientRect()
      const from = composer && {
        x: composer.x,
        y: composer.y,
        width: composer.width,
        height: composer.height
      }
      snippets.open(snippet.id, from ?? null, from ?? null)
      return
    }
    const activeWorkflow = workflowStore.activeWorkflow
    const request: AgentNodeAsk = {
      text: question,
      nodes: nodes.map((node) => ({
        id: String(node.id),
        locatorId: workflowStore.nodeToNodeLocatorId(node),
        title: node.title || node.type
      })),
      workflowPath: activeWorkflow?.path,
      workflowInstanceId: activeWorkflow?.instanceId,
      inputMethod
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
        errorType: 'agent_consent_setting_load_failure'
      })
    }
  }

  return { canAskAgent, askAgentAboutNodes }
}
