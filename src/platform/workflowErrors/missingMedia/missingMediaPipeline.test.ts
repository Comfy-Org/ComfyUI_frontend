import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'

import { useToast } from '@/components/ui/toast/toastStore'
import type { LGraph } from '@/lib/litegraph/src/litegraph'
import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import {
  createPromotedMediaRuntime,
  createPromotedMissingMediaCandidate,
  deferMediaVerification,
} from '@/platform/workflowErrors/missingMedia/__fixtures__/promotedMedia'
import { runMissingMediaPipeline } from '@/platform/workflowErrors/missingMedia/missingMediaPipeline'
import * as missingMediaScan from '@/platform/workflowErrors/missingMedia/missingMediaScan'
import { useMissingMediaStore } from '@/platform/workflowErrors/missingMedia/missingMediaStore'
import type { MissingMediaCandidate } from '@/platform/workflowErrors/missingMedia/types'
import { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { t } from '@/i18n'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'

let activeWorkflow: ComfyWorkflow

beforeEach(() => {
  activeWorkflow = new ComfyWorkflow({
    path: 'test.json',
    modified: 0,
    size: 0,
  })
  Object.assign(useWorkflowStore(), { activeWorkflow })
})

function openWorkflowOwning(rootGraph: LGraph) {
  activeWorkflow.adoptGraph(rootGraph)
  Object.assign(useWorkflowStore(), { openWorkflows: [activeWorkflow] })
}

function missingMediaOf(rootGraph: LGraph) {
  return useMissingMediaStore().missingMediaCandidatesFor(
    toRootGraphId(rootGraph.id),
  )
}

async function startPendingWorkflowLoadMediaVerification(
  rootGraph: LGraph,
  pendingCandidate: MissingMediaCandidate,
  onVerified?: (candidates: MissingMediaCandidate[]) => void,
): Promise<() => void> {
  vi.spyOn(missingMediaScan, 'scanAllMediaCandidates').mockReturnValue([
    pendingCandidate,
  ])
  const { verifySpy, resolveVerification } = deferMediaVerification()

  await runMissingMediaPipeline({ rootGraph, silent: true, onVerified })
  await vi.waitFor(() => expect(verifySpy).toHaveBeenCalledOnce())

  return resolveVerification
}

describe('runMissingMediaPipeline', () => {
  it.for([
    {
      outcome: 'verified missing',
      completed: true,
      failed: false,
      resolvedMissing: true,
    },
    {
      outcome: 'verified present',
      completed: true,
      failed: false,
      resolvedMissing: false,
    },
    {
      outcome: 'failed',
      completed: false,
      failed: true,
      resolvedMissing: undefined,
    },
    {
      outcome: 'aborted',
      completed: false,
      failed: false,
      resolvedMissing: undefined,
    },
  ])(
    'reports verification completion only for a successful scan: $outcome',
    async ({ outcome, completed, failed, resolvedMissing }) => {
      const {
        rootGraph,
        hosts: [host],
      } = createPromotedMediaRuntime()
      openWorkflowOwning(rootGraph)
      const candidate: MissingMediaCandidate = {
        ...createPromotedMissingMediaCandidate(host),
        isMissing: undefined,
      }
      vi.spyOn(missingMediaScan, 'scanAllMediaCandidates').mockReturnValue([
        candidate,
      ])
      let finishVerification = () => {}
      const pending = new Promise<void>((resolve) => {
        finishVerification = resolve
      })
      vi.spyOn(missingMediaScan, 'verifyMediaCandidates').mockImplementation(
        async () => {
          await pending
          if (outcome === 'failed') throw new Error('asset service unavailable')
          candidate.isMissing = resolvedMissing
        },
      )
      const onVerified = vi.fn()

      await runMissingMediaPipeline({ rootGraph, silent: true, onVerified })
      expect(onVerified).not.toHaveBeenCalled()
      if (outcome === 'aborted')
        useMissingMediaStore().clearMissingMedia(toRootGraphId(rootGraph.id))
      finishVerification()
      await vi.runAllTimersAsync()

      expect(onVerified.mock.calls).toEqual(
        completed ? [[[{ ...candidate, isMissing: resolvedMissing }]]] : [],
      )
      expect(vi.mocked(useToast().warning).mock.calls).toEqual(
        failed
          ? [
              [
                t('toastMessages.missingMediaVerificationFailed'),
                { duration: 5000 },
              ],
            ]
          : [],
      )
    },
  )
  it('clears a stale missing-media snapshot after a synchronous rescan resolves it', async () => {
    const {
      rootGraph,
      hosts: [host],
    } = createPromotedMediaRuntime()
    openWorkflowOwning(rootGraph)
    const staleCandidate = createPromotedMissingMediaCandidate(host)
    vi.spyOn(missingMediaScan, 'scanAllMediaCandidates').mockReturnValue([
      { ...staleCandidate, isMissing: false },
    ])
    useMissingMediaStore().setMissingMedia(toRootGraphId(rootGraph.id), [
      staleCandidate,
    ])

    await runMissingMediaPipeline({ rootGraph, silent: true })

    expect(missingMediaOf(rootGraph)).toBeNull()
  })

  it('files confirmed media under the scanned graph and its own workflow while another workflow is active', async () => {
    const {
      rootGraph,
      hosts: [host],
    } = createPromotedMediaRuntime()
    const scannedWorkflow = new ComfyWorkflow({
      path: 'background.json',
      modified: 0,
      size: 0,
    })
    scannedWorkflow.adoptGraph(rootGraph)
    Object.assign(useWorkflowStore(), {
      openWorkflows: [activeWorkflow, scannedWorkflow],
    })
    const confirmed = {
      ...createPromotedMissingMediaCandidate(host),
      isMissing: true,
    }
    vi.spyOn(missingMediaScan, 'scanAllMediaCandidates').mockReturnValue([
      confirmed,
    ])

    await runMissingMediaPipeline({ rootGraph, silent: true })

    expect(missingMediaOf(rootGraph)).toEqual([confirmed])
    expect(scannedWorkflow.pendingWarnings?.missingMediaCandidates).toEqual([
      confirmed,
    ])
    expect(activeWorkflow.pendingWarnings).toBeNull()
  })

  it('surfaces workflow-load media when another fanout consumer stays active during verification', async () => {
    const {
      rootGraph,
      hosts: [host],
      sourceNodes,
    } = createPromotedMediaRuntime({ sourceIds: [42, 43, 44] })
    openWorkflowOwning(rootGraph)
    const pendingCandidate = {
      ...createPromotedMissingMediaCandidate(host),
      isMissing: undefined,
    }
    const resolveVerification = await startPendingWorkflowLoadMediaVerification(
      rootGraph,
      pendingCandidate,
    )

    sourceNodes[0].mode = LGraphEventMode.BYPASS
    resolveVerification()

    await vi.waitFor(() => {
      expect(missingMediaOf(rootGraph)).toEqual([pendingCandidate])
    })
  })

  it('does not surface workflow-load media when every fanout consumer becomes bypassed during verification', async () => {
    const {
      rootGraph,
      hosts: [host],
      sourceNodes,
    } = createPromotedMediaRuntime({ sourceIds: [42, 43, 44] })
    openWorkflowOwning(rootGraph)
    const pendingCandidate = {
      ...createPromotedMissingMediaCandidate(host),
      isMissing: undefined,
    }
    const onVerified = vi.fn()
    const resolveVerification = await startPendingWorkflowLoadMediaVerification(
      rootGraph,
      pendingCandidate,
      onVerified,
    )

    for (const sourceNode of sourceNodes) {
      sourceNode.mode = LGraphEventMode.BYPASS
    }
    resolveVerification()
    await vi.waitFor(() => expect(onVerified).toHaveBeenCalledWith([]))

    expect.soft(pendingCandidate.isMissing).toBe(true)
    expect(missingMediaOf(rootGraph)).toBeNull()
  })

  it('neither surfaces nor caches workflow-load media when the promoted host value changed during verification', async () => {
    const {
      rootGraph,
      hosts: [host],
    } = createPromotedMediaRuntime()
    openWorkflowOwning(rootGraph)
    const pendingCandidate = {
      ...createPromotedMissingMediaCandidate(host),
      isMissing: undefined,
    }
    const onVerified = vi.fn()
    const resolveVerification = await startPendingWorkflowLoadMediaVerification(
      rootGraph,
      pendingCandidate,
      onVerified,
    )

    const hostWidget = host.widgets.at(0)
    assert.exists(hostWidget, 'Expected promoted image host widget')
    hostWidget.value = 'user-picked-valid.png'
    resolveVerification()
    await vi.waitFor(() => expect(onVerified).toHaveBeenCalledWith([]))

    expect.soft(missingMediaOf(rootGraph)).toBeNull()
    expect(activeWorkflow.pendingWarnings).toBeNull()
  })
})
vi.mock(import('firebase/auth'))
