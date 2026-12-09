const ownedNodePayloads = new WeakSet<object>()

/** Marks a node payload that `LGraphNode.configure` may adopt without cloning its fields. */
export function ownNodePayload<T extends object>(payload: T): T {
  ownedNodePayloads.add(payload)
  return payload
}

export function isOwnedNodePayload(payload: object): boolean {
  return ownedNodePayloads.has(payload)
}

/** Returns a shallow copy of `payload` with `overrides`, owned only when `payload` is. */
export function overrideNodePayload<T extends object>(
  payload: T,
  overrides: Partial<T>
): T {
  const next = { ...payload, ...overrides }
  return isOwnedNodePayload(payload) ? ownNodePayload(next) : next
}
