import { reportError } from '@comfyorg/telemetry/reportError'
import type { WorkflowQueueIntent } from '@comfyorg/telemetry/types'
import { createNodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import type { NodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, markRaw, ref } from 'vue'

import { LGraph } from '@/lib/litegraph/src/litegraph'

import { useQueueSettingsStore } from '@/platform/queue/stores/queueSettingsStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import { useWorkflowNeedsDeployment } from '@/platform/workspace/composables/useCustomDeploymentOffered'
import {
  isWorkflowNeedsDeploymentDialogOpen,
  openWorkflowNeedsDeploymentDialog
} from '@/platform/workspace/openCustomDeploymentDialog'
import { heldForCustomBuild } from '@/platform/workspace/runNeedsCustomBuild'
import { createMockLoadedWorkflow } from '@/utils/__tests__/litegraphTestUtils'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'

vi.mock(import('@comfyorg/telemetry/reportError'))
vi.mock(import('@/platform/workspace/composables/useCustomDeploymentOffered'))
vi.mock(import('@/platform/workspace/openCustomDeploymentDialog'))

const ROOT = toRootGraphId('9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d')
const MISSING_NODE_ID = '7'
const needsDeployment = ref(true)

function hold(
  intent: WorkflowQueueIntent | undefined = { trigger_source: 'button' },
  queueNodeIds?: NodeExecutionId[],
  submittedNodeIds: string[] = ['1', MISSING_NODE_ID]
) {
  return heldForCustomBuild(intent, queueNodeIds, (nodeId) =>
    nodeId === undefined ? true : submittedNodeIds.includes(nodeId)
  )
}

beforeEach(() => {
  needsDeployment.value = true
  vi.mocked(useWorkflowNeedsDeployment).mockReturnValue(
    computed(() => needsDeployment.value)
  )
  const graph = new LGraph()
  graph.id = ROOT
  useWorkflowStore().activeWorkflow = createMockLoadedWorkflow({
    graph: markRaw(graph)
  })
  useMissingNodesErrorStore().setMissingNodeTypes(ROOT, [
    {
      type: 'rgthree.Seed',
      nodeId: MISSING_NODE_ID,
      cnrId: 'rgthree-comfy',
      isReplaceable: false
    }
  ])
  vi.mocked(isWorkflowNeedsDeploymentDialogOpen).mockReturnValue(false)
  vi.mocked(openWorkflowNeedsDeploymentDialog).mockResolvedValue(true)
})

describe('heldForCustomBuild', () => {
  it('lets the run through when Comfy Cloud has every node it needs', () => {
    needsDeployment.value = false

    expect(hold()).toBe(false)
    expect(openWorkflowNeedsDeploymentDialog).not.toHaveBeenCalled()
  })

  it.for(['button', 'keybinding', 'linear', 'legacy_ui'] as const)(
    'holds a %s run and opens the Custom Build dialog',
    (triggerSource) => {
      expect(hold({ trigger_source: triggerSource })).toBe(true)
      expect(openWorkflowNeedsDeploymentDialog).toHaveBeenCalledExactlyOnceWith(
        'run_button'
      )
    }
  )

  it.for(['auto_queue', 'unknown', undefined] as const)(
    'lets a %s run through, since no one pressed Run',
    (triggerSource) => {
      expect(
        heldForCustomBuild(
          triggerSource ? { trigger_source: triggerSource } : undefined,
          undefined,
          () => true
        )
      ).toBe(false)
      expect(openWorkflowNeedsDeploymentDialog).not.toHaveBeenCalled()
    }
  )

  it('lets a run of selected outputs through', () => {
    expect(
      hold({ trigger_source: 'keybinding' }, [
        createNodeExecutionId([toNodeId(4)])
      ])
    ).toBe(false)
  })

  it('lets the run through when the missing node is not among the nodes sent', () => {
    expect(hold({ trigger_source: 'button' }, undefined, ['1', '5'])).toBe(
      false
    )
    expect(openWorkflowNeedsDeploymentDialog).not.toHaveBeenCalled()
  })

  it('opens the dialog once when Run is pressed again while it loads', async () => {
    let finishLoading = (_opened: boolean) => {}
    const loading = new Promise<boolean>((resolve) => {
      finishLoading = resolve
    })
    vi.mocked(openWorkflowNeedsDeploymentDialog).mockReturnValue(loading)

    hold({ trigger_source: 'button' })
    hold({ trigger_source: 'keybinding' })
    expect(openWorkflowNeedsDeploymentDialog).toHaveBeenCalledOnce()

    finishLoading(true)
    await loading
    hold({ trigger_source: 'button' })
    expect(openWorkflowNeedsDeploymentDialog).toHaveBeenCalledTimes(2)
  })

  it('stops an armed Instant run when it holds the press', () => {
    useQueueSettingsStore().mode = 'instant-running'

    expect(hold()).toBe(true)
    expect(useQueueSettingsStore().mode).toBe('instant-idle')
  })

  it('keeps an open Custom Build dialog as it is on a repeated Run', () => {
    vi.mocked(isWorkflowNeedsDeploymentDialogOpen).mockReturnValue(true)

    expect(hold()).toBe(true)
    expect(openWorkflowNeedsDeploymentDialog).not.toHaveBeenCalled()
  })

  it('reports a dialog that fails to open and still holds the run', async () => {
    const failure = new Error('dialog failed')
    const failing = Promise.reject(failure)
    vi.mocked(openWorkflowNeedsDeploymentDialog).mockReturnValue(failing)

    expect(hold()).toBe(true)
    await failing.catch(() => {})
    expect(reportError).toHaveBeenCalledWith(
      failure,
      expect.objectContaining({
        errorType: 'error_offering_custom_deployment'
      })
    )
  })
})
