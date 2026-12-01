import { isCloud } from '@/platform/distribution/types'
import { buildEntryPointContext } from '@/platform/workflowErrors/agentEntryPoint'
import type { AgentErrorContext } from '@/platform/workflowErrors/agentErrorContext'

/** The Ask agent context for a model search the person wants help with. */
export function modelSearchAgentContext(query: string): AgentErrorContext {
  const label = query.trim()
  return buildEntryPointContext('model_search', {
    label,
    problems: [
      {
        message: `Searched the model library for "${label}" and found no matching model.`
      }
    ]
  })
}

// Cloud can't import models, so its row asks for a similar one instead.
export const MODEL_SEARCH_ASK_KEY = isCloud
  ? 'modelSearch.askAgent.findSimilar'
  : 'modelSearch.askAgent.findAndDownload'
