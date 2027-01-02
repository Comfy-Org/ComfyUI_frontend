import { useTelemetry } from '@comfyorg/telemetry'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { computed, nextTick } from 'vue'

import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import {
  setStorageAccountSubject,
  StorageKeys,
} from '@/platform/workflow/persistence/base/storageKeys'
import { api } from '@/scripts/api'

vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/platform/auth/composables/useCurrentUser'))

import { getAgentPanelOpen } from '@/platform/telemetry/utils/getAgentPanelOpen'

import { useAgentPanelStore } from './agentPanelStore'

const OPEN_STORAGE_KEY = 'Comfy.AgentPanel.open'

function useConsentedAgentPanelStore() {
  const store = useAgentPanelStore()
  store.consentAccepted = true
  return store
}

describe('agentPanelStore funds rechecks', () => {
  it('releases pending recheck owners and timers when the store is disposed', () => {
    const store = useAgentPanelStore()
    const release = vi.fn()
    const initialTimers = vi.getTimerCount()
    store.beginFundsRecheck('account-a', release)
    expect(store.hasPendingFundsRecheck('account-a')).toBe(true)

    store.$dispose()

    expect(release).toHaveBeenCalledOnce()
    expect(store.hasPendingFundsRecheck('account-a')).toBe(false)
    expect(vi.getTimerCount()).toBe(initialTimers)
  })

  it('releases a stalled recheck after a bounded hold', () => {
    vi.useFakeTimers()
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const store = useAgentPanelStore()
    store.beginFundsRecheck('account-a')

    vi.advanceTimersByTime(9_999)
    expect(store.hasPendingFundsRecheck('account-a')).toBe(true)

    vi.advanceTimersByTime(1)
    expect(store.hasPendingFundsRecheck('account-a')).toBe(false)
  })

  it('supports a longer bound for a multi-read recheck', () => {
    vi.useFakeTimers()
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const store = useAgentPanelStore()
    store.beginFundsRecheck('account-a', undefined, 30_000)

    vi.advanceTimersByTime(29_999)
    expect(store.hasPendingFundsRecheck('account-a')).toBe(true)

    vi.advanceTimersByTime(1)
    expect(store.hasPendingFundsRecheck('account-a')).toBe(false)
  })

  it('stays pending until every admitted recheck for an identity settles', () => {
    const store = useAgentPanelStore()
    const first = store.beginFundsRecheck('account-a')
    const second = store.beginFundsRecheck('account-a')

    store.finishFundsRecheck(second)

    expect(store.hasPendingFundsRecheck('account-a')).toBe(true)
    store.finishFundsRecheck(first)
    expect(store.hasPendingFundsRecheck('account-a')).toBe(false)
  })
})

