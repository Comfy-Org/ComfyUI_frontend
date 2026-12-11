import { describe, expect, it, vi } from 'vitest'

import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'
import { getPageVisibilityMetadata } from './getPageVisibilityMetadata'

vi.mock(import('@/platform/auth/composables/useCurrentUser'))

describe('getPageVisibilityMetadata', () => {
  it('reports the panel as closed when it is not visible', () => {
    expect(getPageVisibilityMetadata('visible')).toEqual({
      visibility_state: 'visible',
      agent_panel_open: false
    })
  })

  it('reports the panel as open when it is docked and visible', () => {
    const store = useAgentPanelStore()
    store.enabled = true
    store.consentAccepted = true
    store.open()

    expect(getPageVisibilityMetadata('hidden')).toEqual({
      visibility_state: 'hidden',
      agent_panel_open: true
    })
  })
})
