import { reportError } from '@comfyorg/telemetry/reportError'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, ref } from 'vue'

import { useWorkflowNeedsDeployment } from '@/platform/workspace/composables/useCustomDeploymentOffered'
import { openWorkflowNeedsDeploymentDialog } from '@/platform/workspace/openCustomDeploymentDialog'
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
  vi.mocked(openWorkflowNeedsDeploymentDialog).mockResolvedValue(true)
})

describe('heldForCustomBuild', () => {
  it('lets the run through when Comfy Cloud has every node it needs', () => {
    needsDeployment.value = false

    expect(heldForCustomBuild({ trigger_source: 'button' })).toBe(false)
    expect(openWorkflowNeedsDeploymentDialog).not.toHaveBeenCalled()
  })

  it.for(['button', 'keybinding', 'linear', undefined] as const)(
    'holds a %s run and opens the Custom Build dialog from Run',
    (triggerSource) => {
      expect(
        heldForCustomBuild(
          triggerSource ? { trigger_source: triggerSource } : undefined
        )
      ).toBe(true)
      expect(openWorkflowNeedsDeploymentDialog).toHaveBeenCalledExactlyOnceWith(
        'run_button'
      )
    }
  )

  it('holds an auto-queued run without opening the dialog', () => {
    expect(heldForCustomBuild({ trigger_source: 'auto_queue' })).toBe(true)
    expect(openWorkflowNeedsDeploymentDialog).not.toHaveBeenCalled()
  })

  it('reports a dialog that fails to open and still holds the run', async () => {
    const failure = new Error('dialog failed')
    vi.mocked(openWorkflowNeedsDeploymentDialog).mockRejectedValue(failure)

    expect(heldForCustomBuild({ trigger_source: 'button' })).toBe(true)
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
