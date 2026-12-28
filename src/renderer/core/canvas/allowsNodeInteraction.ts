import type { LGraphCanvas } from '@comfyorg/litegraph/LGraphCanvas'
import type { LGraphNode } from '@comfyorg/litegraph/LGraphNode'

/** Whether a press on `node` acts on the node rather than panning the canvas. */
export function allowsNodeInteraction(
  canvas: Pick<LGraphCanvas, 'allow_interaction'> | null | undefined,
  node: Pick<LGraphNode, 'flags'> | null | undefined,
): boolean {
  return !!(canvas?.allow_interaction || node?.flags.allow_interaction)
}
