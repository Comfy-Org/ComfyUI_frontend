const ownedPayloads = new WeakSet<object>()

/** Marks a graph or node payload that configure may adopt without copying. */
export function ownPayload<T extends object>(payload: T): T {
  ownedPayloads.add(payload)
  return payload
}

export function isOwnedPayload(payload: object): boolean {
  return ownedPayloads.has(payload)
}

/** Returns a shallow copy of `payload` with `overrides`, owned only when `payload` is. */
export function overridePayload<T extends object>(
  payload: T,
  overrides: Partial<T>,
): T {
  const next = { ...payload, ...overrides }
  return isOwnedPayload(payload) ? ownPayload(next) : next
}
