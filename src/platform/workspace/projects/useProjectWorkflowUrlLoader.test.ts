import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createMemoryHistory,
  createRouter,
  useRoute,
  useRouter
} from 'vue-router'

import { useToast } from '@/components/ui/toast/toastStore'
import { t } from '@/i18n'
import {
  capturePreservedQuery,
  clearPreservedQuery,
  getPreservedQueryParam
} from '@/platform/navigation/preservedQueryManager'
import { PRESERVED_QUERY_NAMESPACES } from '@/platform/navigation/preservedQueryNamespaces'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import {
  currentProjectId,
  setSelectedProjectId
} from '@/platform/remote/ingest/selectedProject'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { useProjectSwitchStore } from '@/platform/workspace/projects/projectSwitchStore'
import {
  clearProjectWorkflowMeta,
  setProjectWorkflowMeta
} from '@/platform/workspace/projects/projectWorkflowRegistry'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useProjectWorkflowUrlLoader } from '@/platform/workspace/projects/useProjectWorkflowUrlLoader'
import { api } from '@/scripts/api'

const mockIsCloud = vi.hoisted(() => ({ value: true }))
vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return mockIsCloud.value
  }
}))

const openWorkflowMock = vi.fn()
vi.mock(import('@/platform/workspace/api/projectsApi'))
vi.mock(import('@comfyorg/telemetry/reportError'), { spy: true })
vi.mock(import('@/platform/workflow/core/services/workflowService'), () =>
  fromPartial({
    useWorkflowService: () => fromPartial({ openWorkflow: openWorkflowMock })
  })
)

vi.mock(import('vue-router'), { spy: true })

const router = createRouter({
  history: createMemoryHistory(),
  routes: [{ path: '/:pathMatch(.*)*', component: { template: '<div />' } }]
})

const STUDIO_WORKFLOW_ID = '11111111-1111-4111-8111-111111111111'

function registerStudioWorkflow(id = STUDIO_WORKFLOW_ID) {
  const workflowStore = useWorkflowStore()
  const workflow = workflowStore.createNewTemporary('studio-campaign.json')
  setProjectWorkflowMeta(workflow.instanceId, {
    id,
    projectId: 'proj-studio',
    latestVersion: 1
  })
  return workflow
}

function mockSwitchToSelectsProject() {
  return vi
    .spyOn(useProjectSwitchStore(), 'switchTo')
    .mockImplementation(async (projectId) => {
      useProjectsStore().select(projectId)
      return true
    })
}

