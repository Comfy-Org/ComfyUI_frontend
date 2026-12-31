import type { AutoReloadSettings } from '@comfyorg/billing-core'
import { reportError } from '@comfyorg/telemetry/reportError'
import { fromPartial } from '@total-typescript/shoehorn'
import type { User } from 'firebase/auth'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick } from 'vue'
import type { EffectScope } from 'vue'

import { stubFirebaseAuthHarness } from '@/platform/auth/__tests__/stubAccountIdentityPort'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { useWorkspaceAuthStore } from '@/platform/auth/workspace/workspaceAuthStore'
import { billingApi } from '@/platform/billing/api/billingApi'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

import { useBillingAutoTopUpCard } from './useBillingAutoTopUpCard'

vi.mock(import('firebase/auth'), { spy: true })
vi.mock(import('@/platform/billing/api/billingApi'))
vi.mock(import('@comfyorg/telemetry/reportError'))

async function switchBillingScope(actorId: string, workspaceId: string) {
  stubFirebaseAuthHarness()
  const auth = useAuthStore()
  auth.currentUser = fromPartial<User>({ uid: actorId })
  expect(auth.userId).toBe(actorId)

  const store = useTeamWorkspaceStore()
  if (store.activeWorkspaceId === workspaceId) return
  if (!store.workspaces.some((workspace) => workspace.id === workspaceId)) {
    store.workspaces = [
      ...store.workspaces,
      {
        id: workspaceId,
        name: workspaceId,
        type: 'personal',
        role: 'owner',
      } as (typeof store.workspaces)[number],
    ]
  }
  const generation = store.workspaceTransitionGeneration
  const workspaceAuth = useWorkspaceAuthStore()
  vi.spyOn(workspaceAuth, 'switchWorkspace').mockImplementation(async () => {
    workspaceAuth.currentWorkspace = {
      id: workspaceId,
      name: workspaceId,
      type: 'personal',
      role: 'owner',
    }
  })
  await store.switchWorkspace(workspaceId)
  expect(store.activeWorkspaceId).toBe(workspaceId)
  expect(store.workspaceTransitionGeneration).toBe(generation + 1)
}

function settingsWith(
  status: AutoReloadSettings['status'],
): AutoReloadSettings {
  return {
    auto_top_up_conflict: false,
    card_expiry: null,
    configured: status !== 'off',
    cycle_resets_at: '2026-11-28T00:00:00Z',
    declined_payment_method: null,
    disabled_reason: null,
    enabled: status === 'on' || status === 'failed',
    last_failure_at: null,
    last_failure_reason: null,
    max_monthly_budget_cents: 100000,
    max_reload_credits: 100000,
    min_reload_credits: 1000,
    monthly_budget_cents: 20000,
    monthly_budget_is_default: false,
    paused_by_budget: false,
    paused_by_budget_remainder: false,
    paused_by_decline: false,
    reload_amount_cents: 2500,
    reload_credits: 5275,
    spent_this_cycle_cents: 0,
    status,
    target_credits: 6275,
    threshold_credits: 1000,
  }
}

function heldReads() {
  const held: Array<(settings: AutoReloadSettings) => void> = []
  vi.mocked(billingApi.getBillingAutoReload).mockImplementation(
    () =>
      new Promise<AutoReloadSettings>((resolve) => {
        held.push(resolve)
      }),
  )
  return {
    async answer(index: number, status: AutoReloadSettings['status']) {
      held[index](settingsWith(status))
      await vi.waitFor(() => expect(held.length).toBeGreaterThan(index))
      await nextTick()
      await Promise.resolve()
    },
    count: () => held.length,
  }
}

