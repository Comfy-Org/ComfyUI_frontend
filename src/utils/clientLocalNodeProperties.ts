/**
 * Node properties that stay on the client that wrote them. A subgraph input
 * Hide (`hiddenInputs`) is one person's view of their own node, so it is never
 * sent to the shared document and never applied from it.
 */
export const CLIENT_LOCAL_NODE_PROPERTIES: ReadonlySet<string> = new Set([
  'hiddenInputs'
])

export function omitClientLocalProperties<
  T extends { properties?: Record<string, unknown> }
>(node: T): T {
  const { properties } = node
  if (!properties) return node
  if (
    !Object.keys(properties).some((key) =>
      CLIENT_LOCAL_NODE_PROPERTIES.has(key)
    )
  )
    return node
  return {
    ...node,
    properties: Object.fromEntries(
      Object.entries(properties).filter(
        ([key]) => !CLIENT_LOCAL_NODE_PROPERTIES.has(key)
      )
    )
  }
}
