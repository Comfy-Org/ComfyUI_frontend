import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useTelemetry } from '@comfyorg/telemetry'

import { useStartScreenTracking } from './useStartScreenTracking'

vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/platform/distribution/types'), () => ({ isCloud: false }))

const telemetry = {
  trackNewTabScreenShown: vi.fn(),
  trackNewTabAction: vi.fn()
}

beforeEach(() => {
  vi.mocked(useTelemetry).mockReturnValue(telemetry as never)
})

function actions(): string[] {
  return telemetry.trackNewTabAction.mock.calls.map(([meta]) => meta.action)
}

describe('useStartScreenTracking', () => {
  it('tells first-time from returning users and names the platform on every event', () => {
    let firstTime = true
    const tracking = useStartScreenTracking({ isFirstTime: () => firstTime })

    tracking.shown()
    firstTime = false
    tracking.action('templates')

    expect(telemetry.trackNewTabScreenShown).toHaveBeenCalledWith({
      user_type: 'first_time',
      platform: 'local'
    })
    expect(telemetry.trackNewTabAction).toHaveBeenCalledWith({
      action: 'templates',
      user_type: 'returning',
      platform: 'local'
    })
  })

  it('adds the details of a pick', () => {
    const tracking = useStartScreenTracking({ isFirstTime: () => false })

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
    const tracking = useStartScreenTracking({ isFirstTime: () => false })

    tracking.searchInput('f')
    tracking.searchInput('fl')
    tracking.searchInput('flux')

    expect(actions()).toEqual(['search_opened'])
  })

  it('abandons a search when the query is cleared', () => {
    const tracking = useStartScreenTracking({ isFirstTime: () => false })

    tracking.searchInput('flux')
    tracking.searchInput('')

    expect(actions()).toEqual(['search_opened', 'search_abandoned'])
  })

  it('abandons a search when the screen closes with a query', () => {
    const tracking = useStartScreenTracking({ isFirstTime: () => false })

    tracking.searchInput('flux')
    tracking.closed()

    expect(actions()).toEqual(['search_opened', 'search_abandoned'])
  })

  it.for(['search_result', 'search_ask_agent', 'agent_sent'] as const)(
    'does not abandon a search that ended in %s',
    (picked) => {
      const tracking = useStartScreenTracking({ isFirstTime: () => false })

      tracking.searchInput('flux')
      tracking.action(picked)
      tracking.closed()

      expect(actions()).toEqual(['search_opened', picked])
    }
  )

  it('does nothing on close when no search was open', () => {
    const tracking = useStartScreenTracking({ isFirstTime: () => false })

    tracking.closed()

    expect(telemetry.trackNewTabAction).not.toHaveBeenCalled()
  })
})
