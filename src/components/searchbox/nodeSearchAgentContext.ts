import { computed } from 'vue'
import type { ComputedRef } from 'vue'

import { useManagerState } from '@/platform/customNodes/manager/composables/useManagerState'
import { isCloud } from '@/platform/distribution/types'
import { buildEntryPointContext } from '@/platform/workflowErrors/agentEntryPoint'
import type { AgentErrorContext } from '@/platform/workflowErrors/agentErrorContext'
import { entryPointRowKeys } from '@/workbench/extensions/agent/utils/agentEntryPoints'

type NodeSearchSurface = 'node search' | 'node library'

export function nodeSearchAgentContext(
  query: string,
  surface: NodeSearchSurface,
  { canInstallPacks }: { canInstallPacks: boolean },
): AgentErrorContext {
  const label = query.trim()
  const context = buildEntryPointContext('node_search', {
    label,
    problems: [
      {
        message: `Searched the ${surface} for "${label}" and found no matching node.`,
      },
    ],
  })
  return canInstallPacks ? context : { ...context, prefersAlternative: true }
}

export function nodeSearchRowKeys({
  canInstallPacks,
}: {
  canInstallPacks: boolean
}) {
  return entryPointRowKeys('node_search', canInstallPacks ? 'local' : 'cloud')
}

export function useCanInstallNodePacks(): ComputedRef<boolean> {
  const { isManagerEnabled } = useManagerState()
  return computed(() => !isCloud && isManagerEnabled.value)
}
