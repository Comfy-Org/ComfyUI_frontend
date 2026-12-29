import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, ref } from 'vue'

import { useWorkflowNeedsDeployment } from '@/platform/workspace/composables/useCustomDeploymentOffered'
import type { DeploymentCompatibilityMark } from '@/platform/workspace/composables/useDeploymentCompatibility'
import { useDeploymentCompatibility } from '@/platform/workspace/composables/useDeploymentCompatibility'
import { useIssuesToastBuildOffer } from '@/platform/workspace/composables/useIssuesToastBuildOffer'
import {
  loadedEvent,
  reduceDeploymentPick,
} from '@/platform/workspace/deploymentPickState'
import { openWorkflowNeedsDeploymentDialog } from '@/platform/workspace/openCustomDeploymentDialog'
import { openWorkflowForCheck } from '@/platform/workspace/openWorkflowForCheck'
import { usePlatformFrameStore } from '@/platform/workspace/platformFrame/platformFrameStore'
import { NEW_DEPLOYMENT_FOR_WORKFLOW } from '@/platform/workspace/platformFrame/platformFrameWaysIn'
import { useCustomDeploymentOfferStore } from '@/platform/workspace/stores/customDeploymentOfferStore'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'

vi.mock(import('@/platform/workspace/composables/useCustomDeploymentOffered'))
vi.mock(import('@/platform/workspace/composables/useDeploymentCompatibility'))
vi.mock(import('@/platform/workspace/openCustomDeploymentDialog'))
vi.mock(import('@/platform/workspace/openWorkflowForCheck'))

const RUNS: DeploymentCompatibilityMark = { kind: 'runs' }
const MISSING: DeploymentCompatibilityMark = {
  kind: 'missing',
  nodeTypes: ['ApplyInstantID'],
}

const needsDeployment = ref(true)
const marks = ref<Record<string, DeploymentCompatibilityMark | null>>({})
const checking = ref(false)
const checkFailed = ref(false)

function loadDeployments(names: string[]) {
  useDeploymentPickStore().state = reduceDeploymentPick(
    { phase: 'idle' },
    loadedEvent({
      builds_visible: true,
      pick_required: false,
      items: names.map((name) => ({
        deployment_id: name,
        deployment_name: name,
        release_id: `rel-${name}`,
        status: 'ready',
        created_at: '2026-10-01T00:00:00Z',
        can_start: false,
      })),
    }),
  )
}

beforeEach(() => {
  needsDeployment.value = true
  marks.value = { cloud: MISSING }
  checking.value = false
  checkFailed.value = false
  vi.mocked(useWorkflowNeedsDeployment).mockReturnValue(
    computed(() => needsDeployment.value),
  )
  vi.mocked(useDeploymentCompatibility).mockReturnValue({
    compatibility: computed(() => null),
    markFor: (id: string | null) => marks.value[id ?? 'cloud'] ?? null,
    isChecking: computed(() => checking.value),
    failedCheckNodeTypes: computed(() =>
      checkFailed.value ? ['ApplyInstantID', 'SaveImage'] : null,
    ),
    retryPending: computed(() => checkFailed.value && checking.value),
    deploymentsThatRunIt: computed(() => null),
  })
  vi.mocked(openWorkflowForCheck).mockReturnValue({
    nodeTypes: ['ApplyInstantID', 'SaveImage'],
    missingNodeTypes: ['ApplyInstantID'],
  })
  vi.mocked(openWorkflowNeedsDeploymentDialog).mockResolvedValue(true)
})

