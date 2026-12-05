import { reportError } from '@comfyorg/telemetry/reportError'
import { createNodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, ref } from 'vue'

import { useWorkflowNeedsDeployment } from '@/platform/workspace/composables/useCustomDeploymentOffered'
import {
  isWorkflowNeedsDeploymentDialogOpen,
  openWorkflowNeedsDeploymentDialog
} from '@/platform/workspace/openCustomDeploymentDialog'
import { heldForCustomBuild } from '@/platform/workspace/runNeedsCustomBuild'

vi.mock(import('@comfyorg/telemetry/reportError'))
vi.mock(import('@/platform/workspace/composables/useCustomDeploymentOffered'))
vi.mock(import('@/platform/workspace/openCustomDeploymentDialog'))

const needsDeployment = ref(true)

beforeEach(() => {
  needsDeployment.value = true
  vi.mocked(useWorkflowNeedsDeployment).mockReturnValue(
    computed(() => needsDeployment.value)
  )
  vi.mocked(isWorkflowNeedsDeploymentDialogOpen).mockReturnValue(false)
  vi.mocked(openWorkflowNeedsDeploymentDialog).mockResolvedValue(true)
})

describe('heldForCustomBuild', () => {
  it('lets the run through when Comfy Cloud has every node it needs', () => {
    needsDeployment.value = false

    expect(heldForCustomBuild({ trigger_source: 'button' }, undefined)).toBe(
      false
    )
    expect(openWorkflowNeedsDeploymentDialog).not.toHaveBeenCalled()
  })

  it.for(['button', 'keybinding', 'linear', 'legacy_ui'] as const)(
    'holds a %s run and opens the Custom Build dialog',
    (triggerSource) => {
      expect(
        heldForCustomBuild({ trigger_source: triggerSource }, undefined)
      ).toBe(true)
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
          undefined
        )
      ).toBe(false)
      expect(openWorkflowNeedsDeploymentDialog).not.toHaveBeenCalled()
    }
  )

  it('lets a run of selected outputs through', () => {
    expect(
      heldForCustomBuild({ trigger_source: 'keybinding' }, [
        createNodeExecutionId([toNodeId(4)])
      ])
    ).toBe(false)
  })

  it('opens the dialog once when Run is pressed again while it loads', async () => {
    let finishLoading = (_opened: boolean) => {}
    vi.mocked(openWorkflowNeedsDeploymentDialog).mockReturnValue(
      new Promise((resolve) => {
        finishLoading = resolve
      })
    )

    heldForCustomBuild({ trigger_source: 'button' }, undefined)
    heldForCustomBuild({ trigger_source: 'keybinding' }, undefined)
    expect(openWorkflowNeedsDeploymentDialog).toHaveBeenCalledOnce()

    finishLoading(true)
    await new Promise((resolve) => setTimeout(resolve))
    heldForCustomBuild({ trigger_source: 'button' }, undefined)
    expect(openWorkflowNeedsDeploymentDialog).toHaveBeenCalledTimes(2)
  })

  it('keeps an open Custom Build dialog as it is on a repeated Run', () => {
    vi.mocked(isWorkflowNeedsDeploymentDialogOpen).mockReturnValue(true)

    expect(heldForCustomBuild({ trigger_source: 'button' }, undefined)).toBe(
      true
    )
    expect(openWorkflowNeedsDeploymentDialog).not.toHaveBeenCalled()
  })

  it('reports a dialog that fails to open and still holds the run', async () => {
    const failure = new Error('dialog failed')
    vi.mocked(openWorkflowNeedsDeploymentDialog).mockRejectedValue(failure)

    expect(heldForCustomBuild({ trigger_source: 'button' }, undefined)).toBe(
      true
    )
    await vi.waitFor(() =>
      expect(reportError).toHaveBeenCalledWith(
        failure,
        expect.objectContaining({
          errorType: 'error_offering_custom_deployment'
        })
      )
    )
  })
})
