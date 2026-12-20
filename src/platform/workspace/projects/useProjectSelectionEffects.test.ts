import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import { effectScope, nextTick } from 'vue'
import type { EffectScope } from 'vue'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { useAssetsStore } from '@/platform/assets/stores/assetsStore'
import { useQueueStore } from '@/platform/queue/stores/queueStore'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useProjectSelectionEffects } from '@/platform/workspace/projects/useProjectSelectionEffects'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { api } from '@/scripts/api'
import { useExecutionStore } from '@/stores/executionStore'

vi.mock(import('@/composables/useFeatureFlags'))

describe('useProjectSelectionEffects', () => {
  let scope: EffectScope

  beforeEach(async () => {
    setSelectedProjectId(undefined)
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-1' })
    vi.mocked(fetch).mockImplementation(async () => new Response('[]'))
    vi.spyOn(api, 'getHistory').mockResolvedValue([])
    vi.spyOn(projectsApi, 'list').mockResolvedValue(listProjectsByRole.owner)
    vi.spyOn(api, 'reconnectSocket').mockResolvedValue(undefined)
    vi.spyOn(useWorkflowStore(), 'syncWorkflows').mockResolvedValue(undefined)
    vi.spyOn(useAssetsStore(), 'invalidateAll').mockResolvedValue(undefined)
    vi.spyOn(useQueueStore(), 'update').mockResolvedValue(undefined)

    await useProjectsStore().load()
    scope = effectScope()
    scope.run(() => useProjectSelectionEffects())
    await vi.waitFor(() => {
      expect(useAssetsStore().inputAssets.isLoading).toBe(false)
    })
  })

  afterEach(() => {
    scope.stop()
  })

  it('reloads workflows, assets, and queue and reconnects the socket on select() without any switcher mounted', async () => {
    useProjectsStore().select('proj-studio')
    await nextTick()

    expect(api.reconnectSocket).toHaveBeenCalledOnce()
    expect(useWorkflowStore().syncWorkflows).toHaveBeenCalledOnce()
    expect(useAssetsStore().invalidateAll).toHaveBeenCalledOnce()
    expect(useQueueStore().update).toHaveBeenCalledOnce()
  })

  it("drops the previous project's run progress on switch and follows the new project's run", async () => {
    const executionStore = useExecutionStore()
    executionStore.bindExecutionEvents()
    onTestFinished(() => executionStore.unbindExecutionEvents())
    const startRun = (jobId: string) =>
      api.dispatchCustomEvent('execution_start', {
        prompt_id: jobId,
        timestamp: 0,
      })
    startRun('old-project-job')
    expect(executionStore.activeJobId).toBe('old-project-job')

    useProjectsStore().select('proj-studio')
    await nextTick()

    expect(executionStore.isIdle).toBe(true)
    expect(executionStore.queuedJobs).toEqual({})

    startRun('new-project-job')

    expect(executionStore.activeJobId).toBe('new-project-job')
  })

  it('does not reload project lists when the workspace itself switches', async () => {
    useProjectsStore().select('proj-studio')
    await nextTick()
    vi.mocked(api.reconnectSocket).mockClear()
    vi.mocked(useWorkflowStore().syncWorkflows).mockClear()
    vi.mocked(useAssetsStore().invalidateAll).mockClear()
    vi.mocked(useQueueStore().update).mockClear()

    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-2' })
    await nextTick()

    expect(api.reconnectSocket).not.toHaveBeenCalled()
    expect(useWorkflowStore().syncWorkflows).not.toHaveBeenCalled()
    expect(useAssetsStore().invalidateAll).not.toHaveBeenCalled()
    expect(useQueueStore().update).not.toHaveBeenCalled()
  })

  it('does not reload lists or reconnect the socket when projects are unavailable and no project is selected', async () => {
    setSelectedProjectId(undefined)
    vi.spyOn(projectsApi, 'list').mockRejectedValueOnce(
      new WorkspaceApiError('Projects off', 403, 'projects_not_available'),
    )

    await useProjectsStore().load()
    useProjectsStore().select('proj-studio')
    await nextTick()

    expect(useProjectsStore().available).toBe(false)
    expect(api.reconnectSocket).not.toHaveBeenCalled()
    expect(useWorkflowStore().syncWorkflows).not.toHaveBeenCalled()
    expect(useAssetsStore().invalidateAll).not.toHaveBeenCalled()
    expect(useQueueStore().update).not.toHaveBeenCalled()
  })

  it('does not reload lists or reconnect the socket when the project changes without an active workspace', async () => {
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: null })
    await nextTick()
    setSelectedProjectId('proj-studio')
    await nextTick()

    expect(api.reconnectSocket).not.toHaveBeenCalled()
    expect(useWorkflowStore().syncWorkflows).not.toHaveBeenCalled()
    expect(useAssetsStore().invalidateAll).not.toHaveBeenCalled()
    expect(useQueueStore().update).not.toHaveBeenCalled()
  })

  it('skips loading projects while activeWorkspaceId is null and loads once when a workspace arrives', async () => {
    scope.stop()
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: null })
    vi.mocked(projectsApi.list).mockClear()

    scope = effectScope()
    scope.run(() => useProjectSelectionEffects())
    await nextTick()

    expect(projectsApi.list).not.toHaveBeenCalled()

    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-2' })
    await vi.waitFor(() => {
      expect(projectsApi.list).toHaveBeenCalledOnce()
    })
  })
})

it.for([false, true])(
  'does not fetch authenticated lists while signed out (assetsEnabled=%s)',
  async (assetsEnabled) => {
    vi.mocked(useFeatureFlags().flags).assetsEnabled = assetsEnabled
    vi.mocked(fetch).mockImplementation(async () => new Response('[]'))
    vi.spyOn(api, 'getHistory').mockResolvedValue([])
    vi.spyOn(api, 'fetchApi').mockResolvedValue(new Response('[]'))
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: null })
    setSelectedProjectId(undefined)

    const scope = effectScope()
    try {
      scope.run(() => useProjectSelectionEffects())
      await nextTick()
      expect(fetch).not.toHaveBeenCalled()
      expect(api.getHistory).not.toHaveBeenCalled()
      expect(api.fetchApi).not.toHaveBeenCalled()
    } finally {
      scope.stop()
    }
  },
)