describe('agentPanelStore engagement telemetry', () => {
  beforeEach(() => {
    localStorage.clear()
    api.serverFeatureFlagsSettled.value = false
  })

  it('derives flag settlement directly from the API state', async () => {
    const store = useAgentPanelStore()

    expect(store.flagsSettled).toBe(false)
    api.serverFeatureFlagsSettled.value = true
    await nextTick()
    expect(store.flagsSettled).toBe(true)
  })

  it.for([null, false, '', {}, { state: 'unknown' }])(
    'ignores an agent feature without a known state: %j',
    (agent) => {
      onTestFinished(() => {
        api.serverFeatureFlags.value = {}
      })
      api.serverFeatureFlags.value = { agent }

      expect(useAgentPanelStore().comfyAgent).toBeUndefined()
    },
  )

  it("leaves the standalone harness on its own agent, not ComfyUI's", () => {
    onTestFinished(() => {
      api.serverFeatureFlags.value = {}
    })
    vi.stubEnv('VITE_AGENT_STANDALONE', 'true')
    api.serverFeatureFlags.value = {
      agent: { state: 'ready' },
    }
    const store = useAgentPanelStore()

    expect(store.comfyAgent).toBeUndefined()
  })

  it.for(['close_button', 'topbar_button'] as const)(
    'stops the panel opening by itself after the user closes it (%s)',
    (source) => {
      localStorage.setItem('Comfy.AgentPanel.activationVisits', '1')
      const store = useConsentedAgentPanelStore()
      store.open('activation')

      store.close(source)

      expect(
        localStorage.getItem('Comfy.AgentPanel.autoOpenEnded'),
      ).not.toBeNull()
    },
  )

  it('keeps the automatic opens when the page goes away without a close', () => {
    localStorage.setItem('Comfy.AgentPanel.activationVisits', '1')
    const store = useConsentedAgentPanelStore()
    store.open('activation')

    window.dispatchEvent(new PageTransitionEvent('pagehide'))

    expect(localStorage.getItem('Comfy.AgentPanel.autoOpenEnded')).toBeNull()
  })

  it('emits a restored open only once the rehydrated panel actually docks', async () => {
    localStorage.setItem(OPEN_STORAGE_KEY, 'true')
    const store = useConsentedAgentPanelStore()

    expect(store.isOpen).toBe(true)
    await nextTick()
    expect(useTelemetry()!.trackAgentPanelOpened).not.toHaveBeenCalled()

    store.enabled = true
    await nextTick()
    expect(useTelemetry()!.trackAgentPanelOpened).toHaveBeenCalledWith({
      source: 'restored',
      auth_state: 'signed_out',
    })

    vi.advanceTimersByTime(3000)
    store.close('close_button')
    expect(useTelemetry()!.trackAgentPanelClosed).toHaveBeenCalledWith({
      source: 'close_button',
      open_duration_ms: 3000,
    })
  })

  it('starts a fresh free-use epoch when the panel restores without open()', async () => {
    localStorage.setItem(OPEN_STORAGE_KEY, 'true')
    const store = useConsentedAgentPanelStore()
    store.enabled = true
    await nextTick()
    store.reportedFreeUseImpression = true

    store.enabled = false
    await nextTick()
    store.enabled = true
    await nextTick()

    expect(useTelemetry()!.trackAgentPanelOpened).toHaveBeenLastCalledWith({
      source: 'restored',
      auth_state: 'signed_out',
    })
    expect(store.isOpen).toBe(true)
    expect(store.reportedFreeUseImpression).toBe(false)
  })

  it('emits exactly one opened event for a user click while the panel is enabled', async () => {
    const store = useConsentedAgentPanelStore()
    store.enabled = true
    await nextTick()

    store.toggle()
    await nextTick()

    expect(useTelemetry()!.trackAgentPanelOpened).toHaveBeenCalledTimes(1)
    expect(useTelemetry()!.trackAgentPanelOpened).toHaveBeenCalledWith({
      source: 'topbar_button',
      auth_state: 'signed_out',
    })
  })

  it('keeps the panel visible while consent changes', async () => {
    const store = useConsentedAgentPanelStore()
    store.enabled = true
    store.open()
    await nextTick()
    vi.advanceTimersByTime(2000)

    store.consentAccepted = false
    await nextTick()
    expect(store.isOpen).toBe(true)
    expect(store.isVisible).toBe(true)
    vi.advanceTimersByTime(10000)
    store.consentAccepted = true
    await nextTick()
    vi.advanceTimersByTime(3000)
    store.close('close_button')

    expect(useTelemetry()!.trackAgentPanelClosed).toHaveBeenCalledWith({
      source: 'close_button',
      open_duration_ms: 15000,
    })
    expect(useTelemetry()!.trackAgentPanelOpened).toHaveBeenCalledOnce()
  })

  it('attributes automatic consent to its own source without duplicate opens', async () => {
    const store = useConsentedAgentPanelStore()
    store.enabled = true

    store.open('automatic_consent')
    await nextTick()
    store.open('automatic_consent')

    expect(store.isVisible).toBe(true)
    expect(
      useTelemetry()!.trackAgentPanelOpened,
    ).toHaveBeenCalledExactlyOnceWith({
      source: 'automatic_consent',
      auth_state: 'signed_out',
    })
  })

  it('never emits for a rehydrated-open panel while the feature stays disabled', async () => {
    localStorage.setItem(OPEN_STORAGE_KEY, 'true')
    useAgentPanelStore()

    await nextTick()
    expect(useTelemetry()!.trackAgentPanelOpened).not.toHaveBeenCalled()
  })

  it('shows a restored open intent before consent', async () => {
    localStorage.setItem(OPEN_STORAGE_KEY, 'true')
    const store = useAgentPanelStore()
    store.enabled = true
    await nextTick()

    expect(store.isOpen).toBe(true)
    expect(store.isVisible).toBe(true)
    expect(useTelemetry()!.trackAgentPanelOpened).toHaveBeenCalledWith({
      source: 'restored',
      auth_state: 'signed_out',
    })

    store.suppressRestoredOpen()
    expect(store.isOpen).toBe(true)
  })

  it('holds a restored open intent hidden for the page without forgetting it', async () => {
    localStorage.setItem(OPEN_STORAGE_KEY, 'true')
    const store = useAgentPanelStore()
    store.holdRestoredOpen()
    store.enabled = true
    await nextTick()

    expect(store.isVisible).toBe(false)
    expect(store.isOpen).toBe(true)
    expect(localStorage.getItem(OPEN_STORAGE_KEY)).toBe('true')
    expect(useTelemetry()!.trackAgentPanelOpened).not.toHaveBeenCalled()

    store.releaseRestoredOpen()
    await nextTick()
    expect(store.isVisible).toBe(true)
    expect(useTelemetry()!.trackAgentPanelOpened).toHaveBeenCalledWith({
      source: 'restored',
      auth_state: 'signed_out',
    })
  })

  it('shows a held panel when the user opens it', async () => {
    localStorage.setItem(OPEN_STORAGE_KEY, 'true')
    const store = useAgentPanelStore()
    store.holdRestoredOpen()
    store.enabled = true
    await nextTick()

    store.suppressRestoredOpen()
    store.open()
    await nextTick()

    expect(store.isVisible).toBe(true)
    expect(
      useTelemetry()!.trackAgentPanelOpened,
    ).toHaveBeenCalledExactlyOnceWith({
      source: 'topbar_button',
      auth_state: 'signed_out',
    })
  })

  it('shows a held panel when the user toggles it', async () => {
    localStorage.setItem(OPEN_STORAGE_KEY, 'true')
    const store = useAgentPanelStore()
    store.holdRestoredOpen()
    store.enabled = true
    await nextTick()

    store.toggle()
    await nextTick()

    expect(store.isVisible).toBe(true)
    expect(localStorage.getItem(OPEN_STORAGE_KEY)).toBe('true')
  })

  it('emits opened on toggle-open and closed with the open duration', () => {
    const store = useAgentPanelStore()

    store.toggle()
    expect(store.isOpen).toBe(true)
    expect(useTelemetry()!.trackAgentPanelOpened).toHaveBeenCalledWith({
      source: 'topbar_button',
      auth_state: 'signed_out',
    })

    vi.advanceTimersByTime(5000)
    store.close('close_button')
    expect(store.isOpen).toBe(false)
    expect(useTelemetry()!.trackAgentPanelClosed).toHaveBeenCalledWith({
      source: 'close_button',
      open_duration_ms: 5000,
    })
  })

  it('toggling an open panel closes it attributed to the topbar button', () => {
    const store = useAgentPanelStore()

    store.toggle()
    vi.advanceTimersByTime(250)
    store.toggle()
    expect(useTelemetry()!.trackAgentPanelClosed).toHaveBeenCalledWith({
      source: 'topbar_button',
      open_duration_ms: 250,
    })
  })

  it('reports a null duration when the panel was opened by a direct state write', () => {
    const store = useAgentPanelStore()

    store.isOpen = true
    store.close('close_button')
    expect(useTelemetry()!.trackAgentPanelClosed).toHaveBeenCalledWith({
      source: 'close_button',
      open_duration_ms: null,
    })
  })

  it('ignores a redundant close so no duplicate telemetry fires', () => {
    const store = useAgentPanelStore()

    store.close('close_button')
    store.close('close_button')
    expect(useTelemetry()!.trackAgentPanelClosed).not.toHaveBeenCalled()
  })
})

