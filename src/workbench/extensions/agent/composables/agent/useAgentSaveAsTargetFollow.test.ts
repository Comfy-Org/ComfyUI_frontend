import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'

import { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import type { LoadedComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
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
  // Tabs whose remembered chat is the open chat (none unless a case says so).
  const showingOpenChat = ref(new Set<string>())
  const scope = effectScope()
  scope.run(() =>
    useAgentSaveAsTargetFollow({
      boundWorkflowId: () => boundWorkflowId,
      turnRunning: () => turnRunning.value,
      showsOpenChat: (workflow) =>
        showingOpenChat.value.has(workflow.instanceId),
    }),
  )
  onTestFinished(() => scope.stop())

  const copy = savedTab(COPY_PATH, '9b8a7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d')
  workflows.attachWorkflow(copy, 1)
  await nextTick()
  const show = async (tab: ComfyWorkflow) => {
    workflows.activeWorkflow = tab as LoadedComfyWorkflow
    await nextTick()
  }
  await show(copy)
  const showOpenChatOn = (...tabs: ComfyWorkflow[]) => {
    showingOpenChat.value = new Set(tabs.map((tab) => tab.instanceId))
  }
  return {
    workflows,
    panel,
    source,
    copy,
    turnRunning,
    show,
    showOpenChatOn,
  }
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

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26017#discussion_r5052693412
  it('returns the target to the original when the user goes back to it, and to the copy again after', async () => {
    const { workflows, panel, source, copy, show } =
      await chatRetainedOnSource()
    workflows.reportSavedAs(source, copy)
    await nextTick()
    expect(panel.selectedWorkflow?.instanceId).toBe(copy.instanceId)

    await show(source)
    expect(panel.selectedWorkflow?.instanceId).toBe(source.instanceId)

    await show(copy)
    expect(panel.selectedWorkflow?.instanceId).toBe(copy.instanceId)
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26017#discussion_r5052693412
  it('keeps the original as the target when the user is back on it as a running turn settles', async () => {
    const { workflows, panel, source, copy, turnRunning, show } =
      await chatRetainedOnSource()
    turnRunning.value = true
    workflows.reportSavedAs(source, copy)
    await nextTick()

    await show(source)
    turnRunning.value = false
    await nextTick()

    expect(panel.selectedWorkflow?.instanceId).toBe(source.instanceId)
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26017#discussion_r5052693412
  it('returns the target to the original when the copy it moved to is closed', async () => {
    const { workflows, panel, source, copy } = await chatRetainedOnSource()
    workflows.reportSavedAs(source, copy)
    await nextTick()
    expect(panel.selectedWorkflow?.instanceId).toBe(copy.instanceId)

    await workflows.closeWorkflow(copy)
    await nextTick()

    expect(panel.selectedWorkflow?.instanceId).toBe(source.instanceId)
    expect(panel.targetUnavailable).toBe(false)
  })

  it('does not pull the target onto a tab outside the Save As pair', async () => {
    const { workflows, panel, source, copy, show } =
      await chatRetainedOnSource()
    workflows.reportSavedAs(source, copy)
    await nextTick()
    const other = savedTab(
      'workflows/Elsewhere.json',
      '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
    )
    workflows.attachWorkflow(other, 2)
    await show(other)

    expect(panel.selectedWorkflow?.instanceId).toBe(copy.instanceId)
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26017#discussion_r5053071891
  it('follows a second Save As of the copy made while the turn is still running', async () => {
    const { workflows, panel, source, copy, turnRunning, show } =
      await chatRetainedOnSource()
    turnRunning.value = true
    workflows.reportSavedAs(source, copy)
    await nextTick()

    const second = savedTab(
      'workflows/Portrait Study v3.json',
      '5c6d7e8f-9a0b-4c1d-8e2f-3a4b5c6d7e8f',
    )
    workflows.attachWorkflow(second, 2)
    await show(second)
    workflows.reportSavedAs(copy, second)
    await nextTick()
    expect(panel.selectedWorkflow?.instanceId).toBe(source.instanceId)

    turnRunning.value = false
    await nextTick()

    expect(panel.selectedWorkflow?.instanceId).toBe(second.instanceId)
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26017#discussion_r5053001555
  it('targets the original when it is shown with the open chat after a reload dropped the Save As pair', async () => {
    const { panel, source, copy, show, showOpenChatOn } =
      await chatRetainedOnSource()
    // After a reload no Save As event is replayed: the restored chat is
    // retained on the copy, and both tabs remember it.
    panel.setWorkflowTarget(copy)
    showOpenChatOn(source, copy)
    await nextTick()

    await show(source)

    expect(panel.selectedWorkflow?.instanceId).toBe(source.instanceId)
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26017#discussion_r5053001555
  it('targets the original when the user goes back to it after a second Save As', async () => {
    const { workflows, panel, source, copy, show, showOpenChatOn } =
      await chatRetainedOnSource()
    workflows.reportSavedAs(source, copy)
    await nextTick()
    const second = savedTab(
      'workflows/Portrait Study v3.json',
      '5c6d7e8f-9a0b-4c1d-8e2f-3a4b5c6d7e8f',
    )
    workflows.attachWorkflow(second, 2)
    await show(second)
    workflows.reportSavedAs(copy, second)
    await nextTick()
    expect(panel.selectedWorkflow?.instanceId).not.toBe(source.instanceId)
    showOpenChatOn(source, copy, second)

    await show(source)

    expect(panel.selectedWorkflow?.instanceId).toBe(source.instanceId)
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26017#discussion_r5053001555
  it('targets the original again when it is closed and reopened', async () => {
    const { workflows, panel, source, copy, show, showOpenChatOn } =
      await chatRetainedOnSource()
    workflows.reportSavedAs(source, copy)
    await nextTick()
    await workflows.closeWorkflow(source)
    await nextTick()
    expect(panel.selectedWorkflow?.instanceId).toBe(copy.instanceId)

    const reopened = savedTab(
      SOURCE_PATH,
      '3d4d7f1e-3c8b-4a0a-9a3c-1d2e3f4a5b6c',
    )
    workflows.attachWorkflow(reopened, 0)
    showOpenChatOn(reopened, copy)
    await show(reopened)

    expect(panel.selectedWorkflow?.instanceId).toBe(reopened.instanceId)
  })

  it('retargets a tab only once it shows the open chat', async () => {
    const { panel, source, copy, show, showOpenChatOn } =
      await chatRetainedOnSource()
    panel.setWorkflowTarget(copy)
    await show(source)
    expect(panel.selectedWorkflow?.instanceId).toBe(copy.instanceId)

    showOpenChatOn(source, copy)
    await nextTick()

    expect(panel.selectedWorkflow?.instanceId).toBe(source.instanceId)
  })

  it('keeps a running turn on its target while another tab shows the open chat', async () => {
    const { panel, source, copy, turnRunning, show, showOpenChatOn } =
      await chatRetainedOnSource()
    panel.setWorkflowTarget(copy)
    showOpenChatOn(source, copy)
    turnRunning.value = true
    await nextTick()

    await show(source)
    expect(panel.selectedWorkflow?.instanceId).toBe(copy.instanceId)

    turnRunning.value = false
    await nextTick()

    expect(panel.selectedWorkflow?.instanceId).toBe(source.instanceId)
  })

  it('does not retarget a tab that shows another chat', async () => {
    const { workflows, panel, source, copy, show, showOpenChatOn } =
      await chatRetainedOnSource()
    workflows.reportSavedAs(source, copy)
    await nextTick()
    showOpenChatOn(copy)
    const other = savedTab(
      'workflows/Elsewhere.json',
      '1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
    )
    workflows.attachWorkflow(other, 2)
    await show(other)

    expect(panel.selectedWorkflow?.instanceId).toBe(copy.instanceId)
  })
})
