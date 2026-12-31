import { isCloud } from '@/platform/distribution/types'
import { buildEntryPointContext } from '@/platform/workflowErrors/agentEntryPoint'
import type { AgentErrorContext } from '@/platform/workflowErrors/agentErrorContext'
import { entryPointRowKeys } from '@/workbench/extensions/agent/utils/agentEntryPoints'

const GENERIC_MODELS_FOLDER = 'models'

interface ModelPickTarget {
  nodeId: string
  nodeType: string
  nodeTitle?: string
  widgetName: string
}

interface ModelSearchTarget {
  folder?: string
  pick?: ModelPickTarget
}

function targetDetails({ folder, pick }: ModelSearchTarget) {
  const lines = [
    folder && folder !== GENERIC_MODELS_FOLDER && `Folder: ${folder}`,
    pick && `Widget: ${pick.widgetName}`,
  ].filter(Boolean)
  return lines.length > 0 ? lines.join('\n') : undefined
}

function searchMessage(label: string, pick: ModelPickTarget | undefined) {
  return pick
    ? `Searched for a model for the "${pick.widgetName}" input of this node and found no match for "${label}". Find one, download it if needed, and set it on that input.`
    : `Searched the model library for "${label}" and found no matching model.`
}

/** The Ask agent context for a model search; a node pick lets the agent finish it. */
export function modelSearchAgentContext(
  query: string,
  target: ModelSearchTarget = {},
): AgentErrorContext {
  const label = query.trim()
  const { pick } = target
  const details = targetDetails(target)
  return buildEntryPointContext('model_search', {
    label,
    problems: [
      {
        message: searchMessage(label, pick),
        ...(pick && {
          nodeId: pick.nodeId,
          nodeType: pick.nodeType,
          ...(pick.nodeTitle && { nodeTitle: pick.nodeTitle }),
        }),
        ...(details && { details }),
      },
    ],
  })
}

/** The model search row and link copy: download it, or find a similar one on Cloud. */
export const MODEL_SEARCH_ROW_KEYS = entryPointRowKeys(
  'model_search',
  isCloud ? 'cloud' : 'local',
)
