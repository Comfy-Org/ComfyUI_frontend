import { isCloud } from '@/platform/distribution/types'
import { buildEntryPointContext } from '@/platform/workflowErrors/agentEntryPoint'
import type { AgentErrorContext } from '@/platform/workflowErrors/agentErrorContext'
import { entryPointRowKeys } from '@/workbench/extensions/agent/utils/agentEntryPoints'

interface ModelSearchTarget {
  folder?: string
  nodeType?: string
}

function targetDetails({ folder, nodeType }: ModelSearchTarget) {
  const lines = [
    folder && `Folder: ${folder}`,
    nodeType && `For node: ${nodeType}`
  ].filter(Boolean)
  return lines.length > 0 ? lines.join('\n') : undefined
}

/** The Ask agent context for a model search the person wants help with. */
export function modelSearchAgentContext(
  query: string,
  target: ModelSearchTarget = {}
): AgentErrorContext {
  const label = query.trim()
  const details = targetDetails(target)
  return buildEntryPointContext('model_search', {
    label,
    problems: [
      {
        message: `Searched the model library for "${label}" and found no matching model.`,
        ...(details && { details })
      }
    ]
  })
}

/** The model search row and link copy: download it, or find a similar one on Cloud. */
export const MODEL_SEARCH_ROW_KEYS = entryPointRowKeys(
  'model_search',
  isCloud ? 'cloud' : 'local'
)
