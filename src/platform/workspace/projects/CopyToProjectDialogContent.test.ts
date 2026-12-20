import type { WorkflowResponse } from '@comfyorg/ingest-types'
import { reportError } from '@comfyorg/telemetry/reportError'
import userEvent from '@testing-library/user-event'
import { useTelemetry } from '@comfyorg/telemetry'
import { render, screen, waitFor } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import CopyToProjectDialogContent from '@/platform/workspace/projects/CopyToProjectDialogContent.vue'
import { openCopiedWorkflow } from '@/platform/workspace/projects/openCopiedWorkflow'
import { COPY_TO_PROJECT_DIALOG_KEY } from '@/platform/workspace/projects/projectDialogKeys'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { projectWorkflowsApi } from '@/platform/workspace/projects/projectWorkflowsApi'
import { workflowCopyApi } from '@/platform/workspace/projects/workflowCopyApi'
import { useDialogStore } from '@/stores/dialogStore'

vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/platform/workspace/api/projectsApi'))
vi.mock(import('@comfyorg/telemetry/reportError'), { spy: true })
vi.mock(import('@/platform/workspace/projects/projectWorkflowsApi'), {
  spy: true,
})
vi.mock(import('@/platform/workspace/projects/openCopiedWorkflow'), () => ({
  openCopiedWorkflow: vi.fn(),
}))
vi.mock(import('@/platform/workspace/projects/workflowCopyApi'), () => ({
  workflowCopyApi: { findMirror: vi.fn(), fork: vi.fn() },
}))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: {} },
  missingWarn: false,
  fallbackWarn: false,
})

const mirror: WorkflowResponse = {
  id: 'wf-1',
  name: 'portraits/relight',
  latest_version: 3,
  created_at: '2026-01-01T00:00:00Z',
  created_by: 'u-alice',
  updated_at: '2026-01-01T00:00:00Z',
}

async function renderDialog(list = listProjectsByRole.owner) {
  vi.mocked(projectsApi.list).mockResolvedValueOnce(structuredClone(list))
  await useProjectsStore().load()
  const user = userEvent.setup()
  render(CopyToProjectDialogContent, {
    props: { workflowName: 'relight', mirrorName: 'portraits/relight' },
    global: { plugins: [i18n] },
  })
  return { user }
}

function copyButton() {
  return screen.getByRole('button', { name: 'g.copy' })
}

beforeEach(() => {
  vi.mocked(useDialogStore().closeDialog).mockImplementation(() => {})
  vi.mocked(openCopiedWorkflow).mockResolvedValue(true)
  vi.mocked(workflowCopyApi.findMirror).mockResolvedValue(mirror)
  vi.mocked(workflowCopyApi.fork).mockResolvedValue({ ...mirror, id: 'wf-2' })
})

