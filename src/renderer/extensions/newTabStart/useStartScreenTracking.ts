import { useTelemetry } from '@comfyorg/telemetry'
import type {
  NewTabAction,
  NewTabActionDetails,
  NewTabContext
} from '@comfyorg/telemetry/types'
import { isCloud } from '@/platform/distribution/types'

const ENDS_SEARCH = new Set<NewTabAction>([
  'search_result',
  'search_ask_agent',
  'agent_sent'
])

/** The start screen's PostHog events, and the search session between its first keystroke and a pick, a clear or the screen closing. */
export function useStartScreenTracking({
  isFirstTime
}: {
  isFirstTime: () => boolean
}) {
  let searching = false

  function context(): NewTabContext {
    return {
      user_type: isFirstTime() ? 'first_time' : 'returning',
      platform: isCloud ? 'cloud' : 'local'
    }
  }

  function shown(): void {
    useTelemetry()?.trackNewTabScreenShown({ ...context() })
  }

  function action(name: NewTabAction, details: NewTabActionDetails = {}): void {
    if (ENDS_SEARCH.has(name)) searching = false
    useTelemetry()?.trackNewTabAction({
      action: name,
      ...details,
      ...context()
    })
  }

  function searchInput(text: string): void {
    const hasQuery = text.trim() !== ''
    if (hasQuery === searching) return
    searching = hasQuery
    action(hasQuery ? 'search_opened' : 'search_abandoned')
  }

  function closed(): void {
    if (!searching) return
    searching = false
    action('search_abandoned')
  }

  return { shown, action, searchInput, closed }
}
