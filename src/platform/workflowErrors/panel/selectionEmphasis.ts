import { cn } from '@comfyorg/tailwind-utils'

import type { MissingNodeType } from '@/platform/workflowErrors/nodeReplacement/types'

const EMPHASIS_CLASS = 'rounded-sm bg-primary/30 -mx-1.5 px-1.5'

const TRANSITION_CLASS =
  'transition-[background-color,margin,padding,border-radius] duration-200'

export function selectionEmphasisClass(highlighted: boolean | undefined) {
  return cn(TRANSITION_CLASS, highlighted && EMPHASIS_CLASS)
}

export function someNodeTypeInSelection(
  nodeTypes: MissingNodeType[],
  nodeIds: Set<string> | undefined,
): boolean {
  if (!nodeIds?.size) return false
  return nodeTypes.some(
    (nodeType) =>
      typeof nodeType !== 'string' &&
      nodeType.nodeId != null &&
      nodeIds.has(String(nodeType.nodeId)),
  )
}
