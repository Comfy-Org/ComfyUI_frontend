import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, markRaw, shallowRef } from 'vue'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { LGraph } from '@/lib/litegraph/src/litegraph'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import type { MissingNodeType } from '@/platform/workflowErrors/nodeReplacement/types'
import { useErrorOverlayStore } from '@/platform/workflowErrors/overlay/errorOverlayStore'
import { DEPLOYMENT_LISTING_MISSING_NODES_WAIT_MS } from '@/platform/workspace/api/deploymentListingTimeouts'
import type { WorkspaceDeployment } from '@/platform/workspace/api/workspaceApi'
import type { DeploymentCompatibilityMark } from '@/platform/workspace/composables/useDeploymentCompatibility'
import {
  loadedEvent,
  reduceDeploymentPick,
} from '@/platform/workspace/deploymentPickState'
import {
  COMPATIBILITY_WAIT_MS,
  noticeMissingNodes,
} from '@/platform/workspace/noticeMissingNodes'
import {
  openWorkflowNeedsDeploymentDialog,
  preloadWorkflowNeedsDeploymentDialog,
} from '@/platform/workspace/openCustomDeploymentDialog'
import { usePlatformFrameStore } from '@/platform/workspace/platformFrame/platformFrameStore'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import type {
  CompatibilityCheck,
  MarkFor,
} from '@/platform/workspace/workflowDeploymentOffer'
import { showGraphOnCanvas } from '@/utils/__tests__/viewedRootGraphTestUtils'

vi.mock(import('@/composables/useFeatureFlags'))

const offered = vi.hoisted(() => ({ value: true }))
vi.mock(
  import('@/platform/workspace/composables/useDeploymentSwitcherOffered'),
  () => ({ useDeploymentSwitcherOffered: () => computed(() => offered.value) }),
)

vi.mock(import('@/platform/workspace/openCustomDeploymentDialog'), () => ({
  openCreateCustomDeploymentDialog: vi.fn(),
  openDeployCustomNodesDialog: vi.fn(),
  openWorkflowNeedsDeploymentDialog: vi.fn(),
  preloadWorkflowNeedsDeploymentDialog: vi.fn(async () => true),
}))

vi.mock(import('@/platform/workspace/openWorkflowForCheck'), () => ({
  openWorkflowForCheck: () => ({
    nodeTypes: ['BiRefNet', 'EmptyImage', 'SaveImage'],
    missingNodeTypes: ['BiRefNet'],
  }),
}))

type ActiveWorkflow = NonNullable<
  ReturnType<typeof useWorkflowStore>['activeWorkflow']
>

const ROOT = toRootGraphId('8e1f6a52-3c4d-4b7a-9f10-2a6b5c7d8e90')

const deployment: WorkspaceDeployment = {
  deployment_id: 'dep-1',
  deployment_name: 'production',
  release_id: 'rel-3',
  status: 'ready',
  created_at: '2026-10-01T00:00:00Z',
  can_start: false,
}

const stopped: WorkspaceDeployment = {
  ...deployment,
  deployment_id: 'dep-stopped',
  status: 'stopped',
}

const UNSUPPORTED: MissingNodeType[] = [
  { type: 'BiRefNet', cnrId: 'comfyui-birefnet', isReplaceable: false },
]

const RUNS: DeploymentCompatibilityMark = { kind: 'runs' }
const LACKS_BIREFNET: DeploymentCompatibilityMark = {
  kind: 'missing',
  nodeTypes: ['BiRefNet'],
}

const cloudMark = shallowRef<DeploymentCompatibilityMark | null>(null)
const deploymentMarks = shallowRef<Record<string, DeploymentCompatibilityMark>>(
  {},
)
const markFor: MarkFor = (id) =>
  id === null ? cloudMark.value : (deploymentMarks.value[id] ?? null)
const checkFailed = shallowRef(false)
const retryPending = shallowRef(false)
const check: CompatibilityCheck = {
  markFor,
  failedCheckNodeTypes: () =>
    checkFailed.value ? ['BiRefNet', 'EmptyImage', 'SaveImage'] : null,
  retryPending: () => retryPending.value,
}