describe('agentPanelStore opened telemetry auth state', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it.for([
    { initialized: false, signedIn: false, expected: 'unknown' },
    { initialized: true, signedIn: false, expected: 'signed_out' },
    { initialized: true, signedIn: true, expected: 'signed_in' },
  ] as const)(
    'reports $expected when the panel opens',
    async ({ initialized, signedIn, expected }) => {
      Object.assign(useCurrentUser(), {
        isAuthInitialized: computed(() => initialized),
        isLoggedIn: computed(() => signedIn),
      })
      const store = useConsentedAgentPanelStore()
      store.enabled = true
      await nextTick()

      store.open('topbar_button')

      expect(useTelemetry()!.trackAgentPanelOpened).toHaveBeenCalledWith({
        source: 'topbar_button',
        auth_state: expected,
      })
    },
  )

  it('reports the auth state on a restored open', async () => {
    localStorage.setItem(OPEN_STORAGE_KEY, 'true')
    const store = useConsentedAgentPanelStore()

    store.enabled = true
    await nextTick()

    expect(useTelemetry()!.trackAgentPanelOpened).toHaveBeenCalledWith({
      source: 'restored',
      auth_state: 'signed_out',
    })
  })
})

describe('agentPanelStore pagehide teardown', () => {
  beforeEach(() => {
    localStorage.clear()
    vi.useFakeTimers()
  })

  it('reports a pagehide close once while the panel is open, without touching persisted state', async () => {
    const store = useConsentedAgentPanelStore()
    store.enabled = true
    store.open()
    await nextTick()
    vi.advanceTimersByTime(4000)

    window.dispatchEvent(new Event('pagehide'))

    expect(
      useTelemetry()!.trackAgentPanelClosed,
    ).toHaveBeenCalledExactlyOnceWith({
      source: 'pagehide',
      open_duration_ms: 4000,
    })
    expect(store.isOpen).toBe(true)
    expect(localStorage.getItem(OPEN_STORAGE_KEY)).toBe('true')
  })

  it('does not double-report across a bfcache pagehide/resume/pagehide cycle', () => {
    const store = useConsentedAgentPanelStore()
    store.enabled = true
    store.open()

    window.dispatchEvent(new Event('pagehide'))
    // A bfcache restore resumes the same frozen JS heap: nothing in the store
    // changes, so the next pagehide (background again, or the real close)
    // must not re-report the same open interval.
    window.dispatchEvent(new Event('pagehide'))

    expect(useTelemetry()!.trackAgentPanelClosed).toHaveBeenCalledTimes(1)
  })

  function persistedPageshow(): Event {
    const event = new Event('pageshow')
    Object.defineProperty(event, 'persisted', { value: true })
    return event
  }

  it('starts a fresh interval on a persisted pageshow restore, so a later close only measures time since resume', () => {
    const store = useConsentedAgentPanelStore()
    store.enabled = true
    store.open()
    vi.advanceTimersByTime(4000)
    window.dispatchEvent(new Event('pagehide'))

    vi.advanceTimersByTime(10000)
    window.dispatchEvent(persistedPageshow())
    vi.advanceTimersByTime(2000)
    store.close('close_button')

    expect(useTelemetry()!.trackAgentPanelClosed).toHaveBeenCalledTimes(2)
    expect(useTelemetry()!.trackAgentPanelClosed).toHaveBeenNthCalledWith(1, {
      source: 'pagehide',
      open_duration_ms: 4000,
    })
    expect(useTelemetry()!.trackAgentPanelClosed).toHaveBeenNthCalledWith(2, {
      source: 'close_button',
      open_duration_ms: 2000,
    })
  })

  it('can report pagehide again after a persisted pageshow resume', () => {
    const store = useConsentedAgentPanelStore()
    store.enabled = true
    store.open()
    window.dispatchEvent(new Event('pagehide'))

    window.dispatchEvent(persistedPageshow())
    vi.advanceTimersByTime(1500)
    window.dispatchEvent(new Event('pagehide'))

    expect(useTelemetry()!.trackAgentPanelClosed).toHaveBeenCalledTimes(2)
    expect(useTelemetry()!.trackAgentPanelClosed).toHaveBeenNthCalledWith(2, {
      source: 'pagehide',
      open_duration_ms: 1500,
    })
  })

  it('ignores a non-persisted pageshow (a normal load, not a bfcache restore)', () => {
    const store = useConsentedAgentPanelStore()
    store.enabled = true
    store.open()
    vi.advanceTimersByTime(4000)
    window.dispatchEvent(new Event('pagehide'))

    vi.advanceTimersByTime(10000)
    window.dispatchEvent(new Event('pageshow'))
    vi.advanceTimersByTime(2000)
    store.close('close_button')

    expect(useTelemetry()!.trackAgentPanelClosed).toHaveBeenNthCalledWith(2, {
      source: 'close_button',
      open_duration_ms: 16000,
    })
  })

  it('does not report a pagehide close while the panel is not open', () => {
    const store = useConsentedAgentPanelStore()
    store.enabled = true

    window.dispatchEvent(new Event('pagehide'))

    expect(useTelemetry()!.trackAgentPanelClosed).not.toHaveBeenCalled()
  })

  it('reports a pagehide close for an open pre-consent panel', () => {
    const store = useAgentPanelStore()
    store.enabled = true
    store.open()

    window.dispatchEvent(new Event('pagehide'))

    expect(useTelemetry()!.trackAgentPanelClosed).toHaveBeenCalledWith({
      source: 'pagehide',
      open_duration_ms: 0,
    })
  })

  it('can report again for a fresh open session after a prior pagehide report', () => {
    const store = useConsentedAgentPanelStore()
    store.enabled = true
    store.open()
    window.dispatchEvent(new Event('pagehide'))
    store.close('close_button')

    store.open()
    vi.advanceTimersByTime(1000)
    window.dispatchEvent(new Event('pagehide'))

    const pagehideCalls = vi
      .mocked(useTelemetry())!
      .trackAgentPanelClosed.mock.calls.filter(
        ([metadata]) => metadata.source === 'pagehide',
      )
    expect(pagehideCalls).toHaveLength(2)
    expect(pagehideCalls[1][0]).toEqual({
      source: 'pagehide',
      open_duration_ms: 1000,
    })
  })
})

