import type {
  WorkflowResponse,
  WorkflowVersionContentResponse,
  WorkflowVersionResponse,
} from '@comfyorg/ingest-types'
import { useTelemetry } from '@comfyorg/telemetry'
import userEvent from '@testing-library/user-event'
import { render, screen, waitFor, within } from '@testing-library/vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import GlobalDialog from '@/components/dialog/GlobalDialog.vue'
import enMessages from '@/locales/en/main.json'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useWorkflowService } from '@/platform/workflow/management/services/workflowService'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import {
  clearProjectWorkflowMeta,
  getDeleteRestorableRevision,
} from '@/platform/workspace/projects/projectWorkflowRegistry'
import { projectWorkflowsApi } from '@/platform/workspace/projects/projectWorkflowsApi'
import { api } from '@/scripts/api'
import { ChangeTracker } from '@/scripts/changeTracker'

vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/scripts/api'))
vi.mock(import('@/platform/workspace/api/projectsApi'))
vi.mock(import('@/platform/workspace/projects/projectWorkflowsApi'), {
  spy: true,
})

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: enMessages },
  missingWarn: false,
  fallbackWarn: false,
})

function row(
  id: string,
  name: string,
  deleteRestorable?: boolean,
): WorkflowResponse {
  return {
    id,
    name,
    latest_version: 1,
    project_id: 'proj-studio',
    created_at: '2026-01-01T00:00:00Z',
    created_by: 'u-alice',
    updated_at: '2026-01-01T00:00:00Z',
    ...(deleteRestorable !== undefined
      ? { delete_restorable: deleteRestorable }
      : {}),
  }
}

async function enableProjectsAndSelect(projectId?: string) {
  vi.mocked(projectsApi.list).mockResolvedValueOnce(
    structuredClone(listProjectsByRole.owner),
  )
  const projectsStore = useProjectsStore()
  await projectsStore.load()
  if (projectId) projectsStore.select(projectId)
}

function mountDialogHost() {
  return render(GlobalDialog, {
    global: { plugins: [i18n] },
  })
}

beforeEach(() => {
  clearProjectWorkflowMeta()
  setSelectedProjectId(undefined)
  useWorkflowStore().provideChangeTracker(ChangeTracker)
  useSettingStore().settingValues['Comfy.Workflow.ConfirmDelete'] = true
  vi.mocked(api.listUserDataFullInfo).mockResolvedValue([])
  vi.mocked(api.getUserData).mockResolvedValue(
    new Response(null, { status: 404 }),
  )
  vi.mocked(api.deleteUserData).mockResolvedValue(
    new Response(null, { status: 204 }),
  )
  vi.mocked(projectWorkflowsApi.list).mockResolvedValue([])
  vi.mocked(projectWorkflowsApi.remove).mockResolvedValue(undefined)
})

afterEach(() => {
  clearProjectWorkflowMeta()
  setSelectedProjectId(undefined)
})

