import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'

import { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { blankGraph } from '@/scripts/defaultGraph'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'
import { useAgentWorkflowTabBindingStore } from '@/workbench/extensions/agent/stores/agent/agentWorkflowTabBindingStore'

import { useAgentSaveAsTargetFollow } from './useAgentSaveAsTargetFollow'

vi.mock(import('@/platform/distribution/types'), () => ({ isCloud: true }))

const SOURCE_PATH = 'workflows/Portrait Study.json'
const COPY_PATH = 'workflows/Portrait Study v2.json'

function savedTab(path: string, graphId: string): ComfyWorkflow {
  const tab = new ComfyWorkflow({ path, modified: 1, size: 1 })
  tab.originalContent = JSON.stringify({ ...blankGraph, id: graphId })
  return tab
}

async function chatRetainedOnSource(boundWorkflowId = 'wf-source') {
  const workflows = useWorkflowStore()
  const bindings = useAgentWorkflowTabBindingStore()
  const panel = useAgentPanelStore()
  const source = savedTab(SOURCE_PATH, '3d4d7f1e-3c8b-4a0a-9a3c-1d2e3f4a5b6c')
  workflows.attachWorkflow(source, 0)
  await nextTick()
  bindings.bind('wf-source', SOURCE_PATH)
  panel.setWorkflowTarget(source)

  const turnRunning = ref(false)
  const scope = effectScope()
  scope.run(() =>
    useAgentSaveAsTargetFollow({
      boundWorkflowId: () => boundWorkflowId,
      turnRunning: () => turnRunning.value,
    }),
  )
  onTestFinished(() => scope.stop())

  const copy = savedTab(COPY_PATH, '9b8a7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d')
  workflows.attachWorkflow(copy, 1)
  await nextTick()
  return { workflows, panel, source, copy, turnRunning }
}

describe('useAgentSaveAsTargetFollow', () => {
  it('moves the retained target to the copy when Save As moves the open chat', async () => {
    const { workflows, panel, source, copy } = await chatRetainedOnSource()

    workflows.reportSavedAs(source, copy)
    await nextTick()

    expect(panel.selectedWorkflow?.instanceId).toBe(copy.instanceId)
  })

  it('keeps a running turn on the original until it settles', async () => {
    const { workflows, panel, source, copy, turnRunning } =
      await chatRetainedOnSource()
    turnRunning.value = true

    workflows.reportSavedAs(source, copy)
    await nextTick()

    expect(panel.selectedWorkflow?.instanceId).toBe(source.instanceId)

    turnRunning.value = false
    await nextTick()

    expect(panel.selectedWorkflow?.instanceId).toBe(copy.instanceId)
  })

  it('does not move the target to a copy closed before the running turn settles', async () => {
    const { workflows, panel, source, copy, turnRunning } =
      await chatRetainedOnSource()
    turnRunning.value = true
    workflows.reportSavedAs(source, copy)
    await nextTick()

    await workflows.closeWorkflow(copy)
    turnRunning.value = false
    await nextTick()

    expect(panel.selectedWorkflow?.instanceId).toBe(source.instanceId)
  })

  it('leaves the target alone when the open chat is not the one Save As moved', async () => {
    const { workflows, panel, source, copy } =
      await chatRetainedOnSource('wf-other')

    workflows.reportSavedAs(source, copy)
    await nextTick()

    expect(panel.selectedWorkflow?.instanceId).toBe(source.instanceId)
  })
})
