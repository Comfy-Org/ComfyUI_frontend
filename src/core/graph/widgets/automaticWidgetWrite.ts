let depth = 0

/**
 * Runs `fn` as a widget write the app makes on its own, such as "control after
 * generate" picking the next seed after Queue, rather than one the person made.
 * Listeners that run synchronously inside `fn` (graph intents) can then skip
 * notices meant for a person's own edit. Nested calls stay marked.
 *
 * `fn` must be synchronous: the mark is dropped when it returns, so writes an
 * async `fn` makes later are not marked. Everything `fn` runs counts as
 * automatic, including a widget `callback` and any writes it makes.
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
