import { getDatadogRum } from '@comfyorg/telemetry/rumContext'
import type { ErrorEvent } from '@sentry/vue'

/**
 * The RUM session a Sentry event belongs to, so a Sentry-only error shows
 * whether RUM was running: `uninitialized` (RUM never started) or
 * `no_session` (started but not tracking) instead of an id.
 */
function rumSessionId(): string {
  try {
    const rum = getDatadogRum()
    if (!rum?.getInitConfiguration()) return 'uninitialized'
    return rum.getInternalContext()?.session_id ?? 'no_session'
  } catch {
    return 'uninitialized'
  }
}

export function tagRumSession(event: ErrorEvent): ErrorEvent {
  event.tags = { ...event.tags, rum_session_id: rumSessionId() }
  return event
}
