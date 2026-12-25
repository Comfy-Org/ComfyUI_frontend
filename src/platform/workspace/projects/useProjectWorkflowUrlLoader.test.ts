import type { ListProjectsResponse } from '@comfyorg/ingest-types'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createMemoryHistory,
  createRouter,
  useRoute,
  useRouter,
} from 'vue-router'

import { useToast } from '@/components/ui/toast/toastStore'
import { t } from '@/i18n'
import { PRESERVED_QUERY_DEFINITIONS } from '@/platform/navigation/preservedQueryDefinitions'
import {
  capturePreservedQuery,
  clearPreservedQuery,
  getPreservedQueryParam,
} from '@/platform/navigation/preservedQueryManager'
import { PRESERVED_QUERY_NAMESPACES } from '@/platform/navigation/preservedQueryNamespaces'
import { installPreservedQueryTracker } from '@/platform/navigation/preservedQueryTracker'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import {
  currentProjectId,
  setSelectedProjectId,
} from '@/platform/remote/ingest/selectedProject'
import type { useWorkflowService } from '@/platform/workflow/core/services/workflowService'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useProjectSwitchStore } from '@/platform/workspace/projects/projectSwitchStore'
import {
  clearProjectWorkflowMeta,
  setProjectWorkflowMeta,
} from '@/platform/workspace/projects/projectWorkflowRegistry'
import { useProjectWorkflowUrlLoader } from '@/platform/workspace/projects/useProjectWorkflowUrlLoader'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { api } from '@/scripts/api'

vi.mock(import('@/platform/distribution/types'), () =>
  fromPartial({ isCloud: true }),
)

const openWorkflowMock =
  vi.fn<ReturnType<typeof useWorkflowService>['openWorkflow']>()
vi.mock(import('@/platform/workspace/api/projectsApi'))
vi.mock(import('@comfyorg/telemetry/reportError'), { spy: true })
vi.mock(import('@/platform/workflow/core/services/workflowService'), () =>
  fromPartial({
    useWorkflowService: () => fromPartial({ openWorkflow: openWorkflowMock }),
  }),
)

vi.mock(import('vue-router'), { spy: true })

const router = createRouter({
  history: createMemoryHistory(),
  routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }],
})

const STUDIO_WORKFLOW_ID = '11111111-1111-4111-8111-111111111111'

function registerStudioWorkflow(
  id = STUDIO_WORKFLOW_ID,
  projectId = 'proj-studio',
) {
  const workflowStore = useWorkflowStore()
  const workflow = workflowStore.createNewTemporary('studio-campaign.json')
  setProjectWorkflowMeta(workflow.instanceId, {
    id,
    projectId,
    latestVersion: 1,
  })
  return workflow
}

function mockSwitchToSelectsProject() {
  return vi
    .spyOn(useProjectSwitchStore(), 'switchToOutcome')
    .mockImplementation(async (projectId) => {
      useProjectsStore().select(projectId)
      return 'switched'
    })
}

beforeEach(async () => {
  openWorkflowMock.mockResolvedValue(true)
  vi.mocked(projectsApi.list).mockResolvedValue(
    structuredClone(listProjectsByRole.owner),
  )
  vi.mocked(useRouter).mockReturnValue(router)
  vi.mocked(useRoute).mockImplementation(() => router.currentRoute.value)
  await router.replace({ path: '/', query: {} })
  clearPreservedQuery(PRESERVED_QUERY_NAMESPACES.PROJECT)
  clearPreservedQuery(PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID)
})

afterEach(() => {
  setSelectedProjectId(undefined)
  clearProjectWorkflowMeta()
  useToast().dismissAll()
  clearPreservedQuery(PRESERVED_QUERY_NAMESPACES.PROJECT)
  clearPreservedQuery(PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID)
})