describe('agentPanelStore discovery', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('stays undiscovered while the panel has never docked', async () => {
    const store = useConsentedAgentPanelStore()
    store.enabled = true
    await nextTick()

    expect(store.hasEverOpened).toBe(false)
  })

  it('records discovery once the panel docks, and keeps it after a close', async () => {
    const store = useConsentedAgentPanelStore()
    store.enabled = true
    store.open()
    await nextTick()

    expect(store.hasEverOpened).toBe(true)

    store.close('topbar_button')
    await nextTick()

    expect(store.hasEverOpened).toBe(true)
  })

  it('records discovery for an account that signs in while the panel is docked', async () => {
    onTestFinished(() => setStorageAccountSubject(undefined))
    setStorageAccountSubject('user-1')
    const store = useConsentedAgentPanelStore()
    store.enabled = true
    store.open()
    await nextTick()

    setStorageAccountSubject('user-2')
    await nextTick()

    expect(store.hasEverOpened).toBe(true)
    expect(
      localStorage.getItem(StorageKeys.agentPanelDiscovered('user-2:personal')),
    ).toBe('true')
  })

  it('records discovery for a panel restored from a previous visit', async () => {
    localStorage.setItem(OPEN_STORAGE_KEY, 'true')
    const store = useConsentedAgentPanelStore()
    store.enabled = true
    await nextTick()

    expect(store.hasEverOpened).toBe(true)
  })
})

