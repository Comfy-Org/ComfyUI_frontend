import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick } from 'vue'
import type { EffectScope } from 'vue'

import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

import { useFreeTierQuota } from './useFreeTierQuota'

const mockIsCloud = vi.hoisted(() => ({ value: true }))
vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return mockIsCloud.value
  },
}))

const mockCreditBadges = vi.hoisted<{ value: object[] }>(() => ({ value: [] }))
vi.mock(import('@/scripts/app'))
vi.mock<unknown>(import('@/systems/badgeSystem'), () => ({
  graphCreditsBadges: () => mockCreditBadges.value,
}))

describe('useFreeTierQuota', () => {
  let scope: EffectScope

  function createQuota() {
    const quota = scope.run(() => useFreeTierQuota())
    if (!quota) throw new Error('Failed to create free tier quota')
    return quota
  }

  beforeEach(() => {
    scope = effectScope()
    mockIsCloud.value = true
    mockCreditBadges.value = []
    useRemoteConfigStore().acceptConfig(
      { free_tier_balance: { allowance: 5, used: 0, remaining: 5 } },
      false,
    )
  })

  afterEach(() => {
    scope.stop()
  })

  it('enables the quota on Cloud when an allowance is present', () => {
    const quota = createQuota()

    expect(quota.quotaEnabled.value).toBe(true)
    expect(quota.freeTierExecutionPermitted.value).toBe(true)
  })

  it('keeps the quota disabled off Cloud even when an allowance is present', () => {
    mockIsCloud.value = false

    const quota = createQuota()

    expect(quota.quotaEnabled.value).toBe(false)
    expect(quota.freeTierExecutionPermitted.value).toBe(false)
  })

  it('blocks free-tier execution when the graph has credit badges', () => {
    mockCreditBadges.value = [{}]

    const quota = createQuota()

    expect(quota.quotaEnabled.value).toBe(true)
    expect(quota.freeTierExecutionPermitted.value).toBe(false)
  })

  it('keeps the quota disabled when the backend sends no free-tier balance', () => {
    useRemoteConfigStore().acceptConfig({}, false)

    const quota = createQuota()

    expect(quota.quotaEnabled.value).toBe(false)
    expect(quota.freeTierExecutionPermitted.value).toBe(false)
  })

  it('clears the previous workspace balance even when an older config arrives later', () => {
    const workspace = useTeamWorkspaceStore()
    Object.assign(workspace, { activeWorkspaceId: 'personal' })
    const quota = createQuota()
    const config = useRemoteConfigStore()
    const old = config.beginBalanceRead()
    Object.assign(workspace, { activeWorkspaceId: 'team' })
    config.acceptConfig(
      { free_tier_balance: { allowance: 5, used: 4, remaining: 1 } },
      true,
      old,
    )
    expect(quota.available.value).toBe(0)
    expect(quota.quotaEnabled.value).toBe(false)
  })

  it('updates the quota when remote config changes', async () => {
    const quota = createQuota()

    useRemoteConfigStore().acceptConfig(
      { free_tier_balance: { allowance: 10, used: 7, remaining: 3 } },
      false,
    )
    await nextTick()

    expect(quota.available.value).toBe(3)
    expect(quota.maxAvailable.value).toBe(10)
  })
})
