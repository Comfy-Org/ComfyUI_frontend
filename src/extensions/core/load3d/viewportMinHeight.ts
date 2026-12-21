import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'

const VIEWPORT_MIN_HEIGHT = 280
const ANIMATION_STRIP_HEIGHT = 40

const nodesShowingAnimationStrip = new WeakSet<LGraphNode>()

export function viewportMinHeight(node: LGraphNode): number {
  return nodesShowingAnimationStrip.has(node)
    ? VIEWPORT_MIN_HEIGHT + ANIMATION_STRIP_HEIGHT
    : VIEWPORT_MIN_HEIGHT
}

export function setAnimationStripShown(
  node: LGraphNode,
  { shown }: { shown: boolean },
): void {
  if (shown) nodesShowingAnimationStrip.add(node)
  else nodesShowingAnimationStrip.delete(node)
  node.graph?.setDirtyCanvas(true, true)
}