describe('useProjectWorkflowUrlLoader', () => {
  it('switches to a non-default project, opens the workflow by metadata id, and clears params', async () => {
    await router.replace({
      query: {
        project: 'proj-studio',
        workflowId: STUDIO_WORKFLOW_ID,
        keep: 'yes',
      },
    })
    const workflow = registerStudioWorkflow()
    const switchSpy = mockSwitchToSelectsProject()

    const handled =
      await useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl()

    expect(handled).toBe('handled')
    expect(switchSpy).toHaveBeenCalledWith('proj-studio')
    expect(currentProjectId()).toBe('proj-studio')
    expect(openWorkflowMock).toHaveBeenCalledWith(workflow, {
      initiator: 'user',
      isCurrent: expect.any(Function),
      presentsFailure: true,
    })
    expect(router.currentRoute.value.query).toEqual({ keep: 'yes' })
    expect(
      getPreservedQueryParam(PRESERVED_QUERY_NAMESPACES.PROJECT, 'project'),
    ).toBeUndefined()
    expect(
      getPreservedQueryParam(
        PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
        'workflowId',
      ),
    ).toBeUndefined()
  })

  it('opens the workflow without switching when the non-default project is already selected', async () => {
    await useProjectsStore().load()
    useProjectsStore().select('proj-studio')
    const workflow = registerStudioWorkflow()
    const switchSpy = vi.spyOn(useProjectSwitchStore(), 'switchToOutcome')
    await router.replace({
      query: { project: 'proj-studio', workflowId: STUDIO_WORKFLOW_ID },
    })

    const handled =
      await useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl()

    expect(handled).toBe('handled')
    expect(switchSpy).not.toHaveBeenCalled()
    expect(openWorkflowMock).toHaveBeenCalledWith(workflow, {
      initiator: 'user',
      isCurrent: expect.any(Function),
      presentsFailure: true,
    })
    expect(router.currentRoute.value.query).toEqual({})
  })

  it('syncs project workflows when the target workflow is not yet in the store', async () => {
    await useProjectsStore().load()
    useProjectsStore().select('proj-studio')
    const syncSpy = vi
      .spyOn(useWorkflowStore(), 'syncWorkflowsOutcome')
      .mockImplementation(async () => {
        registerStudioWorkflow()
        return 'synced'
      })
    await router.replace({
      query: { project: 'proj-studio', workflowId: STUDIO_WORKFLOW_ID },
    })

    const handled =
      await useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl()

    expect(handled).toBe('handled')
    expect(syncSpy).toHaveBeenCalledOnce()
    expect(openWorkflowMock).toHaveBeenCalledOnce()
  })

  it('does nothing when the project query param is absent', async () => {
    await router.replace({ query: { workflowId: STUDIO_WORKFLOW_ID } })

    const handled =
      await useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl()

    expect(handled).toBe('not_handled')
    expect(projectsApi.list).not.toHaveBeenCalled()
    expect(openWorkflowMock).not.toHaveBeenCalled()
    expect(router.currentRoute.value.query).toEqual({
      workflowId: STUDIO_WORKFLOW_ID,
    })
  })

  it('switches back to the default project and delegates workflowId to the default loader', async () => {
    await useProjectsStore().load()
    useProjectsStore().select('proj-studio')
    const switchSpy = mockSwitchToSelectsProject()
    await router.replace({
      query: { project: 'proj-default', workflowId: STUDIO_WORKFLOW_ID },
    })

    const handled =
      await useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl()

    expect(handled).toBe('not_handled')
    expect(switchSpy).toHaveBeenCalledWith('proj-default')
    expect(currentProjectId()).toBeUndefined()
    expect(openWorkflowMock).not.toHaveBeenCalled()
    expect(router.currentRoute.value.query).toEqual({
      workflowId: STUDIO_WORKFLOW_ID,
    })
  })

  it('shows the project not-found toast and does not open the workflow when the project is missing', async () => {
    await router.replace({
      query: { project: 'proj-missing', workflowId: STUDIO_WORKFLOW_ID },
    })

    const handled =
      await useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl()

    expect(handled).toBe('handled')
    expect(openWorkflowMock).not.toHaveBeenCalled()
    expect(useToast().toasts).toEqual([
      expect.objectContaining({
        kind: 'error',
        title: t('projects.errors.notFound'),
      }),
    ])
    expect(router.currentRoute.value.query).toEqual({})
  })

  it('stops without opening or showing a toast when the project switch is cancelled', async () => {
    vi.spyOn(useProjectSwitchStore(), 'switchToOutcome').mockResolvedValue(
      'stayed',
    )
    await router.replace({
      query: { project: 'proj-studio', workflowId: STUDIO_WORKFLOW_ID },
    })

    const handled =
      await useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl()

    expect(handled).toBe('handled')
    expect(openWorkflowMock).not.toHaveBeenCalled()
    expect(useToast().toasts).toEqual([])
    expect(router.currentRoute.value.query).toEqual({})
  })

  it('ignores the project param and preserves workflowId when Projects is off', async () => {
    vi.mocked(projectsApi.list).mockRejectedValueOnce(
      new WorkspaceApiError('refused', 403, 'projects_not_available'),
    )
    await router.replace({
      query: { project: 'proj-studio', workflowId: STUDIO_WORKFLOW_ID },
    })

    const handled =
      await useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl()

    expect(handled).toBe('not_handled')
    expect(openWorkflowMock).not.toHaveBeenCalled()
    expect(useToast().toasts).toEqual([])
    expect(router.currentRoute.value.query).toEqual({
      workflowId: STUDIO_WORKFLOW_ID,
    })
  })

  it('handles the link with an error toast when loading projects fails transiently', async () => {
    const fetchApiSpy = vi.spyOn(api, 'fetchApi')
    vi.mocked(projectsApi.list).mockRejectedValueOnce(
      new WorkspaceApiError('service unavailable', 503, 'service_unavailable'),
    )
    await router.replace({
      query: { project: 'proj-studio', workflowId: STUDIO_WORKFLOW_ID },
    })
    capturePreservedQuery(
      PRESERVED_QUERY_NAMESPACES.PROJECT,
      { project: 'proj-studio', workflowId: STUDIO_WORKFLOW_ID },
      ['project', 'workflowId'],
    )
    capturePreservedQuery(
      PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
      { workflowId: STUDIO_WORKFLOW_ID },
      ['workflowId'],
    )

    const handled =
      await useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl()

    expect(handled).toBe('handled')
    expect(openWorkflowMock).not.toHaveBeenCalled()
    expect(fetchApiSpy).not.toHaveBeenCalled()
    expect(useToast().toasts).toEqual([
      expect.objectContaining({
        kind: 'error',
        title: t('projects.errors.unknown'),
      }),
    ])
    expect(router.currentRoute.value.query).toEqual({})
    expect(
      getPreservedQueryParam(PRESERVED_QUERY_NAMESPACES.PROJECT, 'project'),
    ).toBeUndefined()
    expect(
      getPreservedQueryParam(
        PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
        'workflowId',
      ),
    ).toBeUndefined()
  })

  it('shows the linked-workflow-not-opened toast when the workflow is not in the project list', async () => {
    mockSwitchToSelectsProject()
    vi.spyOn(useWorkflowStore(), 'syncWorkflowsOutcome').mockResolvedValue(
      'synced',
    )
    await router.replace({
      query: { project: 'proj-studio', workflowId: STUDIO_WORKFLOW_ID },
    })

    const handled =
      await useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl()

    expect(handled).toBe('handled')
    expect(openWorkflowMock).not.toHaveBeenCalled()
    expect(useToast().toasts).toEqual([
      expect.objectContaining({
        kind: 'error',
        title: t('toastMessages.linkedWorkflowNotOpened'),
      }),
    ])
  })

  it('shows the retryable load-failed toast, not not-opened, when the project list fails to load', async () => {
    mockSwitchToSelectsProject()
    vi.spyOn(useWorkflowStore(), 'syncWorkflowsOutcome').mockResolvedValue(
      'failed',
    )
    await router.replace({
      query: { project: 'proj-studio', workflowId: STUDIO_WORKFLOW_ID },
    })

    const handled =
      await useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl()

    expect(handled).toBe('handled')
    expect(openWorkflowMock).not.toHaveBeenCalled()
    expect(useToast().toasts).toEqual([
      expect.objectContaining({
        kind: 'error',
        title: t('toastMessages.linkedWorkflowLoadFailed'),
      }),
    ])
  })

  it('adds no second toast when the store already reported the list failure', async () => {
    mockSwitchToSelectsProject()
    vi.spyOn(useWorkflowStore(), 'syncWorkflowsOutcome').mockResolvedValue(
      'reported',
    )
    await router.replace({
      query: { project: 'proj-studio', workflowId: STUDIO_WORKFLOW_ID },
    })

    const handled =
      await useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl()

    expect(handled).toBe('handled')
    expect(openWorkflowMock).not.toHaveBeenCalled()
    expect(useToast().toasts).toEqual([])
  })

  it('opens the workflow when a newer sync already loaded it', async () => {
    mockSwitchToSelectsProject()
    vi.spyOn(useWorkflowStore(), 'syncWorkflowsOutcome').mockImplementation(
      async () => {
        registerStudioWorkflow()
        return 'superseded'
      },
    )
    await router.replace({
      query: { project: 'proj-studio', workflowId: STUDIO_WORKFLOW_ID },
    })

    const handled =
      await useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl()

    expect(handled).toBe('handled')
    expect(openWorkflowMock).toHaveBeenCalledOnce()
    expect(useToast().toasts).toEqual([])
  })

  it('waits for a newer in-flight sync before deciding the workflow is missing', async () => {
    mockSwitchToSelectsProject()
    const workflowStore = useWorkflowStore()
    vi.spyOn(workflowStore, 'syncWorkflowsOutcome').mockImplementation(
      async () => {
        workflowStore.isSyncLoading = true
        setTimeout(() => {
          registerStudioWorkflow()
          workflowStore.isSyncLoading = false
        }, 0)
        return 'superseded'
      },
    )
    await router.replace({
      query: { project: 'proj-studio', workflowId: STUDIO_WORKFLOW_ID },
    })

    const handled =
      await useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl()

    expect(handled).toBe('handled')
    expect(openWorkflowMock).toHaveBeenCalledOnce()
    expect(useToast().toasts).toEqual([])
  })

  it('switches to the project and clears params when workflowId is omitted', async () => {
    const switchSpy = mockSwitchToSelectsProject()
    await router.replace({ query: { project: 'proj-studio' } })

    const handled =
      await useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl()

    expect(handled).toBe('handled')
    expect(switchSpy).toHaveBeenCalledWith('proj-studio')
    expect(openWorkflowMock).not.toHaveBeenCalled()
    expect(useToast().toasts).toEqual([])
    expect(router.currentRoute.value.query).toEqual({})
  })

  it('reads project and workflowId from preserved query stashes after a redirect', async () => {
    capturePreservedQuery(
      PRESERVED_QUERY_NAMESPACES.PROJECT,
      { project: 'proj-studio', workflowId: STUDIO_WORKFLOW_ID },
      ['project', 'workflowId'],
    )
    capturePreservedQuery(
      PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
      { workflowId: STUDIO_WORKFLOW_ID },
      ['workflowId'],
    )
    const workflow = registerStudioWorkflow()
    mockSwitchToSelectsProject()

    const handled =
      await useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl()

    expect(handled).toBe('handled')
    expect(openWorkflowMock).toHaveBeenCalledWith(workflow, {
      initiator: 'user',
      isCurrent: expect.any(Function),
      presentsFailure: true,
    })
    expect(
      getPreservedQueryParam(PRESERVED_QUERY_NAMESPACES.PROJECT, 'project'),
    ).toBeUndefined()
    expect(
      getPreservedQueryParam(
        PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
        'workflowId',
      ),
    ).toBeUndefined()
  })

  it('opens the workflow after a pending replacement discovery load succeeds', async () => {
    let failFirst: (cause: unknown) => void = () => {}
    let finishReplacement: (response: ListProjectsResponse) => void = () => {}
    vi.mocked(projectsApi.list)
      .mockReturnValueOnce(
        new Promise<ListProjectsResponse>((_, reject) => {
          failFirst = reject
        }),
      )
      .mockReturnValueOnce(
        new Promise<ListProjectsResponse>((resolve) => {
          finishReplacement = resolve
        }),
      )
    await router.replace({
      query: { project: 'proj-studio', workflowId: STUDIO_WORKFLOW_ID },
    })
    const workflow = registerStudioWorkflow()
    mockSwitchToSelectsProject()

    const pending = useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl()
    const replacement = useProjectsStore().load()
    failFirst(
      new WorkspaceApiError('service unavailable', 503, 'service_unavailable'),
    )
    finishReplacement(structuredClone(listProjectsByRole.owner))

    await expect(replacement).resolves.toBe('loaded')
    await expect(pending).resolves.toBe('handled')
    expect(projectsApi.list).toHaveBeenCalledTimes(2)
    expect(openWorkflowMock).toHaveBeenCalledWith(workflow, {
      initiator: 'user',
      isCurrent: expect.any(Function),
      presentsFailure: true,
    })
    expect(useToast().toasts).toEqual([])
  })

  it('falls back to the default loader when a replacement discovery load reports not_available', async () => {
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-1' })
    let finishFirst: (response: ListProjectsResponse) => void = () => {}
    vi.mocked(projectsApi.list)
      .mockReturnValueOnce(
        new Promise<ListProjectsResponse>((resolve) => {
          finishFirst = resolve
        }),
      )
      .mockRejectedValueOnce(
        new WorkspaceApiError('refused', 403, 'projects_not_available'),
      )
    await router.replace({
      query: { project: 'proj-studio', workflowId: STUDIO_WORKFLOW_ID },
    })

    const pending = useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl()
    await useProjectsStore().load()
    finishFirst(structuredClone(listProjectsByRole.owner))

    await expect(pending).resolves.toBe('not_handled')
    expect(openWorkflowMock).not.toHaveBeenCalled()
    expect(useToast().toasts).toEqual([])
    expect(router.currentRoute.value.query).toEqual({
      workflowId: STUDIO_WORKFLOW_ID,
    })
  })

  it('keeps the link with no toast when discovery is superseded by a workspace change', async () => {
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-a' })
    let finishFirst: (response: ListProjectsResponse) => void = () => {}
    vi.mocked(projectsApi.list).mockReturnValueOnce(
      new Promise<ListProjectsResponse>((resolve) => {
        finishFirst = resolve
      }),
    )
    await router.replace({
      query: { project: 'proj-studio', workflowId: STUDIO_WORKFLOW_ID },
    })

    const pending = useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl()
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-b' })
    finishFirst(structuredClone(listProjectsByRole.owner))

    await expect(pending).resolves.toBe('superseded')
    expect(openWorkflowMock).not.toHaveBeenCalled()
    expect(useToast().toasts).toEqual([])
    expect(router.currentRoute.value.query).toEqual({
      project: 'proj-studio',
      workflowId: STUDIO_WORKFLOW_ID,
    })
  })

  it('does not open a workflow with the same id retained from another project', async () => {
    registerStudioWorkflow(STUDIO_WORKFLOW_ID, 'proj-other')
    mockSwitchToSelectsProject()
    vi.spyOn(useWorkflowStore(), 'syncWorkflowsOutcome').mockResolvedValue(
      'synced',
    )
    await router.replace({
      query: { project: 'proj-studio', workflowId: STUDIO_WORKFLOW_ID },
    })

    const handled =
      await useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl()

    expect(handled).toBe('handled')
    expect(openWorkflowMock).not.toHaveBeenCalled()
    expect(useToast().toasts).toEqual([
      expect.objectContaining({
        kind: 'error',
        title: t('toastMessages.linkedWorkflowNotOpened'),
      }),
    ])
  })

  it('does not clear or open when a newer link arrives while switching projects', async () => {
    let finishSwitch: () => void = () => {}
    vi.spyOn(useProjectSwitchStore(), 'switchToOutcome').mockImplementation(
      (projectId) =>
        new Promise((resolve) => {
          finishSwitch = () => {
            useProjectsStore().select(projectId)
            resolve('switched')
          }
        }),
    )
    registerStudioWorkflow(STUDIO_WORKFLOW_ID)
    await router.replace({
      query: { project: 'proj-studio', workflowId: STUDIO_WORKFLOW_ID },
    })

    const pending = useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl()
    await vi.waitFor(() => {
      expect(useProjectSwitchStore().switchToOutcome).toHaveBeenCalledOnce()
    })

    await router.replace({
      query: {
        project: 'proj-studio',
        workflowId: '22222222-2222-4222-8222-222222222222',
      },
    })
    capturePreservedQuery(
      PRESERVED_QUERY_NAMESPACES.PROJECT,
      {
        project: 'proj-studio',
        workflowId: '22222222-2222-4222-8222-222222222222',
      },
      ['project', 'workflowId'],
    )
    finishSwitch()

    await expect(pending).resolves.toBe('superseded')
    expect(openWorkflowMock).not.toHaveBeenCalled()
    expect(router.currentRoute.value.query).toEqual({
      project: 'proj-studio',
      workflowId: '22222222-2222-4222-8222-222222222222',
    })
    expect(
      getPreservedQueryParam(PRESERVED_QUERY_NAMESPACES.PROJECT, 'workflowId'),
    ).toBe('22222222-2222-4222-8222-222222222222')
  })

  it.for([
    {
      name: 'switchToOutcome returns failed',
      setup: () => {
        vi.spyOn(useProjectSwitchStore(), 'switchToOutcome').mockResolvedValue(
          'failed',
        )
      },
    },
    {
      name: 'switchToOutcome throws a non-abort error',
      setup: () => {
        vi.spyOn(useProjectSwitchStore(), 'switchToOutcome').mockRejectedValue(
          new Error('boom'),
        )
      },
    },
    {
      name: 'another project switch is already in progress',
      setup: () => {
        useProjectSwitchStore().isSwitching = true
      },
    },
  ])(
    'clears the link and shows an error toast when $name',
    async ({ setup }) => {
      setup()
      await router.replace({
        query: { project: 'proj-studio', workflowId: STUDIO_WORKFLOW_ID },
      })

      const handled =
        await useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl()

      expect(handled).toBe('handled')
      expect(openWorkflowMock).not.toHaveBeenCalled()
      expect(useToast().toasts).toEqual([
        expect.objectContaining({
          kind: 'error',
          title: t('projects.errors.unknown'),
        }),
      ])
      expect(router.currentRoute.value.query).toEqual({})
    },
  )

  it('does not pair a leftover WORKFLOW_ID stash with a fresh project-only link', async () => {
    capturePreservedQuery(
      PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
      { workflowId: STUDIO_WORKFLOW_ID },
      ['workflowId'],
    )
    registerStudioWorkflow()
    const switchSpy = mockSwitchToSelectsProject()
    await router.replace({ query: { project: 'proj-studio' } })

    const handled =
      await useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl()

    expect(handled).toBe('handled')
    expect(switchSpy).toHaveBeenCalledWith('proj-studio')
    expect(openWorkflowMock).not.toHaveBeenCalled()
    expect(router.currentRoute.value.query).toEqual({})
    expect(
      getPreservedQueryParam(
        PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
        'workflowId',
      ),
    ).toBeUndefined()
  })

  it('does not switch projects when a leftover PROJECT stash exists alongside a fresh workflowId link', async () => {
    capturePreservedQuery(
      PRESERVED_QUERY_NAMESPACES.PROJECT,
      { project: 'proj-studio', workflowId: 'stale-wf-id' },
      ['project', 'workflowId'],
    )
    const switchSpy = mockSwitchToSelectsProject()
    await router.replace({ query: { workflowId: STUDIO_WORKFLOW_ID } })

    const handled =
      await useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl()

    expect(handled).toBe('not_handled')
    expect(switchSpy).not.toHaveBeenCalled()
    expect(openWorkflowMock).not.toHaveBeenCalled()
    expect(router.currentRoute.value.query).toEqual({
      workflowId: STUDIO_WORKFLOW_ID,
    })
  })

  it('does not open or clear when a newer project link is captured in the stash while navigation is still pending', async () => {
    const SECOND_WORKFLOW_ID = '22222222-2222-4222-8222-222222222222'
    let finishSwitch: () => void = () => {}
    vi.spyOn(useProjectSwitchStore(), 'switchToOutcome').mockImplementation(
      (projectId) =>
        new Promise((resolve) => {
          finishSwitch = () => {
            useProjectsStore().select(projectId)
            resolve('switched')
          }
        }),
    )
    registerStudioWorkflow(STUDIO_WORKFLOW_ID)
    const secondWorkflow = registerStudioWorkflow(SECOND_WORKFLOW_ID)
    await router.replace({
      query: { project: 'proj-studio', workflowId: STUDIO_WORKFLOW_ID },
    })
    const replaceSpy = vi.spyOn(router, 'replace')

    const pending = useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl()
    await vi.waitFor(() => {
      expect(useProjectSwitchStore().switchToOutcome).toHaveBeenCalledOnce()
    })

    capturePreservedQuery(
      PRESERVED_QUERY_NAMESPACES.PROJECT,
      { project: 'proj-studio', workflowId: SECOND_WORKFLOW_ID },
      ['project', 'workflowId'],
    )
    capturePreservedQuery(
      PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
      { workflowId: SECOND_WORKFLOW_ID },
      ['workflowId'],
    )
    finishSwitch()

    await expect(pending).resolves.toBe('superseded')
    expect(openWorkflowMock).not.toHaveBeenCalled()
    expect(replaceSpy).not.toHaveBeenCalled()
    expect(
      getPreservedQueryParam(PRESERVED_QUERY_NAMESPACES.PROJECT, 'workflowId'),
    ).toBe(SECOND_WORKFLOW_ID)
    expect(
      getPreservedQueryParam(
        PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
        'workflowId',
      ),
    ).toBe(SECOND_WORKFLOW_ID)

    await router.replace({
      query: { project: 'proj-studio', workflowId: SECOND_WORKFLOW_ID },
    })
    const nextOutcome =
      await useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl()

    expect(nextOutcome).toBe('handled')
    expect(openWorkflowMock).toHaveBeenCalledExactlyOnceWith(secondWorkflow, {
      initiator: 'user',
      isCurrent: expect.any(Function),
      presentsFailure: true,
    })
    expect(router.currentRoute.value.query).toEqual({})
    expect(
      getPreservedQueryParam(PRESERVED_QUERY_NAMESPACES.PROJECT, 'workflowId'),
    ).toBeUndefined()
    expect(
      getPreservedQueryParam(
        PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
        'workflowId',
      ),
    ).toBeUndefined()
  })

  it('does not open or clear when a newer bare workflowId is captured in the stash while navigation is pending', async () => {
    const SECOND_WORKFLOW_ID = '22222222-2222-4222-8222-222222222222'
    let finishSwitch: () => void = () => {}
    vi.spyOn(useProjectSwitchStore(), 'switchToOutcome').mockImplementation(
      (projectId) =>
        new Promise((resolve) => {
          finishSwitch = () => {
            useProjectsStore().select(projectId)
            resolve('switched')
          }
        }),
    )
    registerStudioWorkflow(STUDIO_WORKFLOW_ID)
    await router.replace({
      query: { project: 'proj-studio', workflowId: STUDIO_WORKFLOW_ID },
    })

    const pending = useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl()
    await vi.waitFor(() => {
      expect(useProjectSwitchStore().switchToOutcome).toHaveBeenCalledOnce()
    })

    capturePreservedQuery(
      PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
      { workflowId: SECOND_WORKFLOW_ID },
      ['workflowId'],
    )
    finishSwitch()

    await expect(pending).resolves.toBe('superseded')
    expect(openWorkflowMock).not.toHaveBeenCalled()
    expect(
      getPreservedQueryParam(
        PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
        'workflowId',
      ),
    ).toBe(SECOND_WORKFLOW_ID)
  })

  it('yields to a pending bare workflowId navigation with the same id when the tracker clears the PROJECT stash', async () => {
    const trackedRouter = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/:pathMatch(.*)*', component: { template: '<div />' } },
      ],
    })
    installPreservedQueryTracker(trackedRouter, PRESERVED_QUERY_DEFINITIONS)
    vi.mocked(useRouter).mockReturnValue(trackedRouter)

    let finishDiscovery: (response: ListProjectsResponse) => void = () => {}
    vi.mocked(projectsApi.list).mockReturnValueOnce(
      new Promise<ListProjectsResponse>((resolve) => {
        finishDiscovery = resolve
      }),
    )
    registerStudioWorkflow(STUDIO_WORKFLOW_ID)
    mockSwitchToSelectsProject()

    await trackedRouter.replace({
      query: { project: 'proj-studio', workflowId: STUDIO_WORKFLOW_ID },
    })
    const replaceSpy = vi.spyOn(trackedRouter, 'replace')

    const pending = useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl()

    let releaseGuard: () => void = () => {}
    const removeGuard = trackedRouter.beforeEach(() => {
      removeGuard()
      return new Promise<void>((resolve) => {
        releaseGuard = resolve
      })
    })
    const bareNavigation = trackedRouter.push({
      query: { workflowId: STUDIO_WORKFLOW_ID },
    })
    await vi.waitFor(() => {
      expect(
        getPreservedQueryParam(PRESERVED_QUERY_NAMESPACES.PROJECT, 'project'),
      ).toBeUndefined()
    })

    finishDiscovery(structuredClone(listProjectsByRole.owner))

    await expect(pending).resolves.toBe('superseded')
    expect(openWorkflowMock).not.toHaveBeenCalled()
    expect(replaceSpy).not.toHaveBeenCalled()
    expect(
      getPreservedQueryParam(
        PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
        'workflowId',
      ),
    ).toBe(STUDIO_WORKFLOW_ID)

    releaseGuard()
    await bareNavigation

    expect(trackedRouter.currentRoute.value.query).toEqual({
      workflowId: STUDIO_WORKFLOW_ID,
    })
    await expect(
      useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl(),
    ).resolves.toBe('not_handled')
  })
})
