import { effectScope, nextTick, shallowRef } from 'vue'
import { describe, expect, it, vi } from 'vitest'

import { trackBuildOfferShown } from '@/platform/workspace/platformFrame/customDeploymentTelemetry'
import type { BuildOfferShown } from '@/platform/workspace/platformFrame/customDeploymentTelemetry'
import { watchBuildOfferShown } from '@/platform/workspace/platformFrame/watchBuildOfferShown'

vi.mock(import('@/platform/workspace/platformFrame/customDeploymentTelemetry'))

const CREATE_FROM_CHECK: BuildOfferShown = {
  surface: 'issues_toast',
  offer: 'create',
  basis: 'check'
}

describe(watchBuildOfferShown, () => {
  it('tracks the offer on setup, again when its basis changes, and not again when it comes back unchanged after a gap', async () => {
    const shown = shallowRef<BuildOfferShown | null>({
      ...CREATE_FROM_CHECK,
      basis: 'editor_missing_list'
    })
    const scope = effectScope()
    scope.run(() => watchBuildOfferShown(() => shown.value))

    shown.value = CREATE_FROM_CHECK
    await nextTick()
    shown.value = null
    await nextTick()
    shown.value = { ...CREATE_FROM_CHECK }
    await nextTick()
    scope.stop()

    expect(vi.mocked(trackBuildOfferShown).mock.calls).toEqual([
      [{ ...CREATE_FROM_CHECK, basis: 'editor_missing_list' }],
      [CREATE_FROM_CHECK]
    ])
  })
})