function checkAnswers(marks: Record<string, DeploymentCompatibilityMark>) {
  deploymentMarks.value = marks
  cloudMark.value = LACKS_BIREFNET
}

function listing(
  served: boolean,
  bootDeployment: WorkspaceDeployment | null,
  items: WorkspaceDeployment[] = [],
) {
  const store = useDeploymentPickStore()
  store.state = served
    ? reduceDeploymentPick(
        { phase: 'idle' },
        loadedEvent({ builds_visible: true, items, pick_required: false }),
      )
    : { phase: 'hidden' }
  store.bootDeployment = bootDeployment
}

function workflowMissing(nodeTypes: MissingNodeType[]) {
  useMissingNodesErrorStore().setMissingNodeTypes(ROOT, nodeTypes)
}

function listingAnswersLater(): () => void {
  let answer = () => {}
  vi.spyOn(useDeploymentPickStore(), 'loadOnce').mockReturnValue(
    new Promise<void>((resolve) => {
      answer = resolve
    }),
  )
  return answer
}

function anotherWorkflowOpens() {
  useWorkflowStore().activeWorkflow = fromPartial<ActiveWorkflow>({
    path: 'workflows/other.json',
  })
}

function workflowOnScreen(workflow: Partial<ActiveWorkflow> = {}) {
  const graph = markRaw(new LGraph())
  graph.id = ROOT
  showGraphOnCanvas(graph)
  useWorkflowStore().activeWorkflow = fromPartial<ActiveWorkflow>({
    path: 'workflows/missing.json',
    graph,
    ...workflow,
  })
}

