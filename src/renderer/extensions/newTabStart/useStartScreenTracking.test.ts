import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useTelemetry } from '@comfyorg/telemetry'

import { useStartScreenTracking } from './useStartScreenTracking'

vi.mock(import('@comfyorg/telemetry'))

const telemetry = {
  trackNewTabScreenShown: vi.fn(),
  trackNewTabAction: vi.fn()
}

beforeEach(() => {
  vi.mocked(useTelemetry).mockReturnValue(telemetry as never)
})

const tab = { path: 'workflows/Unsaved Workflow.json' }

function actions(): string[] {
  return telemetry.trackNewTabAction.mock.calls.map(([meta]) => meta.action)
}

describe('useStartScreenTracking', () => {
  it('says on every event whether the Recent list had rows', () => {
    let hasRecents = false
    const tracking = useStartScreenTracking({ hasRecents: () => hasRecents })

    tracking.shown(tab)
    hasRecents = true
    tracking.action('templates')

    expect(telemetry.trackNewTabScreenShown).toHaveBeenCalledWith({
      has_recents: false,
      is_return: false
    })
    expect(telemetry.trackNewTabAction).toHaveBeenCalledWith({
      action: 'templates',
      has_recents: true
    })
  })

  it('says whether agent consent came before the Ask agent click', () => {
    const tracking = useStartScreenTracking({ hasRecents: () => true })

    tracking.action('agent_sent', { already_consented: false })

    expect(telemetry.trackNewTabAction).toHaveBeenCalledWith({
      action: 'agent_sent',
      already_consented: false,
      has_recents: true
    })
  })

  it('adds the details of a pick', () => {
    const tracking = useStartScreenTracking({ hasRecents: () => true })

    tracking.action('recent', { position: 2, is_open_tab: true })

    expect(telemetry.trackNewTabAction).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'recent',
        position: 2,
        is_open_tab: true
      })
    )
  })

  it('opens a search on the first keystroke only', () => {
    const tracking = useStartScreenTracking({ hasRecents: () => true })

    tracking.searchInput('f')
    tracking.searchInput('fl')
    tracking.searchInput('flux')

    expect(actions()).toEqual(['search_opened'])
  })

  it('abandons a search when the query is cleared', () => {
    const tracking = useStartScreenTracking({ hasRecents: () => true })

    tracking.searchInput('flux')
    tracking.searchInput('')

    expect(actions()).toEqual(['search_opened', 'search_abandoned'])
  })

  it('abandons a search when the screen closes with a query', () => {
    const tracking = useStartScreenTracking({ hasRecents: () => true })

    tracking.searchInput('flux')
    tracking.closed()

    expect(actions()).toEqual(['search_opened', 'search_abandoned'])
  })

  it.for([
    'search_result',
    'search_ask_agent',
    'agent_sent',
    'recent',
    'popular_template'
  ] as const)('does not abandon a search that ended in %s', (picked) => {
    const tracking = useStartScreenTracking({ hasRecents: () => true })

    tracking.searchInput('flux')
    tracking.action(picked)
    tracking.closed()

    expect(actions()).toEqual(['search_opened', picked])
  })

  it('does nothing on close when no search was open', () => {
    const tracking = useStartScreenTracking({ hasRecents: () => true })

    tracking.closed()

    expect(telemetry.trackNewTabAction).not.toHaveBeenCalled()
  })

  it('marks a later showing on the same tab as a return, and a new tab as new', () => {
    const tracking = useStartScreenTracking({ hasRecents: () => true })
    const otherTab = { path: 'workflows/Unsaved Workflow (2).json' }

    tracking.shown(tab)
    tracking.shown(otherTab)
    tracking.shown(tab)

    expect(
      telemetry.trackNewTabScreenShown.mock.calls.map(
        ([meta]) => meta.is_return
      )
    ).toEqual([false, false, true])
  })
})
