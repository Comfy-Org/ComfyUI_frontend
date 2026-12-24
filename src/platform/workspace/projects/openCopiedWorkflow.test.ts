import { UnauthorizedError } from '@comfyorg/api-client/ComfyApi'
import type { WorkflowResponse } from '@comfyorg/ingest-types'
import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { useToast } from '@/components/ui/toast/toastStore'
import { t } from '@/i18n'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { openCopiedWorkflow } from '@/platform/workspace/projects/openCopiedWorkflow'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useProjectSwitchStore } from '@/platform/workspace/projects/projectSwitchStore'
import {
  clearProjectWorkflowMeta,
  setProjectWorkflowMeta,
} from '@/platform/workspace/projects/projectWorkflowRegistry'
import { projectWorkflowsApi } from '@/platform/workspace/projects/projectWorkflowsApi'
import { useDialogStore } from '@/stores/dialogStore'

const openWorkflowMock = vi.fn()
const loadBlankWorkflowMock = vi.fn()

vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/platform/workspace/api/projectsApi'))
vi.mock(import('@/platform/workspace/projects/projectWorkflowsApi'))
vi.mock(import('@comfyorg/telemetry/reportError'), { spy: true })
vi.mock(import('@/platform/workflow/management/services/workflowService'), () =>
  fromPartial({
    useWorkflowService: () =>
      fromPartial({
        openWorkflow: openWorkflowMock,
        loadBlankWorkflow: loadBlankWorkflowMock,
      }),
  }),
)

const copiedRow: WorkflowResponse = {
  id: 'wf-copy-1',
  name: 'portraits/relight',
  latest_version: 1,
  project_id: 'proj-studio',
  created_at: '2026-01-01T00:00:00Z',
  created_by: 'u-alice',
  updated_at: '2026-01-01T00:00:00Z',
}

async function loadProjects() {
  vi.mocked(projectsApi.list).mockResolvedValueOnce(
    structuredClone(listProjectsByRole.owner),
  )
  await useProjectsStore().load()
}

function mockSwitchToSelectsProject() {
  return vi
    .spyOn(useProjectSwitchStore(), 'switchToOutcome')
    .mockImplementation(async (projectId) => {
      useProjectsStore().select(projectId)
      return 'switched'
    })
}

function registerCopiedWorkflow() {
  const workflowStore = useWorkflowStore()
  const workflow = workflowStore.createNewTemporary('portraits/relight.json')
  setProjectWorkflowMeta(workflow.instanceId, {
    id: copiedRow.id,
    projectId: 'proj-studio',
    latestVersion: 1,
  })
  return workflow
}

