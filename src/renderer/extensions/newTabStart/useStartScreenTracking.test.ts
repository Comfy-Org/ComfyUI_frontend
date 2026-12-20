import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useTelemetry } from '@comfyorg/telemetry'
import type {
  NewTabAction,
  NewTabActionDetails,
} from '@comfyorg/telemetry/types'

import { useStartScreenTracking } from './useStartScreenTracking'

vi.mock(import('@comfyorg/telemetry'))

const telemetry = {
  trackNewTabScreenShown: vi.fn(),
  trackNewTabAction: vi.fn(),
}

beforeEach(() => {
  vi.mocked(useTelemetry).mockReturnValue(telemetry as never)
})

const tab = { path: 'workflows/Unsaved Workflow.json' }
const actions = () =>
  telemetry.trackNewTabAction.mock.calls.map(([meta]) => meta.action)

describe('useStartScreenTracking', () => {
  it('attaches live has_recents and tracks per-tab returns', () => {
    let hasRecents = false
    const tracking = useStartScreenTracking({ hasRecents: () => hasRecents })
    const otherTab = { path: 'workflows/Unsaved Workflow (2).json' }

    tracking.shown(tab)
    hasRecents = true
    tracking.shown(otherTab)
    tracking.shown(tab)
    tracking.action('templates')

    expect(telemetry.trackNewTabScreenShown.mock.calls).toEqual([
      [{ has_recents: false, is_return: false }],
      [{ has_recents: true, is_return: false }],
      [{ has_recents: true, is_return: true }],
    ])
    expect(telemetry.trackNewTabAction).toHaveBeenCalledWith({
      action: 'templates',
      has_recents: true,
    })
  })

  it.for<{ action: NewTabAction; details: NewTabActionDetails }>([
    { action: 'agent_sent', details: { already_consented: false } },
    { action: 'recent', details: { position: 2, is_open_tab: true } },
  ])('forwards action details for $action', ({ action, details }) => {
    useStartScreenTracking({ hasRecents: () => true }).action(action, details)

    expect(telemetry.trackNewTabAction).toHaveBeenCalledWith({
      action,
      ...details,
      has_recents: true,
    })
  })

  it('tracks search_opened once per session and abandons on clear or close, never when idle', () => {
    const tracking = useStartScreenTracking({ hasRecents: () => true })

    tracking.closed()
    expect(actions()).toEqual([])

    tracking.searchInput('f')
    tracking.searchInput('fl')
    tracking.searchInput('flux')
    tracking.searchInput('')
    expect(actions()).toEqual(['search_opened', 'search_abandoned'])

    tracking.searchInput('wan')
    tracking.closed()
    expect(actions()).toEqual([
      'search_opened',
      'search_abandoned',
      'search_opened',
      'search_abandoned',
    ])
  })

  it.for([
    'search_result',
    'search_ask_agent',
    'agent_sent',
    'recent',
    'popular_template',
  ] as const)('does not abandon a search that ended in %s', (picked) => {
    const tracking = useStartScreenTracking({ hasRecents: () => true })

    tracking.searchInput('flux')
    tracking.action(picked)
    tracking.closed()

    expect(actions()).toEqual(['search_opened', picked])
  })
})