describe('CopyToProjectDialogContent', () => {
  it('preselects the only destination and copies the mirrored row into it', async () => {
    const { user } = await renderDialog()

    expect(copyButton()).toBeEnabled()
    expect(screen.getByText('projects.copy.intro')).toBeVisible()
    expect(screen.getByText('projects.copy.notCopiedHeading')).toBeVisible()
    await user.click(copyButton())

    await waitFor(() =>
      expect(workflowCopyApi.fork).toHaveBeenCalledWith(mirror, 'proj-studio'),
    )
    expect(workflowCopyApi.findMirror).toHaveBeenCalledWith('portraits/relight')
    expect(useToast().toasts).toEqual([
      expect.objectContaining({
        title: 'projects.copy.copied',
        description: 'projects.copy.copiedDescription',
        actions: [
          expect.objectContaining({
            label: 'projects.copy.openCopy',
            onClick: expect.any(Function),
          }),
        ],
      }),
    ])
    expect(useProjectsStore().selectedProject?.id).toBe('proj-default')
    expect(openCopiedWorkflow).not.toHaveBeenCalled()
    expect(useDialogStore().closeDialog).toHaveBeenCalledWith({
      key: 'copy-to-project',
    })
  })

  it('opens the copied workflow in the destination project when the toast action is clicked', async () => {
    const { user } = await renderDialog()

    await user.click(copyButton())

    await waitFor(() => expect(useToast().toasts).toHaveLength(1))
    const [copiedToast] = useToast().toasts
    expect(openCopiedWorkflow).not.toHaveBeenCalled()

    copiedToast.actions[0].onClick()

    await waitFor(() =>
      expect(openCopiedWorkflow).toHaveBeenCalledWith(
        'proj-studio',
        { ...mirror, id: 'wf-2' },
        copiedToast.id,
      ),
    )
  })

  it('offers nothing and cannot copy without a project to add workflows to', async () => {
    await renderDialog(listProjectsByRole.runner)

    expect(copyButton()).toBeDisabled()
    expect(screen.getByText('projects.copy.noProjectsMessage')).toBeVisible()
    expect(screen.queryByText('projects.copy.intro')).not.toBeInTheDocument()
    expect(
      screen.queryByText('projects.copy.notCopiedHeading'),
    ).not.toBeInTheDocument()
  })

  it('does not fork when the file has no mirrored row', async () => {
    vi.mocked(workflowCopyApi.findMirror).mockResolvedValueOnce(undefined)
    const { user } = await renderDialog()

    await user.click(copyButton())

    await waitFor(() =>
      expect(useToast().toasts).toEqual([
        expect.objectContaining({ title: 'projects.copy.notSynced' }),
      ]),
    )
    expect(workflowCopyApi.fork).not.toHaveBeenCalled()
    expect(useDialogStore().closeDialog).not.toHaveBeenCalled()
  })

  it('stays open with the error when the copy is refused', async () => {
    vi.mocked(workflowCopyApi.fork).mockRejectedValueOnce(
      new WorkspaceApiError('You do not have access to this workflow', 403),
    )
    const { user } = await renderDialog()

    await user.click(copyButton())

    await waitFor(() =>
      expect(useToast().toasts).toEqual([
        expect.objectContaining({
          title: 'You do not have access to this workflow',
        }),
      ]),
    )
    expect(useDialogStore().closeDialog).not.toHaveBeenCalled()
    expect(copyButton()).toBeEnabled()
    expect(reportError).not.toHaveBeenCalled()
  })

  it('reports an unexpected failure and still shows the error', async () => {
    const failure = new Error('Network Error')
    vi.mocked(workflowCopyApi.fork).mockRejectedValueOnce(failure)
    const { user } = await renderDialog()

    await user.click(copyButton())

    await waitFor(() =>
      expect(reportError).toHaveBeenCalledWith(failure, {
        errorType: 'failure_copying_workflow',
        surface: 'workspace',
      }),
    )
    expect(useToast().toasts).toEqual([
      expect.objectContaining({ title: 'Network Error' }),
    ])
  })

  it('forks the project workflow id directly without calling findMirror when sourceWorkflow is provided', async () => {
    vi.mocked(projectsApi.list).mockResolvedValueOnce(
      structuredClone(listProjectsByRole.owner),
    )
    await useProjectsStore().load()
    vi.mocked(projectWorkflowsApi.fork).mockResolvedValueOnce({
      ...mirror,
      id: 'wf-studio-copy',
      project_id: 'proj-studio',
    })
    const user = userEvent.setup()
    render(CopyToProjectDialogContent, {
      props: {
        workflowName: 'foo',
        mirrorName: 'foo',
        sourceWorkflow: { id: 'wf-studio-foo', latestVersion: 4 },
      },
      global: { plugins: [i18n] },
    })

    await user.click(copyButton())

    await waitFor(() =>
      expect(projectWorkflowsApi.fork).toHaveBeenCalledWith(
        'wf-studio-foo',
        { source_version: 4 },
        'proj-studio',
      ),
    )
    expect(workflowCopyApi.findMirror).not.toHaveBeenCalled()
    expect(workflowCopyApi.fork).not.toHaveBeenCalled()
  })

  it('refreshes the workflow list after copying into the currently selected project', async () => {
    vi.mocked(projectsApi.list).mockResolvedValueOnce(
      structuredClone(listProjectsByRole.owner),
    )
    const projectsStore = useProjectsStore()
    await projectsStore.load()
    projectsStore.select('proj-studio')
    const syncSpy = vi
      .spyOn(useWorkflowStore(), 'syncWorkflows')
      .mockResolvedValue(undefined)
    vi.mocked(projectWorkflowsApi.fork).mockResolvedValueOnce({
      ...mirror,
      id: 'wf-studio-copy',
      project_id: 'proj-studio',
    })
    try {
      const user = userEvent.setup()
      render(CopyToProjectDialogContent, {
        props: {
          workflowName: 'foo',
          mirrorName: 'foo',
          sourceWorkflow: { id: 'wf-studio-foo', latestVersion: 4 },
        },
        global: { plugins: [i18n] },
      })

      await user.click(copyButton())

      await waitFor(() => expect(syncSpy).toHaveBeenCalledOnce())
    } finally {
      setSelectedProjectId(undefined)
    }
  })

  it('closes the dialog, reports the error, and avoids a failed toast or event when a post-copy step throws', async () => {
    vi.mocked(projectsApi.list).mockResolvedValueOnce(
      structuredClone(listProjectsByRole.owner),
    )
    const projectsStore = useProjectsStore()
    await projectsStore.load()
    projectsStore.select('proj-studio')
    vi.spyOn(useWorkflowStore(), 'syncWorkflows').mockResolvedValue(undefined)
    const toastError = new Error('toast failed')
    vi.spyOn(useToast(), 'success').mockImplementationOnce(() => {
      throw toastError
    })
    const closeSpy = vi.spyOn(useDialogStore(), 'closeDialog')
    vi.mocked(projectWorkflowsApi.fork).mockResolvedValueOnce({
      ...mirror,
      id: 'wf-studio-copy',
      project_id: 'proj-studio',
    })
    try {
      const user = userEvent.setup()
      render(CopyToProjectDialogContent, {
        props: {
          workflowName: 'foo',
          mirrorName: 'foo',
          sourceWorkflow: { id: 'wf-studio-foo', latestVersion: 4 },
        },
        global: { plugins: [i18n] },
      })

      await user.click(copyButton())

      await waitFor(() =>
        expect(closeSpy).toHaveBeenCalledWith({
          key: COPY_TO_PROJECT_DIALOG_KEY,
        }),
      )
      expect(useToast().toasts).toEqual([])
      expect(reportError).toHaveBeenCalledExactlyOnceWith(toastError, {
        errorType: 'failure_copying_workflow',
        surface: 'workspace',
      })
      expect(
        useTelemetry()!.trackProjectsEvent,
      ).toHaveBeenCalledExactlyOnceWith({
        name: 'projects:workflow_copied',
        properties: {
          outcome: 'succeeded',
          destination_is_default: false,
        },
      })
    } finally {
      setSelectedProjectId(undefined)
    }
  })
})