describe('project workflow delete confirmation dialog', () => {
  it('shows the 30-day restore confirm dialog with workflow name when delete_restorable is true', async () => {
    const user = userEvent.setup()
    mountDialogHost()
    await enableProjectsAndSelect('proj-studio')
    vi.mocked(projectWorkflowsApi.list).mockResolvedValueOnce([
      row('wf-hero', 'hero-banner', true),
    ])

    const workflowStore = useWorkflowStore()
    await workflowStore.syncWorkflows()
    const workflow = workflowStore.persistedWorkflows[0]

    const cancelPromise = useWorkflowService().deleteWorkflow(workflow)
    const dialog = await screen.findByRole('dialog', {
      name: 'Delete workflow?',
    })

    expect(
      within(dialog).getByText(
        'Are you sure you want to delete this workflow?',
      ),
    ).toBeInTheDocument()
    expect(within(dialog).getByRole('listitem')).toHaveTextContent(
      'hero-banner',
    )
    expect(
      within(dialog).getByText(
        "You can contact support to restore it within 30 days. After that, it's permanently deleted.",
      ),
    ).toBeInTheDocument()
    expect(
      within(dialog).getByRole('button', { name: 'Cancel' }),
    ).toBeInTheDocument()
    expect(
      within(dialog).getByRole('button', { name: 'Delete workflow' }),
    ).toBeInTheDocument()
    expect(
      within(dialog).getByRole('button', { name: 'Close' }),
    ).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(await cancelPromise).toBe(false)
    expect(projectWorkflowsApi.remove).not.toHaveBeenCalled()

    const closePromise = useWorkflowService().deleteWorkflow(workflow)
    const dialogForClose = await screen.findByRole('dialog', {
      name: 'Delete workflow?',
    })
    await user.click(
      within(dialogForClose).getByRole('button', { name: 'Close' }),
    )
    expect(await closePromise).toBe(false)
    expect(projectWorkflowsApi.remove).not.toHaveBeenCalled()

    const confirmPromise = useWorkflowService().deleteWorkflow(workflow)
    const dialogForConfirm = await screen.findByRole('dialog', {
      name: 'Delete workflow?',
    })
    await user.click(
      within(dialogForConfirm).getByRole('button', { name: 'Delete workflow' }),
    )
    expect(await confirmPromise).toBe(true)
    expect(projectWorkflowsApi.remove).toHaveBeenCalledWith('wf-hero')
    expect(useTelemetry()!.trackProjectsEvent).toHaveBeenCalledExactlyOnceWith({
      name: 'projects:workflow_deleted',
      properties: { restorable: true },
    })
  })

  it('omits the 30-day restore line when delete_restorable is false', async () => {
    const user = userEvent.setup()
    mountDialogHost()
    await enableProjectsAndSelect('proj-studio')
    vi.mocked(projectWorkflowsApi.list).mockResolvedValueOnce([
      row('wf-own', 'own-banner', false),
    ])

    const workflowStore = useWorkflowStore()
    await workflowStore.syncWorkflows()
    const workflow = workflowStore.persistedWorkflows[0]

    const confirmPromise = useWorkflowService().deleteWorkflow(workflow)
    const dialog = await screen.findByRole('dialog', {
      name: 'Delete workflow?',
    })

    expect(
      within(dialog).getByText(
        'Are you sure you want to delete this workflow?',
      ),
    ).toBeInTheDocument()
    expect(within(dialog).getByRole('listitem')).toHaveTextContent('own-banner')
    expect(
      within(dialog).queryByText(/restore it within 30 days/i),
    ).not.toBeInTheDocument()
    expect(
      within(dialog).getByRole('button', { name: 'Cancel' }),
    ).toBeInTheDocument()
    expect(
      within(dialog).getByRole('button', { name: 'Delete workflow' }),
    ).toBeInTheDocument()

    await user.click(
      within(dialog).getByRole('button', { name: 'Delete workflow' }),
    )
    expect(await confirmPromise).toBe(true)
    expect(projectWorkflowsApi.remove).toHaveBeenCalledWith('wf-own')
    expect(useTelemetry()!.trackProjectsEvent).toHaveBeenCalledExactlyOnceWith({
      name: 'projects:workflow_deleted',
      properties: { restorable: false },
    })
  })

  it('omits the 30-day restore line when delete_restorable is absent', async () => {
    const user = userEvent.setup()
    mountDialogHost()
    await enableProjectsAndSelect('proj-studio')
    vi.mocked(projectWorkflowsApi.list).mockResolvedValueOnce([
      row('wf-unknown', 'mystery-banner'),
    ])

    const workflowStore = useWorkflowStore()
    await workflowStore.syncWorkflows()
    const workflow = workflowStore.persistedWorkflows[0]

    const cancelPromise = useWorkflowService().deleteWorkflow(workflow)
    const dialog = await screen.findByRole('dialog', {
      name: 'Delete workflow?',
    })

    expect(
      within(dialog).getByText(
        'Are you sure you want to delete this workflow?',
      ),
    ).toBeInTheDocument()
    expect(within(dialog).getByRole('listitem')).toHaveTextContent(
      'mystery-banner',
    )
    expect(
      within(dialog).queryByText(/restore it within 30 days/i),
    ).not.toBeInTheDocument()
    expect(
      within(dialog).getByRole('button', { name: 'Delete workflow' }),
    ).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(await cancelPromise).toBe(false)
    expect(projectWorkflowsApi.remove).not.toHaveBeenCalled()
  })

  it('omits the 30-day restore line when a rename response omits delete_restorable', async () => {
    const user = userEvent.setup()
    mountDialogHost()
    await enableProjectsAndSelect('proj-studio')
    vi.mocked(projectWorkflowsApi.list).mockResolvedValueOnce([
      row('wf-hero', 'hero-banner', true),
    ])
    vi.mocked(projectWorkflowsApi.rename).mockResolvedValueOnce(
      row('wf-hero', 'renamed-banner'),
    )

    const workflowStore = useWorkflowStore()
    await workflowStore.syncWorkflows()
    const workflow = workflowStore.persistedWorkflows[0]
    await workflowStore.renameWorkflow(
      workflow,
      'workflows/renamed-banner.json',
    )

    const cancelPromise = useWorkflowService().deleteWorkflow(workflow)
    const dialog = await screen.findByRole('dialog', {
      name: 'Delete workflow?',
    })

    expect(within(dialog).getByRole('listitem')).toHaveTextContent(
      'renamed-banner',
    )
    expect(
      within(dialog).queryByText(/restore it within 30 days/i),
    ).not.toBeInTheDocument()
    expect(
      within(dialog).getByRole('button', { name: 'Delete workflow' }),
    ).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(await cancelPromise).toBe(false)
    expect(projectWorkflowsApi.remove).not.toHaveBeenCalled()
  })

  it('keeps delete_restorable cleared when a pending load finishes after a rename clears it', async () => {
    const user = userEvent.setup()
    mountDialogHost()
    await enableProjectsAndSelect('proj-studio')
    vi.mocked(projectWorkflowsApi.list).mockResolvedValueOnce([
      row('wf-hero', 'hero-banner', true),
    ])
    let resolveGet!: (value: WorkflowResponse) => void
    vi.mocked(projectWorkflowsApi.get).mockReturnValueOnce(
      new Promise<WorkflowResponse>((resolve) => {
        resolveGet = resolve
      }),
    )
    const contentResponse: WorkflowVersionContentResponse = {
      id: 'ver-1',
      version: 1,
      created_at: '2026-01-01T00:00:00Z',
      created_by: 'u-alice',
      workflow_json: {
        id: '11111111-1111-4111-8111-111111111111',
        revision: 0,
        last_node_id: 0,
        last_link_id: 0,
        nodes: [],
        links: [],
        groups: [],
        config: {},
        extra: {},
        version: 0.4,
      },
    }
    vi.mocked(projectWorkflowsApi.getContent).mockResolvedValueOnce(
      contentResponse,
    )
    vi.mocked(projectWorkflowsApi.rename).mockResolvedValueOnce(
      row('wf-hero', 'renamed-banner'),
    )

    const workflowStore = useWorkflowStore()
    await workflowStore.syncWorkflows()
    const workflow = workflowStore.persistedWorkflows[0]

    const loadPromise = workflow.load()
    await workflowStore.renameWorkflow(
      workflow,
      'workflows/renamed-banner.json',
    )
    resolveGet(row('wf-hero', 'hero-banner', true))
    await loadPromise

    const cancelPromise = useWorkflowService().deleteWorkflow(workflow)
    const dialog = await screen.findByRole('dialog', {
      name: 'Delete workflow?',
    })

    expect(
      within(dialog).queryByText(/restore it within 30 days/i),
    ).not.toBeInTheDocument()
    expect(
      within(dialog).getByRole('button', { name: 'Delete workflow' }),
    ).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(await cancelPromise).toBe(false)
    expect(projectWorkflowsApi.remove).not.toHaveBeenCalled()
  })

  it('keeps delete_restorable cleared when a pending save finishes after a sync clears it', async () => {
    const user = userEvent.setup()
    mountDialogHost()
    await enableProjectsAndSelect('proj-studio')
    vi.mocked(projectWorkflowsApi.list).mockResolvedValueOnce([
      row('wf-hero', 'hero-banner', true),
    ])
    const contentResponse: WorkflowVersionContentResponse = {
      id: 'ver-1',
      version: 1,
      created_at: '2026-01-01T00:00:00Z',
      created_by: 'u-alice',
      workflow_json: {
        id: '11111111-1111-4111-8111-111111111111',
        revision: 0,
        last_node_id: 0,
        last_link_id: 0,
        nodes: [],
        links: [],
        groups: [],
        config: {},
        extra: {},
        version: 0.4,
      },
    }
    vi.mocked(projectWorkflowsApi.get).mockResolvedValueOnce(
      row('wf-hero', 'hero-banner', true),
    )
    vi.mocked(projectWorkflowsApi.getContent).mockResolvedValueOnce(
      contentResponse,
    )
    let resolveSave!: (value: WorkflowVersionResponse) => void
    vi.mocked(projectWorkflowsApi.saveVersion).mockReturnValueOnce(
      new Promise<WorkflowVersionResponse>((resolve) => {
        resolveSave = resolve
      }),
    )
    vi.mocked(projectWorkflowsApi.list).mockResolvedValueOnce([
      row('wf-hero', 'hero-banner', false),
    ])

    const workflowStore = useWorkflowStore()
    await workflowStore.syncWorkflows()
    const workflow = workflowStore.persistedWorkflows[0]
    await workflow.load()

    const savePromise = workflow.save()
    await workflowStore.syncWorkflows()
    resolveSave({
      id: 'ver-2',
      version: 2,
      latest_version: 2,
      created_at: '2026-01-02T00:00:00Z',
      created_by: 'u-alice',
    })
    await savePromise

    const cancelPromise = useWorkflowService().deleteWorkflow(workflow)
    const dialog = await screen.findByRole('dialog', {
      name: 'Delete workflow?',
    })

    expect(
      within(dialog).queryByText(/restore it within 30 days/i),
    ).not.toBeInTheDocument()
    expect(
      within(dialog).getByRole('button', { name: 'Delete workflow' }),
    ).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(await cancelPromise).toBe(false)
    expect(projectWorkflowsApi.remove).not.toHaveBeenCalled()
  })

  it('applies delete_restorable from GET when a pending save finishes during the load', async () => {
    const user = userEvent.setup()
    mountDialogHost()
    await enableProjectsAndSelect('proj-studio')
    vi.mocked(projectWorkflowsApi.list).mockResolvedValueOnce([
      row('wf-hero', 'hero-banner', true),
    ])
    const contentResponse: WorkflowVersionContentResponse = {
      id: 'ver-1',
      version: 1,
      created_at: '2026-01-01T00:00:00Z',
      created_by: 'u-alice',
      workflow_json: {
        id: '11111111-1111-4111-8111-111111111111',
        revision: 0,
        last_node_id: 0,
        last_link_id: 0,
        nodes: [],
        links: [],
        groups: [],
        config: {},
        extra: {},
        version: 0.4,
      },
    }
    vi.mocked(projectWorkflowsApi.get).mockResolvedValueOnce(
      row('wf-hero', 'hero-banner', true),
    )
    vi.mocked(projectWorkflowsApi.getContent).mockResolvedValueOnce(
      contentResponse,
    )
    let resolveSave!: (value: WorkflowVersionResponse) => void
    vi.mocked(projectWorkflowsApi.saveVersion).mockReturnValueOnce(
      new Promise<WorkflowVersionResponse>((resolve) => {
        resolveSave = resolve
      }),
    )
    let resolveReloadGet!: (value: WorkflowResponse) => void
    vi.mocked(projectWorkflowsApi.get).mockReturnValueOnce(
      new Promise<WorkflowResponse>((resolve) => {
        resolveReloadGet = resolve
      }),
    )
    vi.mocked(projectWorkflowsApi.getContent).mockResolvedValueOnce(
      contentResponse,
    )

    const workflowStore = useWorkflowStore()
    await workflowStore.syncWorkflows()
    const workflow = workflowStore.persistedWorkflows[0]
    await workflow.load()

    const savePromise = workflow.save()
    await workflowStore.closeWorkflow(workflow)
    const reloadPromise = workflow.load()

    resolveSave({
      id: 'ver-2',
      version: 2,
      latest_version: 2,
      created_at: '2026-01-02T00:00:00Z',
      created_by: 'u-alice',
    })
    await savePromise

    resolveReloadGet(row('wf-hero', 'hero-banner', false))
    await reloadPromise

    const cancelPromise = useWorkflowService().deleteWorkflow(workflow)
    const dialog = await screen.findByRole('dialog', {
      name: 'Delete workflow?',
    })

    expect(
      within(dialog).queryByText(/restore it within 30 days/i),
    ).not.toBeInTheDocument()
    expect(
      within(dialog).getByRole('button', { name: 'Delete workflow' }),
    ).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(await cancelPromise).toBe(false)
    expect(projectWorkflowsApi.remove).not.toHaveBeenCalled()
  })

  it('clears the delete_restorable revision entry when a project workflow is deleted or pruned', async () => {
    await enableProjectsAndSelect('proj-studio')
    vi.mocked(projectWorkflowsApi.list).mockResolvedValueOnce([
      row('wf-delete', 'to-delete', true),
      row('wf-prune', 'to-prune', true),
    ])

    const workflowStore = useWorkflowStore()
    await workflowStore.syncWorkflows()
    const [toDelete, toPrune] = workflowStore.persistedWorkflows

    expect(getDeleteRestorableRevision(toDelete.instanceId)).toBeGreaterThan(0)
    expect(getDeleteRestorableRevision(toPrune.instanceId)).toBeGreaterThan(0)

    await workflowStore.deleteWorkflow(toDelete)
    expect(getDeleteRestorableRevision(toDelete.instanceId)).toBe(0)

    vi.mocked(projectWorkflowsApi.list).mockResolvedValueOnce([])
    await workflowStore.syncWorkflows()
    expect(getDeleteRestorableRevision(toPrune.instanceId)).toBe(0)
  })

  it('keeps the existing delete confirm dialog in the default project', async () => {
    const user = userEvent.setup()
    mountDialogHost()
    await enableProjectsAndSelect()
    vi.mocked(api.listUserDataFullInfo).mockResolvedValueOnce([
      { path: 'default-flow.json', modified: 1000, size: 42 },
    ])

    const workflowStore = useWorkflowStore()
    await workflowStore.syncWorkflows()
    const workflow = workflowStore.persistedWorkflows[0]

    const deletePromise = useWorkflowService().deleteWorkflow(workflow)
    const dialog = await screen.findByRole('dialog', {
      name: 'Delete workflow?',
    })

    expect(
      within(dialog).getByText('workflows/default-flow.json'),
    ).toBeInTheDocument()
    expect(
      within(dialog).queryByText(/restore it within 30 days/i),
    ).not.toBeInTheDocument()
    expect(
      within(dialog).queryByRole('button', { name: 'Delete workflow' }),
    ).not.toBeInTheDocument()
    expect(
      within(dialog).getByRole('button', { name: 'Delete' }),
    ).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(await deletePromise).toBe(false)
    expect(api.deleteUserData).not.toHaveBeenCalled()
  })

  it('keeps the existing delete confirm dialog when Projects is off', async () => {
    const user = userEvent.setup()
    mountDialogHost()
    vi.mocked(api.listUserDataFullInfo).mockResolvedValueOnce([
      { path: 'legacy-flow.json', modified: 1000, size: 42 },
    ])

    const workflowStore = useWorkflowStore()
    await workflowStore.syncWorkflows()
    const workflow = workflowStore.persistedWorkflows[0]

    expect(useProjectsStore().available).toBe(false)

    const deletePromise = useWorkflowService().deleteWorkflow(workflow)
    const dialog = await screen.findByRole('dialog', {
      name: 'Delete workflow?',
    })

    expect(
      within(dialog).getByText('workflows/legacy-flow.json'),
    ).toBeInTheDocument()
    expect(
      within(dialog).queryByText(/restore it within 30 days/i),
    ).not.toBeInTheDocument()
    expect(
      within(dialog).queryByRole('button', { name: 'Delete workflow' }),
    ).not.toBeInTheDocument()
    expect(
      within(dialog).getByRole('button', { name: 'Delete' }),
    ).toBeInTheDocument()

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(await deletePromise).toBe(false)
    expect(api.deleteUserData).not.toHaveBeenCalled()
    expect(useTelemetry()!.trackProjectsEvent).not.toHaveBeenCalled()
  })

  it('does not track projects:workflow_deleted for silent deletes', async () => {
    await enableProjectsAndSelect('proj-studio')
    vi.mocked(projectWorkflowsApi.list).mockResolvedValueOnce([
      row('wf-overwrite', 'overwrite-banner', true),
    ])

    const workflowStore = useWorkflowStore()
    await workflowStore.syncWorkflows()
    const workflow = workflowStore.persistedWorkflows[0]

    expect(await useWorkflowService().deleteWorkflow(workflow, true)).toBe(true)
    expect(projectWorkflowsApi.remove).toHaveBeenCalledWith('wf-overwrite')
    expect(useTelemetry()!.trackProjectsEvent).not.toHaveBeenCalled()
  })
})
