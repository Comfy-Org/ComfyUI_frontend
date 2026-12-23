import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { describe, expect, it, vi } from 'vitest'

import { downloadBlob } from '@/base/common/downloadUtil'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useWorkflowService } from '@/platform/workflow/management/services/workflowService'
import { useDialogService } from '@/services/dialogService'
import { markGraphLoadFailurePresented } from '@/services/graphLoadFailure'

import { useWorkflowActionsService } from './workflowActionsService'

vi.mock(import('@/services/dialogService'))
vi.mock(import('@/base/common/downloadUtil'))

vi.mock(import('@/platform/workflow/management/services/workflowService'))

const minimalWorkflow: ComfyWorkflowJSON = {
  version: 0.4,
  last_node_id: 0,
  last_link_id: 0,
  nodes: [],
  links: [],
}

describe('workflowActionsService.exportWorkflowAction', () => {
  it('returns { cancelled: true } when the user dismisses the filename prompt', async () => {
    useSettingStore().settingValues['Comfy.PromptFilename'] = true
    vi.mocked(useDialogService().prompt).mockResolvedValue(null)
    const { exportWorkflowAction } = useWorkflowActionsService()

    const result = await exportWorkflowAction(minimalWorkflow, 'wf.json')

    expect(result).toEqual({ success: false, cancelled: true })
    expect(downloadBlob).not.toHaveBeenCalled()
  })

  it('downloads with the prompted filename and returns success', async () => {
    useSettingStore().settingValues['Comfy.PromptFilename'] = true
    vi.mocked(useDialogService().prompt).mockResolvedValue('custom')
    const { exportWorkflowAction } = useWorkflowActionsService()

    const result = await exportWorkflowAction(minimalWorkflow, 'wf.json')

    expect(result).toEqual({ success: true })
    expect(downloadBlob).toHaveBeenCalledWith('custom.json', expect.any(Blob))
  })

  it('skips the prompt and uses the default filename when the setting is off', async () => {
    useSettingStore().settingValues['Comfy.PromptFilename'] = false
    const { exportWorkflowAction } = useWorkflowActionsService()

    const result = await exportWorkflowAction(minimalWorkflow, 'default.json')

    expect(result).toEqual({ success: true })
    expect(useDialogService().prompt).not.toHaveBeenCalled()
    expect(downloadBlob).toHaveBeenCalledWith('default.json', expect.any(Blob))
  })

  it('downloads an empty default filename instead of reporting a cancel', async () => {
    useSettingStore().settingValues['Comfy.PromptFilename'] = false
    const { exportWorkflowAction } = useWorkflowActionsService()

    const result = await exportWorkflowAction(minimalWorkflow, '')

    expect(result).toEqual({ success: true })
    expect(downloadBlob).toHaveBeenCalledWith('', expect.any(Blob))
  })

  it('downloads the workflow as it was when the filename prompt opened', async () => {
    useSettingStore().settingValues['Comfy.PromptFilename'] = true
    const workflow: ComfyWorkflowJSON = { ...minimalWorkflow, last_node_id: 1 }
    vi.mocked(useDialogService().prompt).mockImplementation(async () => {
      workflow.last_node_id = 2
      return 'custom'
    })
    const { exportWorkflowAction } = useWorkflowActionsService()

    await exportWorkflowAction(workflow, 'wf.json')

    const blob = vi.mocked(downloadBlob).mock.calls[0][1]
    expect(JSON.parse(await blob.text())).toMatchObject({ last_node_id: 1 })
  })

  it('returns the no-workflow error when given null', async () => {
    const { exportWorkflowAction } = useWorkflowActionsService()

    const result = await exportWorkflowAction(null, 'wf.json')

    expect(result).toEqual({
      success: false,
      error: 'No workflow data available',
    })
    expect(downloadBlob).not.toHaveBeenCalled()
  })
})

describe('workflowActionsService.openWorkflowAction', () => {
  it('returns the no-workflow error when given null', async () => {
    const { openWorkflowAction } = useWorkflowActionsService()

    const result = await openWorkflowAction(null, 'wf.json')

    expect(result).toEqual({
      success: false,
      error: 'No workflow data available',
    })
    expect(useWorkflowService().openWorkflow).not.toHaveBeenCalled()
  })

  it.for([
    { name: 'a completed load', opened: true, expected: { success: true } },
    {
      name: 'an already-presented incomplete load',
      opened: false,
      expected: { success: false, errorPresentation: 'handled' },
    },
  ])('returns the outcome of $name', async ({ opened, expected }) => {
    vi.mocked(useWorkflowService().openWorkflow).mockResolvedValue(opened)
    const { openWorkflowAction } = useWorkflowActionsService()

    const result = await openWorkflowAction(minimalWorkflow, 'wf.json')

    expect(useWorkflowService().openWorkflow).toHaveBeenCalledWith(
      expect.anything(),
      { initiator: 'user', opening: 'brought_in' },
    )
    expect(result).toEqual(expected)
  })

  it.for([
    {
      name: 'an already-presented rejection',
      error: markGraphLoadFailurePresented(new Error('serializer blew up')),
      errorPresentation: 'handled',
    },
    {
      name: 'an unpresented rejection',
      error: new Error('serializer blew up'),
      errorPresentation: undefined,
    },
  ])('propagates $name', async ({ error, errorPresentation }) => {
    vi.mocked(useWorkflowService().openWorkflow).mockRejectedValue(error)
    const { openWorkflowAction } = useWorkflowActionsService()

    const result = await openWorkflowAction(minimalWorkflow, 'wf.json')

    expect(result).toEqual({
      success: false,
      error: 'serializer blew up',
      errorPresentation,
    })
  })
})