describe('agentPanelStore open-state persistence', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('persists the open state when the panel is toggled open', async () => {
    const store = useAgentPanelStore()

    store.toggle()
    await nextTick()

    expect(store.isOpen).toBe(true)
    expect(localStorage.getItem(OPEN_STORAGE_KEY)).toBe('true')
  })

  it('T-15 / PM-648 / FE-1284 restores the open panel state after refresh', () => {
    localStorage.setItem(OPEN_STORAGE_KEY, 'true')

    const store = useAgentPanelStore()

    expect(store.isOpen).toBe(true)
  })

  it('T-15 / PM-648 / FE-1284 preserves the closed panel state for refresh', async () => {
    localStorage.setItem(OPEN_STORAGE_KEY, 'true')
    const store = useAgentPanelStore()

    store.close('close_button')
    await nextTick()

    expect(store.isOpen).toBe(false)
    expect(localStorage.getItem(OPEN_STORAGE_KEY)).toBe('false')
  })

  it('leaves the stored open state untouched when the panel is disabled', async () => {
    localStorage.setItem(OPEN_STORAGE_KEY, 'true')
    const store = useAgentPanelStore()

    store.enabled = false
    await nextTick()

    expect(store.isOpen).toBe(true)
    expect(localStorage.getItem(OPEN_STORAGE_KEY)).toBe('true')
  })

  it('starts unsettled and does not plant a storage key for flag-off users', () => {
    const store = useAgentPanelStore()

    expect(store.gateSettled).toBe(false)
    expect(localStorage.getItem(OPEN_STORAGE_KEY)).toBeNull()
  })

  it.for([{ screen: 'chat' }, { screen: 'skills' }] as const)(
    'reopens on the $screen screen after the panel is closed',
    async (view) => {
      const store = useAgentPanelStore()
      store.open('topbar_button')
      store.view = view

      store.close('close_button')
      await nextTick()
      expect(store.isOpen).toBe(false)
      store.open('topbar_button')
      await nextTick()

      expect(store.view).toEqual(view)
    },
  )
})

