import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useExecutionStore } from '@/stores/executionStore'

import { showJobOnCanvas } from './showJobOnCanvas'

const openWorkflow = vi.hoisted(() => vi.fn())
vi.mock(import('@/platform/workflow/core/services/workflowService'), () =>
  fromPartial({ useWorkflowService: () => ({ openWorkflow }) }),
)

const workflow = fromPartial<ComfyWorkflow>({ path: 'workflows/a.json' })

describe('showJobOnCanvas', () => {
  beforeEach(() => {
    openWorkflow.mockResolvedValue(true)
    vi.mocked(useExecutionStore().focusJob).mockReturnValue(false)
    vi.mocked(useExecutionStore().openWorkflowForJob).mockReturnValue(workflow)
  })

  it('keeps the tab when the open workflow has the run', async () => {
    vi.mocked(useExecutionStore().focusJob).mockReturnValue(true)
    await showJobOnCanvas('a')
    expect(openWorkflow).not.toHaveBeenCalled()
  })

  it('opens the tab of the run, then shows it', async () => {
    await showJobOnCanvas('a')
    expect(openWorkflow).toHaveBeenCalledWith(workflow, { initiator: 'user' })
    expect(useExecutionStore().focusJob).toHaveBeenCalledTimes(2)
  })

  it('stays where it is when the tab does not open', async () => {
    openWorkflow.mockResolvedValue(false)
    await showJobOnCanvas('a')
    expect(useExecutionStore().focusJob).toHaveBeenCalledTimes(1)
  })
})
