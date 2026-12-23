import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useAgentDockMount } from '@/workbench/extensions/agent/composables/useAgentDockMount'

import { useAgentPanelStore } from './agentPanelStore'

vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/platform/billing/composables/useBillingContext'))
vi.mock(import('@/platform/auth/composables/useCurrentUser'))

describe('the agentPanel store id is registered once, even when the dock mount instantiates first', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.stubGlobal('__DISTRIBUTION__', 'cloud')
    vi.stubGlobal('devicePixelRatio', 1)
  })

  it('maximizes the panel through the store the dock mount already registered', () => {
    useAgentDockMount()
    const store = useAgentPanelStore()
    const widthBefore = store.width

    store.toggleMaximize()

    expect(
      store.width,
      'a gate-only store under the same Pinia id had no width, so Fit View computed NaN',
    ).toBeGreaterThan(widthBefore)
    expect(store.isMaximized).toBe(true)
  })

  it('keeps the panel docked when the full store is active', () => {
    const { docked } = useAgentDockMount()
    const store = useAgentPanelStore()
    store.enabled = true
    store.consentAccepted = true
    store.isOpen = true

    expect(docked.value).toBe(true)
  })
})
