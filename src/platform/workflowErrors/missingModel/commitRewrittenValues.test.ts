import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useToast } from '@/components/ui/toast/toastStore'
import type {
  ComfyWorkflow,
  LoadedComfyWorkflow,
} from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { commitRewrittenValues } from '@/platform/workflowErrors/missingModel/commitRewrittenValues'
import type { MissingModelCandidate } from '@/platform/workflowErrors/missingModel/types'

vi.mock(import('@/i18n'))

const replaced = fromPartial<MissingModelCandidate>({
  name: 'new.safetensors',
  rewrittenFrom: 'old.safetensors',
  replacedAutomatically: true,
})

let capturedWhileActive: string[]

function workflowAt(path: string) {
  const workflow = fromPartial<LoadedComfyWorkflow>({
    path,
    changeTracker: {
      captureCanvasState: () =>
        capturedWhileActive.push(
          useWorkflowStore().activeWorkflow?.path ?? 'none',
        ),
    },
  })
  return workflow
}

function openWorkflows(...workflows: ComfyWorkflow[]) {
  Object.assign(useWorkflowStore(), { openWorkflows: workflows })
}

describe(commitRewrittenValues, () => {
  beforeEach(() => {
    capturedWhileActive = []
  })

  it('records and announces a background workflow rewrite once that workflow is shown', async () => {
    const background = workflowAt('background.json')
    const viewed = workflowAt('viewed.json')
    openWorkflows(background, viewed)
    useWorkflowStore().activeWorkflow = viewed

    commitRewrittenValues(background, [replaced])
    await vi.runAllTimersAsync()

    expect(capturedWhileActive).toEqual([])
    expect(useToast().toasts).toEqual([])

    useWorkflowStore().activeWorkflow = background
    await vi.runAllTimersAsync()

    expect(capturedWhileActive).toEqual(['background.json'])
    expect(useToast().toasts).toHaveLength(1)
  })

  it('drops a background workflow rewrite when the workflow closes before it is shown', async () => {
    const background = workflowAt('background.json')
    const viewed = workflowAt('viewed.json')
    openWorkflows(background, viewed)
    useWorkflowStore().activeWorkflow = viewed

    commitRewrittenValues(background, [replaced])
    await vi.runAllTimersAsync()
    openWorkflows(viewed)
    await vi.runAllTimersAsync()

    expect(capturedWhileActive).toEqual([])
    expect(useToast().toasts).toEqual([])
  })
})
