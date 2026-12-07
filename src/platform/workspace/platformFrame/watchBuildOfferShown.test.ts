import { createPinia, setActivePinia } from 'pinia'
import { effectScope, nextTick, shallowRef } from 'vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import { trackBuildOfferShown } from '@/platform/workspace/platformFrame/customDeploymentTelemetry'
import type { BuildOfferShown } from '@/platform/workspace/platformFrame/customDeploymentTelemetry'
import { watchBuildOfferShown } from '@/platform/workspace/platformFrame/watchBuildOfferShown'

vi.mock(import('@/platform/workspace/platformFrame/customDeploymentTelemetry'))

const TOAST: BuildOfferShown = {
  surface: 'issues_toast',
  offer: 'create',
  basis: 'check'
}

const DIALOG: BuildOfferShown = { ...TOAST, surface: 'dialog' }

function dropWorkflowMissing(nodeType: string) {
  useMissingNodesErrorStore().setMissingNodeTypes([nodeType])
}

function showOn(shown: () => BuildOfferShown | null) {
  const scope = effectScope()
  scope.run(() => watchBuildOfferShown(shown))
  return scope
}

beforeEach(() => {
  setActivePinia(createPinia())
  vi.mocked(trackBuildOfferShown).mockClear()
})

describe(watchBuildOfferShown, () => {
  it('counts one drop once when both the toast and the dialog show its offer', () => {
    dropWorkflowMissing('ImpactWildcard')

    const toast = showOn(() => TOAST)
    const dialog = showOn(() => DIALOG)
    toast.stop()
    dialog.stop()

    expect(vi.mocked(trackBuildOfferShown).mock.calls).toEqual([[TOAST]])
  })

  it('waits for an offer, skips a new basis for the same offer, and counts a change to Switch', async () => {
    dropWorkflowMissing('ImpactWildcard')
    const shown = shallowRef<BuildOfferShown | null>(null)
    const scope = showOn(() => shown.value)

    shown.value = { ...DIALOG, basis: 'editor_missing_list' }
    await nextTick()
    shown.value = DIALOG
    await nextTick()
    shown.value = { ...DIALOG, offer: 'switch' }
    await nextTick()
    const toast = showOn(() => ({ ...TOAST, offer: 'switch' }))
    toast.stop()
    scope.stop()

    expect(vi.mocked(trackBuildOfferShown).mock.calls).toEqual([
      [{ ...DIALOG, basis: 'editor_missing_list' }],
      [{ ...DIALOG, offer: 'switch' }]
    ])
  })

  it('counts the next drop again, even from a surface that stayed open', async () => {
    dropWorkflowMissing('ImpactWildcard')
    const shown = shallowRef<BuildOfferShown | null>(TOAST)
    const scope = showOn(() => shown.value)

    dropWorkflowMissing('ImpactWildcard')
    shown.value = { ...TOAST, offer: 'switch' }
    await nextTick()
    scope.stop()

    expect(vi.mocked(trackBuildOfferShown).mock.calls).toEqual([
      [TOAST],
      [{ ...TOAST, offer: 'switch' }]
    ])
  })
})
