import { isCloud } from '@/platform/distribution/types'
import { buildEntryPointContext } from '@/platform/workflowErrors/agentEntryPoint'
import type { AgentErrorContext } from '@/platform/workflowErrors/agentErrorContext'

type NodeSearchSurface = 'node search' | 'node library'

/** The Ask agent context for a node search the person wants help with. */
export function nodeSearchAgentContext(
  query: string,
  surface: NodeSearchSurface
): AgentErrorContext {
  const label = query.trim()
  return buildEntryPointContext('node_search', {
    label,
    problems: [
      {
        message: `Searched the ${surface} for "${label}" and found no matching node.`
      }
    ]
  })
}

// Cloud can't install node packs, so its row asks for an alternative instead.
export const NODE_SEARCH_ASK_KEYS = isCloud
  ? {
      label: 'nodeSearch.askAgent.findAlternative',
      description: 'nodeSearch.askAgent.findAlternativeDescription'
    }
  : {
      label: 'nodeSearch.askAgent.findAndInstall',
      description: 'nodeSearch.askAgent.findAndInstallDescription'
    }
