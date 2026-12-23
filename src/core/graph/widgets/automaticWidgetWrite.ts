let depth = 0

export function asAutomaticWidgetWrite<T>(fn: () => T): T {
  depth++
  try {
    return fn()
  } finally {
    depth--
  }
}

export function isAutomaticWidgetWrite(): boolean {
  return depth > 0
}