describe('agentPanelStore width', () => {
  /** Side toolbar rail + sidebar minimum. */
  const SIDEBAR_OPEN = 368
  /** Side toolbar rail alone, with no sidebar tab showing. */
  const SIDEBAR_CLOSED = 56

  function resizeWindowTo(px: number): void {
    window.innerWidth = px
    window.dispatchEvent(new Event('resize'))
  }

  beforeEach(() => {
    resizeWindowTo(1920)
  })

  it.for([
    {
      requested: 100,
      windowWidth: 1920,
      reserved: SIDEBAR_OPEN,
      expected: 420,
    },
    {
      requested: 2000,
      windowWidth: 1920,
      reserved: SIDEBAR_OPEN,
      expected: 960,
    },
    {
      requested: 700,
      windowWidth: 1920,
      reserved: SIDEBAR_OPEN,
      expected: 700,
    },
    {
      requested: 2000,
      windowWidth: 1200,
      reserved: SIDEBAR_OPEN,
      expected: 672,
    },
    {
      requested: 2000,
      windowWidth: 1200,
      reserved: SIDEBAR_CLOSED,
      expected: 960,
    },
    {
      requested: 2000,
      windowWidth: 900,
      reserved: SIDEBAR_CLOSED,
      expected: 684,
    },
    {
      requested: 2000,
      windowWidth: 700,
      reserved: SIDEBAR_OPEN,
      expected: 332,
    },
  ] as const)(
    'clamps a requested $requested to $expected in a $windowWidth window reserving $reserved',
    ({ requested, windowWidth, reserved, expected }) => {
      resizeWindowTo(windowWidth)
      const store = useAgentPanelStore()
      store.setReservedWorkspaceWidth(reserved)

      store.setWidth(requested)

      expect(store.width).toBe(expected)
    },
  )

  it('toggleMaximize flips width between the min and max bounds', () => {
    const store = useAgentPanelStore()
    expect(store.isMaximized).toBe(false)

    store.toggleMaximize()
    expect(store.width).toBe(960)
    expect(store.isMaximized).toBe(true)

    store.toggleMaximize()
    expect(store.width).toBe(420)
    expect(store.isMaximized).toBe(false)
  })

  it('shrinks a maximized panel to fit a narrowed window and restores it', () => {
    const store = useAgentPanelStore()
    store.toggleMaximize()

    resizeWindowTo(1200)
    expect(store.width).toBe(672)
    expect(store.isOverlay).toBe(false)
    expect(store.isMaximized).toBe(true)

    resizeWindowTo(1920)
    expect(store.width).toBe(960)
  })

  it('gives a maximized panel the room back when the sidebar closes', () => {
    const store = useAgentPanelStore()
    store.toggleMaximize()
    resizeWindowTo(1200)
    expect(store.width).toBe(672)
    expect(store.isOverlay).toBe(false)

    store.setReservedWorkspaceWidth(SIDEBAR_CLOSED)

    expect(store.width).toBe(960)
  })

  it('keeps a maximized panel docked in the remaining space when both side panels are open and floats only when 420px cannot fit', () => {
    resizeWindowTo(1440)
    const store = useAgentPanelStore()
    store.setReservedWorkspaceWidth(610)
    store.toggleMaximize()

    expect(store.width).toBe(670)
    expect(store.isOverlay).toBe(false)

    store.setReservedWorkspaceWidth(297)
    expect(store.width).toBe(960)
    expect(store.isOverlay).toBe(false)

    store.setReservedWorkspaceWidth(610)
    resizeWindowTo(1024)
    expect(store.isOverlay).toBe(true)
  })

  it('shrinks a panel that the opening sidebar would otherwise meet', () => {
    const store = useAgentPanelStore()
    store.setReservedWorkspaceWidth(SIDEBAR_CLOSED)
    resizeWindowTo(1200)
    store.setWidth(900)
    expect(store.width).toBe(900)

    store.setReservedWorkspaceWidth(SIDEBAR_OPEN)

    expect(store.width).toBe(672)
    expect(store.isOverlay).toBe(false)
  })

  it('clamps a wide dragged panel to maxDockedWidth when properties opens and restores it when closed', () => {
    resizeWindowTo(1440)
    const store = useAgentPanelStore()
    store.setReservedWorkspaceWidth(369)
    store.setWidth(800)
    expect(store.width).toBe(800)
    expect(store.isOverlay).toBe(false)

    store.setReservedWorkspaceWidth(610)
    expect(store.width).toBe(670)
    expect(store.isOverlay).toBe(false)

    store.setReservedWorkspaceWidth(369)
    expect(store.width).toBe(800)
    expect(store.isOverlay).toBe(false)
  })

  it('follows a window too narrow for the panel minimum instead of leaving it', () => {
    const store = useAgentPanelStore()
    store.toggleMaximize()

    resizeWindowTo(600)

    expect(store.width).toBe(232)
  })

  it('restores the dragged width once the window has room for it again', () => {
    const store = useAgentPanelStore()
    resizeWindowTo(1000)

    store.setWidth(900)
    expect(store.width).toBe(472)

    resizeWindowTo(1500)
    expect(store.width).toBe(900)
  })

  it('keeps the canvas floor when only the rail is visible and restores the dragged width', () => {
    resizeWindowTo(1440)
    const store = useAgentPanelStore()
    store.setReservedWorkspaceWidth(SIDEBAR_CLOSED)
    store.setWidth(900)
    expect(store.width).toBe(900)

    resizeWindowTo(1000)
    expect(store.width).toBe(1000 - SIDEBAR_CLOSED - 160)
    expect(store.isOverlay).toBe(false)

    resizeWindowTo(1440)
    expect(store.width).toBe(900)
  })

  it('floats a rail-only panel once 420px and the canvas floor cannot both fit', () => {
    const store = useAgentPanelStore()
    store.setReservedWorkspaceWidth(SIDEBAR_CLOSED)

    resizeWindowTo(SIDEBAR_CLOSED + 420 + 160)
    expect(store.isOverlay).toBe(false)

    resizeWindowTo(SIDEBAR_CLOSED + 420 + 159)
    expect(store.isOverlay).toBe(true)
  })

  it.for([
    { windowWidth: 600, reserved: SIDEBAR_CLOSED },
    { windowWidth: 1024, reserved: 610 },
  ] as const)(
    'expands a floating maximized panel in a $windowWidth window reserving $reserved',
    ({ windowWidth, reserved }) => {
      resizeWindowTo(windowWidth)
      const store = useAgentPanelStore()
      store.setReservedWorkspaceWidth(reserved)
      expect(store.isOverlay).toBe(true)

      store.toggleMaximize()

      expect(store.isOverlay).toBe(true)
      expect(store.requestedWidth).toBe(960)
    },
  )

  it('floats a maximized fixed-workspace panel at full size once the floor cannot fit', () => {
    resizeWindowTo(1200)
    const store = useAgentPanelStore()
    store.setMinimumWorkspaceWidth(938, 842)
    store.toggleMaximize()

    expect(store.isOverlay).toBe(true)
    expect(store.requestedWidth).toBe(960)
  })

  it('drops the maximized state when the user drags the panel', () => {
    const store = useAgentPanelStore()
    store.toggleMaximize()

    store.setWidth(600)

    expect(store.isMaximized).toBe(false)
    expect(store.width).toBe(600)
  })

  it.for([
    { windowWidth: 1440, reserved: 610, expected: 670 },
    { windowWidth: 1440, reserved: 297, expected: 960 },
    { windowWidth: 1200, reserved: 297, expected: 743 },
    { windowWidth: 1100, reserved: 610, expected: 420 },
    { windowWidth: 700, reserved: SIDEBAR_CLOSED, expected: 484 },
  ] as const)(
    'caps maxDockedWidth to $expected in a $windowWidth window reserving $reserved',
    ({ windowWidth, reserved, expected }) => {
      resizeWindowTo(windowWidth)
      const store = useAgentPanelStore()
      store.setReservedWorkspaceWidth(reserved)

      expect(store.maxDockedWidth).toBe(expected)
    },
  )

  it('sizes a maximized panel from a fixed app-mode workspace minimum and floats when 420px cannot fit', () => {
    resizeWindowTo(1440)
    const store = useAgentPanelStore()
    store.setMinimumWorkspaceWidth(970)
    store.toggleMaximize()

    expect(store.maxDockedWidth).toBe(470)
    expect(store.width).toBe(470)
    expect(store.isOverlay).toBe(false)

    resizeWindowTo(1280)
    store.setMinimumWorkspaceWidth(938)
    expect(store.maxDockedWidth).toBe(420)
    expect(store.isOverlay).toBe(true)

    store.setMinimumWorkspaceWidth(625)
    expect(store.maxDockedWidth).toBe(655)
    expect(store.width).toBe(655)
    expect(store.isOverlay).toBe(false)

    store.setMinimumWorkspaceWidth(312)
    expect(store.maxDockedWidth).toBe(960)
    expect(store.width).toBe(960)
    expect(store.isOverlay).toBe(false)

    resizeWindowTo(1000)
    store.setMinimumWorkspaceWidth(256)
    expect(store.maxDockedWidth).toBe(744)
    expect(store.width).toBe(744)
    expect(store.isOverlay).toBe(false)

    resizeWindowTo(1440)
    store.setReservedWorkspaceWidth(610)
    expect(store.maxDockedWidth).toBe(670)
    expect(store.width).toBe(670)
    expect(store.isOverlay).toBe(false)
  })

  it('docks an unmaximized panel down to the app-mode floor while sizing a maximized one from the preferred minimum', () => {
    resizeWindowTo(1280)
    const store = useAgentPanelStore()
    store.setMinimumWorkspaceWidth(938, 842)

    expect(store.width).toBe(420)
    expect(store.isOverlay).toBe(false)

    store.toggleMaximize()
    expect(store.maxDockedWidth).toBe(420)
    expect(store.isOverlay).toBe(false)

    resizeWindowTo(1440)
    expect(store.width).toBe(1440 - 938)

    resizeWindowTo(1261)
    expect(store.isOverlay).toBe(true)
  })

  // `getAgentPanelOpen` powers the agent_panel_open run-attribution flag. It
  // cannot import this store (platform/ may not import workbench/), so it reads
  // OPEN_STORAGE_KEY directly. Renaming the key here without updating that util
  // would silently pin the flag to false, so pin the pairing from this side.
  it('persists isOpen where the run-attribution flag reads it', async () => {
    const store = useAgentPanelStore()

    store.open()
    await nextTick()
    expect(getAgentPanelOpen()).toBe(true)

    store.close('topbar_button')
    await nextTick()
    expect(getAgentPanelOpen()).toBe(false)
  })

  it('reports a refresh rejection that arrives after the timeout', async () => {
    vi.useFakeTimers()
    try {
      const store = useAgentPanelStore()
      const onLateError = vi.fn()
      let rejectRefresh: ((error: Error) => void) | undefined
      const refresh = store.refreshBillingStatus(
        'late-rejection',
        () =>
          new Promise<boolean>((_, reject) => {
            rejectRefresh = reject
          }),
        false,
        onLateError,
      )
      await vi.advanceTimersByTimeAsync(15_000)
      await expect(refresh).resolves.toBe(false)

      const error = new Error('late rejection')
      rejectRefresh?.(error)
      await Promise.resolve()
      await Promise.resolve()
      expect(onLateError).toHaveBeenCalledWith(error)
    } finally {
      vi.useRealTimers()
    }
  })

  it('reports an adopted refresh that arrives after the timeout', async () => {
    vi.useFakeTimers()
    try {
      const store = useAgentPanelStore()
      const onLateSuccess = vi.fn()
      let finishRefresh: ((adopted: boolean) => void) | undefined
      const refresh = store.refreshBillingStatus(
        'late-success',
        () =>
          new Promise<boolean>((resolve) => {
            finishRefresh = resolve
          }),
        false,
        undefined,
        onLateSuccess,
      )
      await vi.advanceTimersByTimeAsync(15_000)
      await expect(refresh).resolves.toBe(false)

      finishRefresh?.(true)
      await Promise.resolve()
      await Promise.resolve()
      expect(onLateSuccess).toHaveBeenCalledOnce()
    } finally {
      vi.useRealTimers()
    }
  })
})
