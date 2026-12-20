import { useTelemetry } from '@comfyorg/telemetry'
import type {
  NewTabAction,
  NewTabActionDetails,
  NewTabContext,
} from '@comfyorg/telemetry/types'

const ENDS_SEARCH = new Set<NewTabAction>([
  'search_result',
  'search_ask_agent',
  'agent_sent',
  'recent',
  'popular_template',
])

/** The start screen's PostHog events, and the search session between its first keystroke and a pick, a clear or the screen closing. */
export function useStartScreenTracking({
  hasRecents,
}: {
  hasRecents: () => boolean
}) {
  let searching = false
  const shownTabs = new WeakSet<object>()

  function context(): NewTabContext {
    return { has_recents: hasRecents() }
  }

  function shown(tab: object): void {
    const isReturn = shownTabs.has(tab)
    shownTabs.add(tab)
    useTelemetry()?.trackNewTabScreenShown({
      ...context(),
      is_return: isReturn,
    })
  }

  function action(name: NewTabAction, details: NewTabActionDetails = {}): void {
    if (ENDS_SEARCH.has(name)) searching = false
    useTelemetry()?.trackNewTabAction({
      action: name,
      ...details,
      ...context(),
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
