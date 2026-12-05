type NodeFrameCallback = () => void

const nodeFrames = new WeakMap<object, NodeFrameCallback>()

/** Runs `callback` whenever the canvas redraws its front pass with `node` visible; returns the unsubscribe. */
export function onNodeFrame(
  node: object,
  callback: NodeFrameCallback
): () => void {
  nodeFrames.set(node, callback)
  return () => {
    if (nodeFrames.get(node) === callback) nodeFrames.delete(node)
  }
}

export function runNodeFrame(node: object): void {
  nodeFrames.get(node)?.()
}