describe('useIssuesToastBuildOffer', () => {
  it('offers to create a Custom Build when the workspace has none', () => {
    loadDeployments([])

    expect(useIssuesToastBuildOffer().offer.value).toEqual({
      kind: 'create',
      basis: 'no_builds',
    })
  })

  it('offers to switch to the first build that runs the workflow', () => {
    loadDeployments(['Sketch Lab', 'Portrait Studio'])
    marks.value = {
      ...marks.value,
      'Sketch Lab': MISSING,
      'Portrait Studio': RUNS,
    }

    expect(useIssuesToastBuildOffer().offer.value).toEqual({
      kind: 'switch',
      buildName: expect.stringContaining('Portrait Studio'),
    })
  })

  it('offers to create a Custom Build when no build runs the workflow', () => {
    loadDeployments(['Sketch Lab'])
    marks.value = { ...marks.value, 'Sketch Lab': MISSING }

    expect(useIssuesToastBuildOffer().offer.value).toEqual({
      kind: 'create',
      basis: 'check',
    })
  })

  it('offers to create a Custom Build when a build comes back unknown and none runs the workflow', () => {
    loadDeployments(['Sketch Lab', 'Portrait Studio'])
    marks.value = {
      ...marks.value,
      'Sketch Lab': MISSING,
      'Portrait Studio': { kind: 'unknown' },
    }

    expect(useIssuesToastBuildOffer().offer.value).toEqual({
      kind: 'create',
      basis: 'check',
    })
  })

  it('shows the offer checking while the check has not answered for every build', () => {
    loadDeployments(['Sketch Lab', 'Portrait Studio'])
    checking.value = true
    marks.value = {
      ...marks.value,
      'Sketch Lab': MISSING,
    }

    expect(useIssuesToastBuildOffer().offer.value).toEqual({
      kind: 'checking',
    })
  })

  it('shows the offer checking before the check first answers', () => {
    loadDeployments(['Sketch Lab'])
    checking.value = true
    marks.value = {}

    expect(useIssuesToastBuildOffer().offer.value).toEqual({
      kind: 'checking',
    })
  })

  it('shows no checking offer once the check finds Comfy Cloud runs the workflow', () => {
    loadDeployments(['Sketch Lab'])
    checking.value = true
    marks.value = { cloud: RUNS, 'Sketch Lab': { kind: 'unknown' } }

    expect(useIssuesToastBuildOffer().offer.value).toBeNull()
  })

  it.for([
    { while: 'a retry is still pending', checking: true },
    { while: 'every retry has failed', checking: false },
  ])(
    'offers to create a Custom Build from the editor’s missing list when the check fails and $while',
    ({ checking: stillChecking }) => {
      loadDeployments(['Sketch Lab'])
      checking.value = stillChecking
      checkFailed.value = true
      marks.value = {}

      expect(useIssuesToastBuildOffer().offer.value).toEqual({
        kind: 'create',
        basis: 'editor_missing_list',
      })
    },
  )

  it('offers nothing until the check answers for every build', () => {
    loadDeployments(['Sketch Lab'])

    expect(useIssuesToastBuildOffer().offer.value).toBeNull()
  })

  it('offers nothing when the workflow needs no build', () => {
    needsDeployment.value = false
    loadDeployments([])

    expect(useIssuesToastBuildOffer().offer.value).toBeNull()
  })

  it('opens the Custom Build frame from the issues toast when it offers Create', () => {
    loadDeployments([])
    const open = vi.spyOn(usePlatformFrameStore(), 'open').mockReturnValue(true)

    useIssuesToastBuildOffer().open()

    expect(open).toHaveBeenCalledExactlyOnceWith(
      NEW_DEPLOYMENT_FOR_WORKFLOW,
      'issues_toast',
    )
    expect(openWorkflowNeedsDeploymentDialog).not.toHaveBeenCalled()
  })

  it('uses up the page’s automatic offer when it opens the frame', () => {
    loadDeployments([])
    vi.spyOn(usePlatformFrameStore(), 'open').mockReturnValue(true)

    useIssuesToastBuildOffer().open()

    expect(useCustomDeploymentOfferStore().offerOnce()).toBe(false)
  })

  it('opens the workflow deployment dialog while a retry may still find a build that runs the workflow', () => {
    loadDeployments(['Sketch Lab'])
    checking.value = true
    checkFailed.value = true
    marks.value = {}
    const open = vi.spyOn(usePlatformFrameStore(), 'open').mockReturnValue(true)

    useIssuesToastBuildOffer().open()

    expect(open).not.toHaveBeenCalled()
    expect(openWorkflowNeedsDeploymentDialog).toHaveBeenCalledExactlyOnceWith(
      'issues_toast',
    )
  })

  it('opens the workflow deployment dialog when the frame is not available', () => {
    loadDeployments([])
    vi.spyOn(usePlatformFrameStore(), 'open').mockReturnValue(false)

    useIssuesToastBuildOffer().open()

    expect(openWorkflowNeedsDeploymentDialog).toHaveBeenCalledExactlyOnceWith(
      'issues_toast',
    )
  })

  it('opens the workflow deployment dialog when it offers to switch', () => {
    loadDeployments(['Portrait Studio'])
    marks.value = { ...marks.value, 'Portrait Studio': RUNS }
    const open = vi.spyOn(usePlatformFrameStore(), 'open').mockReturnValue(true)

    useIssuesToastBuildOffer().open()

    expect(open).not.toHaveBeenCalled()
    expect(openWorkflowNeedsDeploymentDialog).toHaveBeenCalledExactlyOnceWith(
      'issues_toast',
    )
  })
})