describe('useBillingAutoTopUpCard across a workspace switch', () => {
  let scope: EffectScope

  afterEach(() => scope.stop())

  function mountRead() {
    scope = effectScope()
    return scope.run(() => useBillingAutoTopUpCard())!
  }

  it('does not show workspace A settings in workspace B while B is reading', async () => {
    const reads = heldReads()
    await switchBillingScope('actor-a', 'workspace-a')
    const card = mountRead()
    card.ensureRead()
    await reads.answer(0, 'failed')
    expect(card.state.value).toMatchObject({
      kind: 'loaded',
      settings: { status: 'failed' },
    })

    await switchBillingScope('actor-a', 'workspace-b')
    await nextTick()

    expect(reads.count()).toBe(2)
    expect(card.state.value.kind).not.toBe('loaded')
    expect(card.isReady.value).toBe(false)

    await reads.answer(1, 'on')
    expect(card.state.value).toMatchObject({
      kind: 'loaded',
      settings: { status: 'on' },
    })
  })

  it('ignores a late workspace A answer after switching to workspace B', async () => {
    const reads = heldReads()
    await switchBillingScope('actor-a', 'workspace-a')
    const card = mountRead()
    card.ensureRead()
    await switchBillingScope('actor-a', 'workspace-b')
    await nextTick()

    await reads.answer(0, 'failed')
    expect(card.state.value.kind).not.toBe('loaded')

    await reads.answer(1, 'on')
    expect(card.state.value).toMatchObject({
      kind: 'loaded',
      settings: { status: 'on' },
    })
  })

  it('does not show one actor settings to the next actor in the same workspace', async () => {
    const reads = heldReads()
    await switchBillingScope('actor-a', 'workspace-a')
    const card = mountRead()
    card.ensureRead()
    await reads.answer(0, 'failed')

    await switchBillingScope('actor-b', 'workspace-a')
    await nextTick()

    expect(card.state.value.kind).not.toBe('loaded')

    await reads.answer(1, 'on')
  })

  it('shows loading while a failed read is retried', async () => {
    await switchBillingScope('actor-a', 'workspace-a')
    vi.mocked(billingApi.getBillingAutoReload).mockRejectedValueOnce(
      new Error('auto reload down'),
    )
    const card = mountRead()
    card.ensureRead()
    await vi.waitFor(() => expect(card.state.value.kind).toBe('unavailable'))

    const retried = heldReads()
    const retry = card.retry()
    await vi.waitFor(() => expect(card.state.value.kind).toBe('loading'))

    await retried.answer(0, 'on')
    await retry
  })

  it('starts no second read for workspace B when workspace A finishes while B is reading', async () => {
    const reads = heldReads()
    await switchBillingScope('actor-a', 'workspace-a')
    const card = mountRead()
    card.ensureRead()
    await switchBillingScope('actor-a', 'workspace-b')
    await nextTick()
    expect(reads.count()).toBe(2)

    await reads.answer(0, 'failed')
    card.ensureRead()

    expect(reads.count()).toBe(2)

    await reads.answer(1, 'on')
  })

  it('keeps the last settings when a refresh of the same workspace fails', async () => {
    await switchBillingScope('actor-a', 'workspace-a')
    vi.mocked(billingApi.getBillingAutoReload).mockResolvedValueOnce(
      settingsWith('failed'),
    )
    const card = mountRead()
    card.ensureRead()
    await vi.waitFor(() => expect(card.state.value.kind).toBe('loaded'))

    vi.mocked(billingApi.getBillingAutoReload).mockRejectedValueOnce(
      new Error('auto reload down'),
    )
    await card.retry()

    expect(card.state.value).toMatchObject({
      kind: 'loaded',
      settings: { status: 'failed' },
    })
  })
})

describe('useBillingAutoTopUpCard on return to the tab', () => {
  let scope: EffectScope

  afterEach(() => scope.stop())

  it.for([
    { held: false, reads: 2 },
    { held: true, reads: 1 },
  ])(
    'has read $reads times after a return with the hold $held',
    async ({ held, reads }) => {
      await switchBillingScope('actor-a', 'workspace-a')
      vi.mocked(billingApi.getBillingAutoReload).mockResolvedValue(
        settingsWith('on'),
      )
      scope = effectScope()
      const card = scope.run(() => useBillingAutoTopUpCard())!
      card.ensureRead()
      await vi.waitFor(() => expect(card.isReady.value).toBe(true))

      card.holdReturnRefresh(held)
      const visibility = vi.spyOn(document, 'visibilityState', 'get')
      visibility.mockReturnValue('hidden')
      document.dispatchEvent(new Event('visibilitychange'))
      await nextTick()
      visibility.mockReturnValue('visible')
      document.dispatchEvent(new Event('visibilitychange'))
      await nextTick()

      expect(billingApi.getBillingAutoReload).toHaveBeenCalledTimes(reads)
    },
  )

  it('re-reads only settings something already asked for', async () => {
    await switchBillingScope('actor-a', 'workspace-a')
    vi.mocked(billingApi.getBillingAutoReload).mockResolvedValue(
      settingsWith('on'),
    )
    scope = effectScope()
    const card = scope.run(() => useBillingAutoTopUpCard())!

    await card.reread()
    expect(billingApi.getBillingAutoReload).not.toHaveBeenCalled()

    card.ensureRead()
    await card.reread()
    expect(billingApi.getBillingAutoReload).toHaveBeenCalledTimes(2)
  })
})

describe('useBillingAutoTopUpCard when access is revoked in the same workspace', () => {
  let scope: EffectScope

  afterEach(() => scope.stop())

  it.for([401, 403])(
    'drops the previous settings when a refresh answers %i',
    async (status) => {
      await switchBillingScope('actor-a', 'workspace-a')
      vi.mocked(billingApi.getBillingAutoReload).mockResolvedValueOnce(
        settingsWith('on'),
      )
      scope = effectScope()
      const card = scope.run(() => useBillingAutoTopUpCard())!
      card.ensureRead()
      await vi.waitFor(() => expect(card.state.value.kind).toBe('loaded'))

      vi.mocked(billingApi.getBillingAutoReload).mockRejectedValueOnce(
        new WorkspaceApiError('denied', status),
      )
      await card.retry()

      expect(card.state.value.kind).toBe('unavailable')
    },
  )
})