beforeEach(() => {
  openWorkflowMock.mockResolvedValue(true)
  vi.mocked(projectWorkflowsApi.list).mockResolvedValue([])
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
    const switchSpy = mockSwitchToSelectsProject()
    const toastId = useToast().success('Copied to Studio')

    const result = await openCopiedWorkflow('proj-studio', copiedRow, toastId)

    expect(result).toBe(true)
    expect(switchSpy).toHaveBeenCalledWith('proj-studio')
    expect(openWorkflowMock).toHaveBeenCalledWith(copied, {
      initiator: 'user',
      isCurrent: expect.any(Function),
    })
    const [{ isCurrent }] = openWorkflowMock.mock.calls[0].slice(1) as [
      { isCurrent: () => boolean },
    ]
    expect(isCurrent()).toBe(true)
    useProjectsStore().select('proj-default')
    expect(isCurrent()).toBe(false)
    expect(useToast().toasts).toEqual([])
  })

  it('does nothing else when the user stays in the unsaved-edits switch dialog', async () => {
    await loadProjects()
    registerCopiedWorkflow()
    const switchSpy = vi
      .spyOn(useProjectSwitchStore(), 'switchToOutcome')
      .mockResolvedValue('stayed')
    const toastId = useToast().success('Copied to Studio')

    const result = await openCopiedWorkflow('proj-studio', copiedRow, toastId)

    expect(result).toBe(false)
    expect(switchSpy).toHaveBeenCalledWith('proj-studio')
    expect(openWorkflowMock).not.toHaveBeenCalled()
    expect(useToast().toasts).toEqual([
      expect.objectContaining({ id: toastId, kind: 'success' }),
    ])
    expect(useTelemetry()!.trackProjectsEvent).toHaveBeenCalledExactlyOnceWith({
      name: 'projects:copy_opened',
      properties: { outcome: 'stayed' },
    })
  })

  it('tracks projects:copy_opened as failed without extra error toasts when the project switch fails', async () => {
    await loadProjects()
    registerCopiedWorkflow()
    loadBlankWorkflowMock.mockResolvedValueOnce(false)
    const toastId = useToast().success('Copied to Studio')

    const result = await openCopiedWorkflow('proj-studio', copiedRow, toastId)

    expect(result).toBe(false)
    expect(openWorkflowMock).not.toHaveBeenCalled()
    expect(useToast().toasts).toEqual([
      expect.objectContaining({ id: toastId, kind: 'success' }),
    ])
    expect(useTelemetry()!.trackProjectsEvent).toHaveBeenCalledWith({
      name: 'projects:copy_opened',
      properties: { outcome: 'failed' },
    })
  })

  it('shows a not-found error toast when the destination project is no longer available', async () => {
    await loadProjects()
    const switchSpy = vi.spyOn(useProjectSwitchStore(), 'switchToOutcome')
    const toastId = useToast().success('Copied to Removed')

    const result = await openCopiedWorkflow('proj-deleted', copiedRow, toastId)

    expect(result).toBe(false)
    expect(switchSpy).not.toHaveBeenCalled()
    expect(openWorkflowMock).not.toHaveBeenCalled()
    expect(useToast().toasts).toEqual([
      expect.objectContaining({ id: toastId, kind: 'success' }),
      expect.objectContaining({
        kind: 'error',
        title: t('projects.errors.notFound'),
      }),
    ])
  })

  it('syncs and opens directly without switching when already in the destination project', async () => {
    await loadProjects()
    useProjectsStore().select('proj-studio')
    const copied = registerCopiedWorkflow()
    const switchSpy = vi.spyOn(useProjectSwitchStore(), 'switchToOutcome')
    const syncSpy = vi
      .spyOn(useWorkflowStore(), 'syncWorkflowsResult')
      .mockResolvedValue(true)
    const toastId = useToast().success('Copied to Studio')

    const result = await openCopiedWorkflow('proj-studio', copiedRow, toastId)

    expect(result).toBe(true)
    expect(switchSpy).not.toHaveBeenCalled()
    expect(syncSpy).toHaveBeenCalledOnce()
    expect(openWorkflowMock).toHaveBeenCalledWith(copied, {
      initiator: 'user',
      isCurrent: expect.any(Function),
    })
    expect(useToast().toasts).toEqual([])
  })

  it('does nothing and keeps the success toast if the user switches projects while syncing', async () => {
    await loadProjects()
    useProjectsStore().select('proj-studio')
    registerCopiedWorkflow()
    vi.spyOn(useWorkflowStore(), 'syncWorkflowsResult').mockImplementation(
      async () => {
        useProjectsStore().select('proj-default')
        return false
      },
    )
    const toastId = useToast().success('Copied to Studio')

    const result = await openCopiedWorkflow('proj-studio', copiedRow, toastId)

    expect(result).toBe(false)
    expect(openWorkflowMock).not.toHaveBeenCalled()
    expect(useToast().toasts).toEqual([
      expect.objectContaining({ id: toastId, kind: 'success' }),
    ])
  })

  it('does nothing and keeps the success toast if the selected project changes during switchTo', async () => {
    await loadProjects()
    registerCopiedWorkflow()
    vi.spyOn(useProjectSwitchStore(), 'switchToOutcome').mockResolvedValue(
      'switched',
    )
    const toastId = useToast().success('Copied to Studio')

    const result = await openCopiedWorkflow('proj-studio', copiedRow, toastId)

    expect(result).toBe(false)
    expect(openWorkflowMock).not.toHaveBeenCalled()
    expect(useToast().toasts).toEqual([
      expect.objectContaining({ id: toastId, kind: 'success' }),
    ])
  })

  it('shows an error toast and keeps the success toast when switchTo throws before selecting the destination', async () => {
    await loadProjects()
    registerCopiedWorkflow()
    vi.spyOn(useProjectSwitchStore(), 'switchToOutcome').mockRejectedValueOnce(
      new Error('Storage quota exceeded'),
    )
    const toastId = useToast().success('Copied to Studio')

    const result = await openCopiedWorkflow('proj-studio', copiedRow, toastId)

    expect(result).toBe(false)
    expect(openWorkflowMock).not.toHaveBeenCalled()
    expect(useToast().toasts).toEqual([
      expect.objectContaining({ id: toastId, kind: 'success' }),
      expect.objectContaining({
        kind: 'error',
        title: 'Storage quota exceeded',
      }),
    ])
  })

  it('stays silent when switchTo throws an AbortError', async () => {
    await loadProjects()
    registerCopiedWorkflow()
    vi.spyOn(useProjectSwitchStore(), 'switchToOutcome').mockRejectedValueOnce(
      new DOMException('Switch aborted', 'AbortError'),
    )
    const toastId = useToast().success('Copied to Studio')

    const result = await openCopiedWorkflow('proj-studio', copiedRow, toastId)

    expect(result).toBe(false)
    expect(openWorkflowMock).not.toHaveBeenCalled()
    expect(useToast().toasts).toEqual([
      expect.objectContaining({ id: toastId, kind: 'success' }),
    ])
  })

  it('opens a default-project copy by its userdata path', async () => {
    await loadProjects()
    useProjectsStore().select('proj-studio')
    const defaultCopy: WorkflowResponse = {
      ...copiedRow,
      id: 'wf-default-copy',
      project_id: undefined,
    }
    const userdataWorkflow = useWorkflowStore().createNewTemporary(
      'portraits/relight.json',
    )
    const switchSpy = mockSwitchToSelectsProject()
    const toastId = useToast().success('Copied to Default')

    const result = await openCopiedWorkflow(
      'proj-default',
      defaultCopy,
      toastId,
    )

    expect(result).toBe(true)
    expect(switchSpy).toHaveBeenCalledWith('proj-default')
    expect(openWorkflowMock).toHaveBeenCalledWith(userdataWorkflow, {
      initiator: 'user',
      isCurrent: expect.any(Function),
    })
    expect(useToast().toasts).toEqual([])
  })

  it('shows an error toast and no dialog without double-reporting when opening fails', async () => {
    await loadProjects()
    registerCopiedWorkflow()
    mockSwitchToSelectsProject()
    openWorkflowMock.mockRejectedValueOnce(
      new WorkspaceApiError('You do not have access to this workflow', 403),
    )
    const showDialogSpy = vi.spyOn(useDialogStore(), 'showDialog')

    const result = await openCopiedWorkflow('proj-studio', copiedRow)

    expect(result).toBe(false)
    expect(useToast().toasts).toEqual([
      expect.objectContaining({
        kind: 'error',
        title: 'You do not have access to this workflow',
      }),
    ])
    expect(reportError).not.toHaveBeenCalled()
    expect(showDialogSpy).not.toHaveBeenCalled()
  })

  it('shows an error toast without calling reportError on unexpected load failure', async () => {
    await loadProjects()
    registerCopiedWorkflow()
    mockSwitchToSelectsProject()
    openWorkflowMock.mockRejectedValueOnce(new Error('Network Error'))

    const result = await openCopiedWorkflow('proj-studio', copiedRow)

    expect(result).toBe(false)
    expect(reportError).not.toHaveBeenCalled()
    expect(useToast().toasts).toEqual([
      expect.objectContaining({
        kind: 'error',
        title: 'Network Error',
      }),
    ])
  })

  it('shows an error toast when the copied workflow is not present after syncing', async () => {
    await loadProjects()
    mockSwitchToSelectsProject()

    const result = await openCopiedWorkflow('proj-studio', copiedRow)

    expect(result).toBe(false)
    expect(useToast().toasts).toEqual([
      expect.objectContaining({ kind: 'error' }),
    ])
    expect(useTelemetry()!.trackProjectsEvent).toHaveBeenCalledExactlyOnceWith({
      name: 'projects:copy_opened',
      properties: { outcome: 'not_found' },
    })
  })

  it('tracks projects:copy_opened as failed when syncing the destination workflow list fails', async () => {
    await loadProjects()
    useProjectsStore().select('proj-studio')
    vi.mocked(projectWorkflowsApi.list).mockRejectedValue(
      new WorkspaceApiError('Internal Server Error', 500),
    )
    const toastId = useToast().success('Copied to Studio')

    const result = await openCopiedWorkflow('proj-studio', copiedRow, toastId)

    expect(result).toBe(false)
    expect(openWorkflowMock).not.toHaveBeenCalled()
    expect(useTelemetry()!.trackProjectsEvent).toHaveBeenCalledExactlyOnceWith({
      name: 'projects:copy_opened',
      properties: { outcome: 'failed' },
    })
  })

  it('tracks projects:copy_opened as failed when the destination workflow list returns 401', async () => {
    await loadProjects()
    useProjectsStore().select('proj-studio')
    vi.mocked(projectWorkflowsApi.list).mockRejectedValue(
      new UnauthorizedError('Unauthorized'),
    )
    const toastId = useToast().success('Copied to Studio')

    const result = await openCopiedWorkflow('proj-studio', copiedRow, toastId)

    expect(result).toBe(false)
    expect(openWorkflowMock).not.toHaveBeenCalled()
    expect(useTelemetry()!.trackProjectsEvent).toHaveBeenCalledExactlyOnceWith({
      name: 'projects:copy_opened',
      properties: { outcome: 'failed' },
    })
  })

  it('syncs only once and tracks failed when the already-selected destination list returns 403', async () => {
    await loadProjects()
    useProjectsStore().select('proj-studio')
    const syncSpy = vi.spyOn(useWorkflowStore(), 'syncWorkflowsResult')
    vi.mocked(projectWorkflowsApi.list).mockRejectedValue(
      new WorkspaceApiError('Forbidden', 403, 'permission_denied'),
    )
    const toastId = useToast().success('Copied to Studio')

    const result = await openCopiedWorkflow('proj-studio', copiedRow, toastId)

    expect(result).toBe(false)
    expect(syncSpy).toHaveBeenCalledOnce()
    expect(openWorkflowMock).not.toHaveBeenCalled()
    expect(useTelemetry()!.trackProjectsEvent).toHaveBeenCalledExactlyOnceWith({
      name: 'projects:copy_opened',
      properties: { outcome: 'failed' },
    })
  })

  it('opens the copy when it appears after openCopiedWorkflow syncs the destination list', async () => {
    await loadProjects()
    mockSwitchToSelectsProject()
    vi.mocked(projectWorkflowsApi.list).mockResolvedValueOnce([copiedRow])
    const toastId = useToast().success('Copied to Studio')

    const result = await openCopiedWorkflow('proj-studio', copiedRow, toastId)

    expect(result).toBe(true)
    expect(openWorkflowMock).toHaveBeenCalledOnce()
    expect(useTelemetry()!.trackProjectsEvent).toHaveBeenCalledExactlyOnceWith({
      name: 'projects:copy_opened',
      properties: { outcome: 'opened' },
    })
  })

  it('still opens an already-cached copy when a list refresh fails and tracks opened', async () => {
    await loadProjects()
    useProjectsStore().select('proj-studio')
    const copied = registerCopiedWorkflow()
    vi.mocked(projectWorkflowsApi.list).mockRejectedValueOnce(
      new WorkspaceApiError('Internal Server Error', 500),
    )
    const toastId = useToast().success('Copied to Studio')

    const result = await openCopiedWorkflow('proj-studio', copiedRow, toastId)

    expect(result).toBe(true)
    expect(openWorkflowMock).toHaveBeenCalledWith(copied, {
      initiator: 'user',
      isCurrent: expect.any(Function),
    })
    expect(useTelemetry()!.trackProjectsEvent).toHaveBeenCalledExactlyOnceWith({
      name: 'projects:copy_opened',
      properties: { outcome: 'opened' },
    })
  })

  it('does not open a different workflow occupying the same path in a non-default project', async () => {
    await loadProjects()
    const workflowStore = useWorkflowStore()
    const samePathDifferentId = workflowStore.createNewTemporary(
      'portraits/relight.json',
    )
    setProjectWorkflowMeta(samePathDifferentId.instanceId, {
      id: 'wf-different-id',
      projectId: 'proj-studio',
      latestVersion: 1,
    })
    mockSwitchToSelectsProject()
    const toastId = useToast().success('Copied to Studio')

    const result = await openCopiedWorkflow('proj-studio', copiedRow, toastId)

    expect(result).toBe(false)
    expect(openWorkflowMock).not.toHaveBeenCalled()
    expect(useToast().toasts).toEqual([
      expect.objectContaining({ id: toastId, kind: 'success' }),
      expect.objectContaining({ kind: 'error' }),
    ])
  })

  it('does nothing when Projects is unavailable', async () => {
    const switchSpy = vi.spyOn(useProjectSwitchStore(), 'switchToOutcome')

    const result = await openCopiedWorkflow('proj-studio', copiedRow)

    expect(result).toBe(false)
    expect(switchSpy).not.toHaveBeenCalled()
    expect(openWorkflowMock).not.toHaveBeenCalled()
  })
})
