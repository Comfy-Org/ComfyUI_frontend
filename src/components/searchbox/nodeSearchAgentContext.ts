import { computed } from 'vue'
import type { ComputedRef } from 'vue'

import { useManagerState } from '@/platform/customNodes/manager/composables/useManagerState'
import { isCloud, isDesktop } from '@/platform/distribution/types'
import { buildEntryPointContext } from '@/platform/workflowErrors/agentEntryPoint'
import type { AgentErrorContext } from '@/platform/workflowErrors/agentErrorContext'

type NodeSearchSurface = 'node search' | 'node library'

/** The Ask agent context for a node search the person wants help with. */
export function nodeSearchAgentContext(
  query: string,
  surface: NodeSearchSurface,
  { canInstallPacks }: { canInstallPacks: boolean }
): AgentErrorContext {
  const label = query.trim()
  const context = buildEntryPointContext('node_search', {
    label,
    problems: [
      {
        message: `Searched the ${surface} for "${label}" and found no matching node.`
      }
    ]
  })
  return canInstallPacks ? context : { ...context, prefersAlternative: true }
}

export function nodeSearchAskKeys({
  canInstallPacks
}: {
  canInstallPacks: boolean
}) {
  return canInstallPacks
    ? {
        label: 'nodeSearch.askAgent.findAndInstall',
        description: 'nodeSearch.askAgent.findAndInstallDescription'
      }
    : {
        label: 'nodeSearch.askAgent.findAlternative',
        description: 'nodeSearch.askAgent.findAlternativeDescription'
      }
}

/** Whether the agent can install a node pack here: not on Cloud, nor on Desktop without Manager. */
export function useCanInstallNodePacks(): ComputedRef<boolean> {
  const { isManagerEnabled } = useManagerState()
  return computed(() => !isCloud && !(isDesktop && !isManagerEnabled.value))
}