describe('useBillingAutoTopUpCard while a billing operation holds the workspace', () => {
  let scope: EffectScope

  afterEach(() => scope.stop())

  function mountRead() {
    scope = effectScope()
    return scope.run(() => useBillingAutoTopUpCard())!
  }

  const busy = () =>
    new WorkspaceApiError(
      'a subscription change is already in progress',
      409,
      'SUBSCRIPTION_CHANGE_IN_PROGRESS',
      undefined,
      'getBillingAutoReload',
    )

  it('does not report the busy answer, keeps the last settings and reads again', async () => {
    await switchBillingScope('actor-a', 'workspace-a')
    vi.mocked(billingApi.getBillingAutoReload).mockResolvedValueOnce(
      settingsWith('on'),
    )
    const card = mountRead()
    card.ensureRead()
    await vi.waitFor(() => expect(card.state.value.kind).toBe('loaded'))

    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    vi.mocked(billingApi.getBillingAutoReload).mockRejectedValueOnce(busy())
    await card.retry()

    expect(reportError).not.toHaveBeenCalled()
    expect(card.state.value).toMatchObject({
      kind: 'loaded',
      settings: { status: 'on' },
    })

    vi.mocked(billingApi.getBillingAutoReload).mockResolvedValueOnce(
      settingsWith('failed'),
    )
    await vi.advanceTimersByTimeAsync(5_000)
    await vi.waitFor(() =>
      expect(card.state.value).toMatchObject({
        kind: 'loaded',
        settings: { status: 'failed' },
      }),
    )
    expect(billingApi.getBillingAutoReload).toHaveBeenCalledTimes(3)
    expect(reportError).not.toHaveBeenCalled()
  })

  it('stops reading again after a few busy answers in a row', async () => {
    await switchBillingScope('actor-a', 'workspace-a')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    vi.mocked(billingApi.getBillingAutoReload).mockRejectedValue(busy())
    const card = mountRead()
    card.ensureRead()
    await vi.waitFor(() => expect(card.state.value.kind).toBe('unavailable'))

    for (let i = 0; i < 6; i++) await vi.advanceTimersByTimeAsync(5_000)

    expect(billingApi.getBillingAutoReload).toHaveBeenCalledTimes(4)
    expect(reportError).not.toHaveBeenCalled()
  })

  it('still reports any other failed read', async () => {
    await switchBillingScope('actor-a', 'workspace-a')
    vi.mocked(billingApi.getBillingAutoReload).mockRejectedValueOnce(
      new WorkspaceApiError(
        'boom',
        500,
        undefined,
        undefined,
        'getBillingAutoReload',
      ),
    )
    const card = mountRead()
    card.ensureRead()
    await vi.waitFor(() => expect(card.state.value.kind).toBe('unavailable'))

    expect(reportError).toHaveBeenCalledWith(expect.any(WorkspaceApiError), {
      errorType: 'auto_top_up_read_failed',
      surface: 'billing',
    })
  })
})

describe('useBillingAutoTopUpCard when a read gets no answer', () => {
  let scope: EffectScope

  afterEach(() => scope.stop())

  function mountRead() {
    scope = effectScope()
    return scope.run(() => useBillingAutoTopUpCard())!
  }

  const noAnswer: Array<[string, () => unknown]> = [
    ['timed out', () => new DOMException('signal timed out', 'TimeoutError')],
    ['was aborted', () => new DOMException('signal is aborted', 'AbortError')],
    [
      'failed to fetch',
      () =>
        new WorkspaceApiError(
          'Failed to fetch',
          undefined,
          undefined,
          undefined,
          'getBillingAutoReload',
        ),
    ],
  ]

  it.for(noAnswer)(
    'keeps the last settings out of Sentry when the read %s',
    async ([, error]) => {
      await switchBillingScope('actor-a', 'workspace-a')
      vi.mocked(billingApi.getBillingAutoReload).mockResolvedValueOnce(
        settingsWith('on'),
      )
      const card = mountRead()
      card.ensureRead()
      await vi.waitFor(() => expect(card.state.value.kind).toBe('loaded'))

      const failure = error()
      vi.mocked(billingApi.getBillingAutoReload).mockRejectedValueOnce(failure)
      await card.retry()

      expect(reportError).toHaveBeenCalledWith(failure, {
        errorType: 'auto_top_up_read_failed',
        surface: 'billing',
        sentryMode: 'never',
      })
      expect(card.state.value).toMatchObject({
        kind: 'loaded',
        settings: { status: 'on' },
      })
    },
  )

  it.for(noAnswer)(
    'shows the card as unavailable when the first read %s',
    async ([, error]) => {
      await switchBillingScope('actor-a', 'workspace-a')
      const failure = error()
      vi.mocked(billingApi.getBillingAutoReload).mockRejectedValueOnce(failure)
      const card = mountRead()
      card.ensureRead()
      await vi.waitFor(() => expect(card.state.value.kind).toBe('unavailable'))

      expect(reportError).toHaveBeenCalledWith(failure, {
        errorType: 'auto_top_up_read_failed',
        surface: 'billing',
        sentryMode: 'never',
      })
    },
  )
})
