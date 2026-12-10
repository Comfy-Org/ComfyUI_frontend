import type { WorkflowResponse } from '@comfyorg/ingest-types'
import { reportError } from '@comfyorg/telemetry/reportError'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useToast } from '@/components/ui/toast/toastStore'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { openCopiedWorkflow } from '@/platform/workspace/projects/openCopiedWorkflow'
import { useProjectSwitchStore } from '@/platform/workspace/projects/projectSwitchStore'
import {
  clearProjectWorkflowMeta,
  setProjectWorkflowMeta
} from '@/platform/workspace/projects/projectWorkflowRegistry'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useDialogStore } from '@/stores/dialogStore'

const openWorkflowMock = vi.fn()

vi.mock(import('@/platform/workspace/api/projectsApi'))
vi.mock(import('@comfyorg/telemetry/reportError'), { spy: true })
vi.mock(import('@/platform/workflow/core/services/workflowService'), () =>
  fromPartial({
    useWorkflowService: () => fromPartial({ openWorkflow: openWorkflowMock })
  })
)

const copiedRow: WorkflowResponse = {
  id: 'wf-copy-1',
  name: 'portraits/relight',
  latest_version: 1,
  project_id: 'proj-studio',
  created_at: '2026-01-01T00:00:00Z',
  created_by: 'u-alice',
  updated_at: '2026-01-01T00:00:00Z'
}

async function loadProjects() {
  vi.mocked(projectsApi.list).mockResolvedValueOnce(
    structuredClone(listProjectsByRole.owner)
  )
  await useProjectsStore().load()
}

function registerCopiedWorkflow() {
  const workflowStore = useWorkflowStore()
  const workflow = workflowStore.createNewTemporary('portraits/relight.json')
  setProjectWorkflowMeta(workflow.instanceId, {
    id: copiedRow.id,
    projectId: 'proj-studio',
    latestVersion: 1
  })
  return workflow
}

beforeEach(() => {
  openWorkflowMock.mockResolvedValue(true)
})

afterEach(() => {
  setSelectedProjectId(undefined)
  clearProjectWorkflowMeta()
  useToast().dismissAll()
})

describe('openCopiedWorkflow', () => {
  it('switches to the destination project, opens the copied workflow, and dismisses the toast', async () => {
    await loadProjects()
    const copied = registerCopiedWorkflow()
    const switchSpy = vi
      .spyOn(useProjectSwitchStore(), 'switchTo')
      .mockResolvedValue(true)
    const toastId = useToast().success('Copied to Studio')

    const result = await openCopiedWorkflow('proj-studio', copiedRow, toastId)

    expect(result).toBe(true)
    expect(switchSpy).toHaveBeenCalledWith('proj-studio')
    expect(openWorkflowMock).toHaveBeenCalledWith(copied, { initiator: 'user' })
    expect(useToast().toasts).toEqual([])
  })

  it('does nothing else when the user stays in the unsaved-edits switch dialog', async () => {
    await loadProjects()
    registerCopiedWorkflow()
    const switchSpy = vi
      .spyOn(useProjectSwitchStore(), 'switchTo')
      .mockResolvedValue(false)
    const toastId = useToast().success('Copied to Studio')

    const result = await openCopiedWorkflow('proj-studio', copiedRow, toastId)

    expect(result).toBe(false)
    expect(switchSpy).toHaveBeenCalledWith('proj-studio')
    expect(openWorkflowMock).not.toHaveBeenCalled()
    expect(useToast().toasts).toHaveLength(1)
  })

  it('syncs and opens directly without switching when already in the destination project', async () => {
    await loadProjects()
    useProjectsStore().select('proj-studio')
    const copied = registerCopiedWorkflow()
    const switchSpy = vi.spyOn(useProjectSwitchStore(), 'switchTo')
    const syncSpy = vi
      .spyOn(useWorkflowStore(), 'syncWorkflows')
      .mockResolvedValue(undefined)
    const toastId = useToast().success('Copied to Studio')

    const result = await openCopiedWorkflow('proj-studio', copiedRow, toastId)

    expect(result).toBe(true)
    expect(switchSpy).not.toHaveBeenCalled()
    expect(syncSpy).toHaveBeenCalledOnce()
    expect(openWorkflowMock).toHaveBeenCalledWith(copied, { initiator: 'user' })
    expect(useToast().toasts).toEqual([])
  })

  it('shows an error toast and no dialog when opening fails with a refused error', async () => {
    await loadProjects()
    registerCopiedWorkflow()
    vi.spyOn(useProjectSwitchStore(), 'switchTo').mockResolvedValue(true)
    openWorkflowMock.mockRejectedValueOnce(
      new WorkspaceApiError('You do not have access to this workflow', 403)
    )
    const showDialogSpy = vi.spyOn(useDialogStore(), 'showDialog')

    const result = await openCopiedWorkflow('proj-studio', copiedRow)

    expect(result).toBe(false)
    expect(useToast().toasts).toEqual([
      expect.objectContaining({
        kind: 'error',
        title: 'You do not have access to this workflow'
      })
    ])
    expect(reportError).not.toHaveBeenCalled()
    expect(showDialogSpy).not.toHaveBeenCalled()
  })

  it('reports an unexpected failure and shows an error toast', async () => {
    await loadProjects()
    registerCopiedWorkflow()
    vi.spyOn(useProjectSwitchStore(), 'switchTo').mockResolvedValue(true)
    const failure = new Error('Network Error')
    openWorkflowMock.mockRejectedValueOnce(failure)

    const result = await openCopiedWorkflow('proj-studio', copiedRow)

    expect(result).toBe(false)
    expect(reportError).toHaveBeenCalledWith(failure, {
      errorType: 'failure_opening_copied_workflow',
      surface: 'workspace'
    })
    expect(useToast().toasts).toEqual([
      expect.objectContaining({
        kind: 'error',
        title: 'Network Error'
      })
    ])
  })

  it('shows an error toast when the copied workflow is not present after syncing', async () => {
    await loadProjects()
    vi.spyOn(useProjectSwitchStore(), 'switchTo').mockResolvedValue(true)

    const result = await openCopiedWorkflow('proj-studio', copiedRow)

    expect(result).toBe(false)
    expect(useToast().toasts).toEqual([
      expect.objectContaining({ kind: 'error' })
    ])
  })

  it('does not open a different workflow occupying the same path and keeps the success toast', async () => {
    await loadProjects()
    const workflowStore = useWorkflowStore()
    const samePathDifferentId = workflowStore.createNewTemporary(
      'portraits/relight.json'
    )
    setProjectWorkflowMeta(samePathDifferentId.instanceId, {
      id: 'wf-different-id',
      projectId: 'proj-studio',
      latestVersion: 1
    })
    vi.spyOn(useProjectSwitchStore(), 'switchTo').mockResolvedValue(true)
    const toastId = useToast().success('Copied to Studio')

    const result = await openCopiedWorkflow('proj-studio', copiedRow, toastId)

    expect(result).toBe(false)
    expect(openWorkflowMock).not.toHaveBeenCalled()
    expect(useToast().toasts).toEqual([
      expect.objectContaining({ id: toastId, kind: 'success' }),
      expect.objectContaining({ kind: 'error' })
    ])
  })

  it('does nothing when Projects is unavailable', async () => {
    const switchSpy = vi.spyOn(useProjectSwitchStore(), 'switchTo')

    const result = await openCopiedWorkflow('proj-studio', copiedRow)

    expect(result).toBe(false)
    expect(switchSpy).not.toHaveBeenCalled()
    expect(openWorkflowMock).not.toHaveBeenCalled()
  })
})
