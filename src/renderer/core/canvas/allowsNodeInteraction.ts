import type { LGraphCanvas } from '@/lib/litegraph/src/LGraphCanvas'
import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'

export function allowsNodeInteraction(
  canvas: Pick<LGraphCanvas, 'allow_interaction'> | null | undefined,
  node: Pick<LGraphNode, 'flags'> | null | undefined,
): boolean {
  return !!(canvas?.allow_interaction || node?.flags.allow_interaction)
}
