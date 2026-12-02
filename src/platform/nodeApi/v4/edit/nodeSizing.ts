import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'

/** Requests the height the node's slots and widgets need, keeping the width; the node's resize callbacks may set another size. */
export function fitHeight(node: LGraphNode): void {
  const [width, height] = node.size
  const needed = node.computeSize()[1]
  if (needed !== height) node.setSize([width, needed])
}

/** Sets whether the user may resize `node`. Pinning stops it, and unpinning makes the node resizable again. */
export function chooseResizable(
  node: LGraphNode,
  { resizable }: { resizable: boolean }
): void {
  node.resizable = resizable && !node.pinned
}