beforeEach(async () => {
  mockIsCloud.value = true
  openWorkflowMock.mockResolvedValue(true)
  vi.mocked(projectsApi.list).mockResolvedValue(
    structuredClone(listProjectsByRole.owner)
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
        keep: 'yes'
      }
    })
    const workflow = registerStudioWorkflow()
    const switchSpy = mockSwitchToSelectsProject()

    const handled =
      await useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl()

    expect(handled).toBe(true)
    expect(switchSpy).toHaveBeenCalledWith('proj-studio')
    expect(currentProjectId()).toBe('proj-studio')
    expect(openWorkflowMock).toHaveBeenCalledWith(workflow, {
      initiator: 'user',
      isCurrent: expect.any(Function)
    })
    expect(router.currentRoute.value.query).toEqual({ keep: 'yes' })
    expect(
      getPreservedQueryParam(PRESERVED_QUERY_NAMESPACES.PROJECT, 'project')
    ).toBeUndefined()
    expect(
      getPreservedQueryParam(
        PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
        'workflowId'
      )
    ).toBeUndefined()
  })

  it('opens the workflow without switching when the non-default project is already selected', async () => {
    await useProjectsStore().load()
    useProjectsStore().select('proj-studio')
    const workflow = registerStudioWorkflow()
    const switchSpy = vi.spyOn(useProjectSwitchStore(), 'switchTo')
    await router.replace({
      query: { project: 'proj-studio', workflowId: STUDIO_WORKFLOW_ID }
    })

    const handled =
      await useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl()

    expect(handled).toBe(true)
    expect(switchSpy).not.toHaveBeenCalled()
    expect(openWorkflowMock).toHaveBeenCalledWith(workflow, {
      initiator: 'user',
      isCurrent: expect.any(Function)
    })
    expect(router.currentRoute.value.query).toEqual({})
  })

  it('syncs project workflows when the target workflow is not yet in the store', async () => {
    await useProjectsStore().load()
    useProjectsStore().select('proj-studio')
    const syncSpy = vi
      .spyOn(useWorkflowStore(), 'syncWorkflows')
      .mockImplementation(async () => {
        registerStudioWorkflow()
      })
    await router.replace({
      query: { project: 'proj-studio', workflowId: STUDIO_WORKFLOW_ID }
    })

    const handled =
      await useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl()

    expect(handled).toBe(true)
    expect(syncSpy).toHaveBeenCalledOnce()
    expect(openWorkflowMock).toHaveBeenCalledOnce()
  })

  it('does nothing when the project query param is absent', async () => {
    await router.replace({ query: { workflowId: STUDIO_WORKFLOW_ID } })

    const handled =
      await useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl()

    expect(handled).toBe(false)
    expect(projectsApi.list).not.toHaveBeenCalled()
    expect(openWorkflowMock).not.toHaveBeenCalled()
    expect(router.currentRoute.value.query).toEqual({
      workflowId: STUDIO_WORKFLOW_ID
    })
  })

  it('switches back to the default project and delegates workflowId to the default loader', async () => {
    await useProjectsStore().load()
    useProjectsStore().select('proj-studio')
    const switchSpy = mockSwitchToSelectsProject()
    await router.replace({
      query: { project: 'proj-default', workflowId: STUDIO_WORKFLOW_ID }
    })

    const handled =
      await useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl()

    expect(handled).toBe(false)
    expect(switchSpy).toHaveBeenCalledWith('proj-default')
    expect(currentProjectId()).toBeUndefined()
    expect(openWorkflowMock).not.toHaveBeenCalled()
    expect(router.currentRoute.value.query).toEqual({
      workflowId: STUDIO_WORKFLOW_ID
    })
  })

  it('shows the project not-found toast and does not open the workflow when the project is missing', async () => {
    await router.replace({
      query: { project: 'proj-missing', workflowId: STUDIO_WORKFLOW_ID }
    })

    const handled =
      await useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl()

    expect(handled).toBe(true)
    expect(openWorkflowMock).not.toHaveBeenCalled()
    expect(useToast().toasts).toEqual([
      expect.objectContaining({
        kind: 'error',
        title: t('projects.errors.notFound')
      })
    ])
    expect(router.currentRoute.value.query).toEqual({})
  })

  it('stops without opening or showing a toast when the project switch is cancelled', async () => {
    vi.spyOn(useProjectSwitchStore(), 'switchTo').mockResolvedValue(false)
    await router.replace({
      query: { project: 'proj-studio', workflowId: STUDIO_WORKFLOW_ID }
    })

    const handled =
      await useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl()

    expect(handled).toBe(true)
    expect(openWorkflowMock).not.toHaveBeenCalled()
    expect(useToast().toasts).toEqual([])
    expect(router.currentRoute.value.query).toEqual({})
  })

  it('ignores the project param and preserves workflowId when Projects is off', async () => {
    vi.mocked(projectsApi.list).mockRejectedValueOnce(
      new WorkspaceApiError('refused', 403, 'projects_not_available')
    )
    await router.replace({
      query: { project: 'proj-studio', workflowId: STUDIO_WORKFLOW_ID }
    })

    const handled =
      await useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl()

    expect(handled).toBe(false)
    expect(openWorkflowMock).not.toHaveBeenCalled()
    expect(useToast().toasts).toEqual([])
    expect(router.currentRoute.value.query).toEqual({
      workflowId: STUDIO_WORKFLOW_ID
    })
  })

  it('handles the link with an error toast when loading projects fails transiently', async () => {
    const fetchApiSpy = vi.spyOn(api, 'fetchApi')
    vi.mocked(projectsApi.list).mockRejectedValueOnce(
      new WorkspaceApiError('service unavailable', 503, 'service_unavailable')
    )
    await router.replace({
      query: { project: 'proj-studio', workflowId: STUDIO_WORKFLOW_ID }
    })
    capturePreservedQuery(
      PRESERVED_QUERY_NAMESPACES.PROJECT,
      { project: 'proj-studio' },
      ['project']
    )
    capturePreservedQuery(
      PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
      { workflowId: STUDIO_WORKFLOW_ID },
      ['workflowId']
    )

    const handled =
      await useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl()

    expect(handled).toBe(true)
    expect(openWorkflowMock).not.toHaveBeenCalled()
    expect(fetchApiSpy).not.toHaveBeenCalled()
    expect(useToast().toasts).toEqual([
      expect.objectContaining({
        kind: 'error',
        title: t('projects.errors.unknown')
      })
    ])
    expect(router.currentRoute.value.query).toEqual({})
    expect(
      getPreservedQueryParam(PRESERVED_QUERY_NAMESPACES.PROJECT, 'project')
    ).toBeUndefined()
    expect(
      getPreservedQueryParam(
        PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
        'workflowId'
      )
    ).toBeUndefined()
  })

  it('shows the linked-workflow-not-opened toast when the workflow is not in the project list', async () => {
    mockSwitchToSelectsProject()
    vi.spyOn(useWorkflowStore(), 'syncWorkflows').mockResolvedValue(undefined)
    await router.replace({
      query: { project: 'proj-studio', workflowId: STUDIO_WORKFLOW_ID }
    })

    const handled =
      await useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl()

    expect(handled).toBe(true)
    expect(openWorkflowMock).not.toHaveBeenCalled()
    expect(useToast().toasts).toEqual([
      expect.objectContaining({
        kind: 'error',
        title: t('toastMessages.linkedWorkflowNotOpened')
      })
    ])
  })

  it('switches to the project and clears params when workflowId is omitted', async () => {
    const switchSpy = mockSwitchToSelectsProject()
    await router.replace({ query: { project: 'proj-studio' } })

    const handled =
      await useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl()

    expect(handled).toBe(true)
    expect(switchSpy).toHaveBeenCalledWith('proj-studio')
    expect(openWorkflowMock).not.toHaveBeenCalled()
    expect(useToast().toasts).toEqual([])
    expect(router.currentRoute.value.query).toEqual({})
  })

  it('reads project and workflowId from preserved query stashes after a redirect', async () => {
    capturePreservedQuery(
      PRESERVED_QUERY_NAMESPACES.PROJECT,
      { project: 'proj-studio' },
      ['project']
    )
    capturePreservedQuery(
      PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
      { workflowId: STUDIO_WORKFLOW_ID },
      ['workflowId']
    )
    const workflow = registerStudioWorkflow()
    mockSwitchToSelectsProject()

    const handled =
      await useProjectWorkflowUrlLoader().loadProjectWorkflowFromUrl()

    expect(handled).toBe(true)
    expect(openWorkflowMock).toHaveBeenCalledWith(workflow, {
      initiator: 'user',
      isCurrent: expect.any(Function)
    })
    expect(
      getPreservedQueryParam(PRESERVED_QUERY_NAMESPACES.PROJECT, 'project')
    ).toBeUndefined()
    expect(
      getPreservedQueryParam(
        PRESERVED_QUERY_NAMESPACES.WORKFLOW_ID,
        'workflowId'
      )
    ).toBeUndefined()
  })
})
