let depth = 0

/**
 * Runs `fn` as a widget write the app makes on its own, such as "control after
 * generate" picking the next seed after Queue, rather than one the person made.
 * Listeners that run synchronously inside `fn` (graph intents) can then skip
 * notices meant for a person's own edit. Nested calls stay marked.
 */
export function asAutomaticWidgetWrite<T>(fn: () => T): T {
  depth++
  try {
    return fn()
  } finally {
    depth--
  }
}

/** Whether the current synchronous widget write is an automatic one. */
export function isAutomaticWidgetWrite(): boolean {
  return depth > 0
}