describe(noticeMissingNodes, () => {
  beforeEach(() => {
    workflowOnScreen()
    offered.value = true
    cloudMark.value = null
    deploymentMarks.value = {}
    checkFailed.value = false
    retryPending.value = false
    vi.mocked(openWorkflowNeedsDeploymentDialog).mockReset()
    vi.mocked(openWorkflowNeedsDeploymentDialog).mockResolvedValue(true)
  })

  describe('with the compatibility check on and deployments to check', () => {
    beforeEach(() => {
      vi.useFakeTimers({ shouldAdvanceTime: false })
      vi.mocked(useFeatureFlags().flags).deploymentCompatibilityMarksEnabled =
        true
      listing(true, null, [deployment, stopped])
      workflowMissing(UNSUPPORTED)
    })

    it.for([
      {
        finds: 'a ready deployment that runs this workflow',
        marks: { 'dep-1': RUNS, 'dep-stopped': LACKS_BIREFNET },
      },
      {
        finds: 'that only a stopped deployment runs this workflow',
        marks: { 'dep-1': LACKS_BIREFNET, 'dep-stopped': RUNS },
      },
      {
        finds: 'that every deployment lacks its nodes',
        marks: { 'dep-1': LACKS_BIREFNET, 'dep-stopped': LACKS_BIREFNET },
      },
      {
        finds: 'a deployment it could not check and none that runs it',
        marks: {
          'dep-1': LACKS_BIREFNET,
          'dep-stopped': { kind: 'unknown' },
        },
      },
    ] satisfies {
      finds: string
      marks: Record<string, DeploymentCompatibilityMark>
    }[])('opens the dialog once the check finds $finds', async ({ marks }) => {
      void noticeMissingNodes(ROOT, UNSUPPORTED, check)
      await vi.advanceTimersByTimeAsync(COMPATIBILITY_WAIT_MS - 1)
      expect(openWorkflowNeedsDeploymentDialog).not.toHaveBeenCalled()

      checkAnswers(marks)
      await vi.advanceTimersByTimeAsync(0)

      expect(openWorkflowNeedsDeploymentDialog).toHaveBeenCalledOnce()
    })

    it('waits out the wait for a retry of a failed check before it opens the Create dialog from the editor’s own missing list', async () => {
      checkFailed.value = true
      retryPending.value = true

      void noticeMissingNodes(ROOT, UNSUPPORTED, check)
      await vi.advanceTimersByTimeAsync(COMPATIBILITY_WAIT_MS - 1)
      expect(openWorkflowNeedsDeploymentDialog).not.toHaveBeenCalled()

      await vi.advanceTimersByTimeAsync(1)
      expect(openWorkflowNeedsDeploymentDialog).toHaveBeenCalledOnce()
    })

    it('opens the switch dialog when a retry of a failed check answers within the wait', async () => {
      checkFailed.value = true
      retryPending.value = true

      void noticeMissingNodes(ROOT, UNSUPPORTED, check, 'reopened')
      await vi.advanceTimersByTimeAsync(5_000)
      checkFailed.value = false
      retryPending.value = false
      checkAnswers({ 'dep-1': RUNS, 'dep-stopped': LACKS_BIREFNET })
      await vi.advanceTimersByTimeAsync(0)

      expect(openWorkflowNeedsDeploymentDialog).toHaveBeenCalledOnce()
    })

    it('opens the Create dialog from the editor’s own missing list as soon as every retry has failed', async () => {
      void noticeMissingNodes(ROOT, UNSUPPORTED, check)
      await vi.advanceTimersByTimeAsync(1_000)
      expect(openWorkflowNeedsDeploymentDialog).not.toHaveBeenCalled()

      checkFailed.value = true
      await vi.advanceTimersByTimeAsync(0)

      expect(openWorkflowNeedsDeploymentDialog).toHaveBeenCalledOnce()
    })

    it('leaves a reopened workflow to the error overlay when the check fails', async () => {
      checkFailed.value = true

      void noticeMissingNodes(ROOT, UNSUPPORTED, check, 'reopened')
      await vi.advanceTimersByTimeAsync(COMPATIBILITY_WAIT_MS)

      expect(openWorkflowNeedsDeploymentDialog).not.toHaveBeenCalled()
      expect(useErrorOverlayStore().isErrorOverlayOpenFor(ROOT)).toBe(true)
    })

    it('opens no dialog when the check answers only after the wait', async () => {
      void noticeMissingNodes(ROOT, UNSUPPORTED, check)
      await vi.advanceTimersByTimeAsync(COMPATIBILITY_WAIT_MS)
      checkAnswers({ 'dep-1': RUNS, 'dep-stopped': LACKS_BIREFNET })
      await vi.advanceTimersByTimeAsync(0)

      expect(openWorkflowNeedsDeploymentDialog).not.toHaveBeenCalled()
    })

    it('opens the dialog at once for an empty listing, without waiting for the check', async () => {
      listing(true, null)

      void noticeMissingNodes(ROOT, UNSUPPORTED, check)
      await vi.advanceTimersByTimeAsync(0)

      expect(openWorkflowNeedsDeploymentDialog).toHaveBeenCalledOnce()
    })

    it('opens no dialog when the check has not answered for this workflow within the wait', async () => {
      cloudMark.value = { kind: 'missing', nodeTypes: ['RMBG'] }

      void noticeMissingNodes(ROOT, UNSUPPORTED, check)
      await vi.advanceTimersByTimeAsync(COMPATIBILITY_WAIT_MS)

      expect(openWorkflowNeedsDeploymentDialog).not.toHaveBeenCalled()
    })

    it('opens the dialog for a reopened workflow once the check finds a ready deployment that runs it', async () => {
      void noticeMissingNodes(ROOT, UNSUPPORTED, check, 'reopened')
      checkAnswers({ 'dep-1': RUNS, 'dep-stopped': LACKS_BIREFNET })
      await vi.advanceTimersByTimeAsync(0)

      expect(openWorkflowNeedsDeploymentDialog).toHaveBeenCalledOnce()
    })

    it('leaves the offer to the error overlay for a reopened workflow no deployment runs', async () => {
      void noticeMissingNodes(ROOT, UNSUPPORTED, check, 'reopened')
      checkAnswers({ 'dep-1': LACKS_BIREFNET, 'dep-stopped': LACKS_BIREFNET })
      await vi.advanceTimersByTimeAsync(COMPATIBILITY_WAIT_MS)

      expect(openWorkflowNeedsDeploymentDialog).not.toHaveBeenCalled()
      expect(useErrorOverlayStore().isErrorOverlayOpenFor(ROOT)).toBe(true)
    })

    it('opens no switch dialog for a reopened workflow once this page already showed the dialog', async () => {
      void noticeMissingNodes(ROOT, UNSUPPORTED, check)
      checkAnswers({ 'dep-1': LACKS_BIREFNET, 'dep-stopped': LACKS_BIREFNET })
      await vi.advanceTimersByTimeAsync(0)
      expect(openWorkflowNeedsDeploymentDialog).toHaveBeenCalledOnce()

      checkAnswers({ 'dep-1': RUNS, 'dep-stopped': LACKS_BIREFNET })
      void noticeMissingNodes(ROOT, UNSUPPORTED, check, 'reopened')
      await vi.advanceTimersByTimeAsync(COMPATIBILITY_WAIT_MS)

      expect(openWorkflowNeedsDeploymentDialog).toHaveBeenCalledOnce()
      expect(useErrorOverlayStore().isErrorOverlayOpenFor(ROOT)).toBe(true)
    })

    it('opens no dialog once another workflow is active', async () => {
      void noticeMissingNodes(ROOT, UNSUPPORTED, check)
      anotherWorkflowOpens()
      checkAnswers({ 'dep-1': RUNS, 'dep-stopped': LACKS_BIREFNET })
      await vi.advanceTimersByTimeAsync(COMPATIBILITY_WAIT_MS)

      expect(openWorkflowNeedsDeploymentDialog).not.toHaveBeenCalled()
    })
  })

  it('opens the custom deployment dialog over the error overlay on Comfy Cloud, to a workspace served an empty deployments listing', async () => {
    listing(true, null)
    workflowMissing(UNSUPPORTED)

    await noticeMissingNodes(ROOT, UNSUPPORTED, check)

    expect(openWorkflowNeedsDeploymentDialog).toHaveBeenCalledOnce()
    expect(useErrorOverlayStore().isErrorOverlayOpenFor(ROOT)).toBe(true)
  })

  it.for([
    {
      when: 'the editor is not on Comfy Cloud',
      offer: false,
      boot: null,
      nodes: UNSUPPORTED,
    },
    {
      when: 'it runs on a deployment',
      offer: true,
      boot: deployment,
      nodes: UNSUPPORTED,
    },
    {
      when: 'every missing node has a replacement',
      offer: true,
      boot: null,
      nodes: [{ type: 'OldSampler', isReplaceable: true }],
    },
    {
      when: 'the workspace has a deployment the compatibility check is off for',
      offer: true,
      boot: null,
      nodes: UNSUPPORTED,
      deployments: [deployment],
    },
  ] satisfies {
    when: string
    offer: boolean
    boot: WorkspaceDeployment | null
    nodes: MissingNodeType[]
    deployments?: WorkspaceDeployment[]
  }[])(
    'shows only the error overlay when $when',
    async ({ offer, boot, nodes, deployments }) => {
      offered.value = offer
      listing(true, boot, deployments)
      workflowMissing(nodes)

      await noticeMissingNodes(ROOT, nodes, check)

      expect(useErrorOverlayStore().isErrorOverlayOpenFor(ROOT)).toBe(true)
      expect(openWorkflowNeedsDeploymentDialog).not.toHaveBeenCalled()
    },
  )

  it('shows the error overlay before the deployments listing answers', () => {
    listingAnswersLater()
    listing(true, null)
    workflowMissing(UNSUPPORTED)

    void noticeMissingNodes(ROOT, UNSUPPORTED, check)

    expect(useErrorOverlayStore().isErrorOverlayOpenFor(ROOT)).toBe(true)
  })

  it.for([
    {
      answers: 'within the wait',
      after: DEPLOYMENT_LISTING_MISSING_NODES_WAIT_MS - 1,
      calls: 1,
    },
    {
      answers: 'after the wait',
      after: DEPLOYMENT_LISTING_MISSING_NODES_WAIT_MS,
      calls: 0,
    },
  ])(
    'opens the dialog only when the deployments listing answers $answers',
    async ({ after, calls }) => {
      vi.useFakeTimers({ shouldAdvanceTime: false })
      listing(false, null)
      const answer = listingAnswersLater()
      workflowMissing(UNSUPPORTED)

      const noticed = noticeMissingNodes(ROOT, UNSUPPORTED, check)
      await vi.advanceTimersByTimeAsync(after)
      listing(true, null)
      answer()
      await noticed

      expect(openWorkflowNeedsDeploymentDialog).toHaveBeenCalledTimes(calls)
    },
  )

  it('opens no dialog for a workflow no longer active when the deployments listing never answers', async () => {
    vi.useFakeTimers()
    listing(true, null)
    listingAnswersLater()
    workflowMissing(UNSUPPORTED)

    const noticed = noticeMissingNodes(ROOT, UNSUPPORTED, check)
    anotherWorkflowOpens()
    await vi.advanceTimersByTimeAsync(DEPLOYMENT_LISTING_MISSING_NODES_WAIT_MS)
    await noticed

    expect(openWorkflowNeedsDeploymentDialog).not.toHaveBeenCalled()
  })

  it('does not open the dialog for a workflow that no longer needs one when the listing answers', async () => {
    listing(true, null)
    const answer = listingAnswersLater()
    workflowMissing(UNSUPPORTED)

    const noticed = noticeMissingNodes(ROOT, UNSUPPORTED, check)
    workflowMissing([])
    answer()
    await noticed

    expect(openWorkflowNeedsDeploymentDialog).not.toHaveBeenCalled()
  })
  it.for([
    {
      when: 'the user closed the error overlay',
      meanwhile: () => useErrorOverlayStore().dismissErrorOverlay(ROOT),
    },
    {
      when: 'another workflow is in front',
      meanwhile: anotherWorkflowOpens,
    },
  ])(
    'does not open the dialog when, by the time the listing answers, $when',
    async ({ meanwhile }) => {
      listing(true, null)
      const answer = listingAnswersLater()
      workflowMissing(UNSUPPORTED)

      const noticed = noticeMissingNodes(ROOT, UNSUPPORTED, check)
      meanwhile()
      answer()
      await noticed

      expect(openWorkflowNeedsDeploymentDialog).not.toHaveBeenCalled()
    },
  )

  it('opens no dialog, so shows no load error, when the dialog cannot load', async () => {
    vi.mocked(preloadWorkflowNeedsDeploymentDialog).mockResolvedValueOnce(false)
    listing(true, null)
    workflowMissing(UNSUPPORTED)

    await noticeMissingNodes(ROOT, UNSUPPORTED, check)

    expect(useErrorOverlayStore().isErrorOverlayOpenFor(ROOT)).toBe(true)
    expect(openWorkflowNeedsDeploymentDialog).not.toHaveBeenCalled()
  })

  it('does not open the dialog over App mode', async () => {
    workflowOnScreen({ activeMode: 'app' })
    listing(true, null)
    workflowMissing(UNSUPPORTED)

    await noticeMissingNodes(ROOT, UNSUPPORTED, check)

    expect(useErrorOverlayStore().isErrorOverlayOpenFor(ROOT)).toBe(true)
    expect(openWorkflowNeedsDeploymentDialog).not.toHaveBeenCalled()
  })

  it('does not open the dialog over the Custom Build frame opened while it waited', async () => {
    listing(true, null)
    const answer = listingAnswersLater()
    workflowMissing(UNSUPPORTED)

    const noticed = noticeMissingNodes(ROOT, UNSUPPORTED, check)
    usePlatformFrameStore().session = fromPartial({ id: 1 })
    answer()
    await noticed

    expect(useErrorOverlayStore().isErrorOverlayOpenFor(ROOT)).toBe(true)
    expect(openWorkflowNeedsDeploymentDialog).not.toHaveBeenCalled()
  })

  it('leaves the offer to the error overlay for a reopened workflow in a workspace with no deployments', async () => {
    listing(true, null)
    workflowMissing(UNSUPPORTED)

    await noticeMissingNodes(ROOT, UNSUPPORTED, check, 'reopened')

    expect(openWorkflowNeedsDeploymentDialog).not.toHaveBeenCalled()
    expect(useErrorOverlayStore().isErrorOverlayOpenFor(ROOT)).toBe(true)
  })

  it('still opens the dialog for nodes a reopened workflow left to the error overlay, once a workflow with them is brought in', async () => {
    const rmbg: MissingNodeType[] = [
      { type: 'RMBG', cnrId: 'comfyui-rmbg', isReplaceable: false },
    ]
    listing(true, null)
    workflowMissing(rmbg)
    await noticeMissingNodes(ROOT, rmbg, check, 'reopened')
    await noticeMissingNodes(ROOT, rmbg, check)

    expect(openWorkflowNeedsDeploymentDialog).toHaveBeenCalledOnce()
  })

  it('opens the dialog on its own once per page, and leaves a later workflow with other missing nodes to the error overlay', async () => {
    listing(true, null)
    workflowMissing(UNSUPPORTED)
    await noticeMissingNodes(ROOT, UNSUPPORTED, check)
    await noticeMissingNodes(ROOT, UNSUPPORTED, check)

    expect(openWorkflowNeedsDeploymentDialog).toHaveBeenCalledOnce()

    const others: MissingNodeType[] = [
      { type: 'RMBG', cnrId: 'comfyui-rmbg', isReplaceable: false },
    ]
    workflowMissing(others)
    await noticeMissingNodes(ROOT, others, check)

    expect(openWorkflowNeedsDeploymentDialog).toHaveBeenCalledOnce()
    expect(useErrorOverlayStore().isErrorOverlayOpenFor(ROOT)).toBe(true)
  })

  it('keeps the page offer for a later workflow when the dialog fails to open', async () => {
    listing(true, null)
    workflowMissing(UNSUPPORTED)
    vi.mocked(openWorkflowNeedsDeploymentDialog).mockResolvedValueOnce(false)
    await noticeMissingNodes(ROOT, UNSUPPORTED, check)
    await noticeMissingNodes(ROOT, UNSUPPORTED, check)

    expect(openWorkflowNeedsDeploymentDialog).toHaveBeenCalledTimes(2)
  })

  it('keeps the page offer for a later workflow when opening the dialog throws', async () => {
    listing(true, null)
    workflowMissing(UNSUPPORTED)
    vi.mocked(openWorkflowNeedsDeploymentDialog).mockRejectedValueOnce(
      new Error('chunk failed'),
    )
    await noticeMissingNodes(ROOT, UNSUPPORTED, check)
    await noticeMissingNodes(ROOT, UNSUPPORTED, check)

    expect(openWorkflowNeedsDeploymentDialog).toHaveBeenCalledTimes(2)
  })

  it('opens the dialog on its own once for the same missing node types, however many nodes use them', async () => {
    const twoNodes: MissingNodeType[] = ['1', '2'].map((nodeId) => ({
      type: 'BiRefNet',
      cnrId: 'comfyui-birefnet',
      isReplaceable: false,
      nodeId,
    }))
    listing(true, null)
    workflowMissing(UNSUPPORTED)
    await noticeMissingNodes(ROOT, UNSUPPORTED, check)
    workflowMissing(twoNodes)
    await noticeMissingNodes(ROOT, twoNodes, check)

    expect(openWorkflowNeedsDeploymentDialog).toHaveBeenCalledOnce()
  })
})
