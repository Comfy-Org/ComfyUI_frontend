import { reportError } from '@comfyorg/telemetry/reportError'

const reportedSites = new Set<string>()

/**
 * JSON-encodes workflow state captured from the live graph.
 *
 * Returns `undefined` instead of throwing when the state cannot be encoded
 * (for example a cyclic value an extension wrote into a node field). The
 * first failure per call site is reported as a handled error; later ones are
 * skipped silently so a debounced caller does not flood telemetry.
 */
export function stringifyWorkflowState(
  state: unknown,
  site: string
): string | undefined {
  try {
    return JSON.stringify(state)
  } catch (error) {
    if (!reportedSites.has(site)) {
      reportedSites.add(site)
      reportError(error, {
        surface: 'graph',
        errorType: 'workflow_state_serialization_failed',
        sentryMode: 'once_per_page',
        tags: { site, outcome: 'skipped' },
        context: {
          site,
          message: error instanceof Error ? error.message : String(error)
        }
      })
    }
    return undefined
  }
}

/** Deep-copies workflow state through JSON; `undefined` when it cannot. */
export function cloneWorkflowState<T>(state: T, site: string): T | undefined {
  const json = stringifyWorkflowState(state, site)
  return json === undefined ? undefined : (JSON.parse(json) as T)
}

/** Test hook: forget which sites already reported. */
export function resetWorkflowStateSerializationReports(): void {
  reportedSites.clear()
}
