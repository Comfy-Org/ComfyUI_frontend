import type { ListProjectsResponse } from '@comfyorg/ingest-types'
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

import { useAssetsStore } from '@/platform/assets/stores/assetsStore'
import { useQueueStore } from '@/platform/queue/stores/queueStore'
import {
  currentProjectId,
  setSelectedProjectId,
} from '@/platform/remote/ingest/selectedProject'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import {
  BOOT_PROJECT_WAIT_MS,
  useProjectsStore,
} from '@/platform/workspace/projects/projectsStore'
import { reconcileProjectDeploymentOnSwitch } from '@/platform/workspace/projects/reconcileProjectDeployment'
import { useProjectSelectionEffects } from '@/platform/workspace/projects/useProjectSelectionEffects'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { api } from '@/scripts/api'

const mockWorkspaceApi = vi.hoisted(() => ({ listDeployments: vi.fn() }))

vi.mock<unknown>(import('@/platform/workspace/api/workspaceApi'), () => ({
  workspaceApi: mockWorkspaceApi,
}))
vi.mock(import('@/composables/useFeatureFlags'))
vi.mock(import('@/platform/workspace/api/projectsApi'))
vi.mock(import('@/platform/workspace/projects/reconcileProjectDeployment'), {
  spy: true,
})

const restricted: ListProjectsResponse = {
  ...listProjectsByRole.editor,
  can_run_in_default_project: false,
}

describe('a restricted member landing', () => {
  let scope: EffectScope

  beforeEach(() => {
    setSelectedProjectId(undefined)
    Object.assign(useTeamWorkspaceStore(), {
      activeWorkspaceId: 'ws-1',
      workspaceId: 'ws-1',
      activeWorkspace: { id: 'ws-1', type: 'team' },
    })
    vi.spyOn(api, 'reconnectSocket').mockResolvedValue(undefined)
    vi.spyOn(api, 'discardPrefetchedNodeDefs')
    vi.spyOn(useWorkflowStore(), 'syncWorkflows').mockResolvedValue(undefined)
    vi.spyOn(useAssetsStore(), 'invalidateAll').mockResolvedValue(undefined)
    vi.spyOn(useQueueStore(), 'update').mockResolvedValue(undefined)
    vi.mocked(projectsApi.list).mockResolvedValue(restricted)
    sessionStorage.clear()
    scope = effectScope()
  })

  afterEach(() => {
    scope.stop()
  })

  it('starts in their project without asking where to run', async () => {
    scope.run(() => useProjectSelectionEffects())

    await vi.waitFor(() => {
      expect(currentProjectId()).toBe('proj-studio')
    })
    await nextTick()

    expect(api.reconnectSocket).toHaveBeenCalledOnce()
    expect(api.discardPrefetchedNodeDefs).toHaveBeenCalledOnce()
    expect(reconcileProjectDeploymentOnSwitch).not.toHaveBeenCalled()
  })

  it('lists deployments without waiting for projects in a personal workspace', async () => {
    Object.assign(useTeamWorkspaceStore(), {
      activeWorkspace: { id: 'ws-1', type: 'personal' },
    })
    vi.mocked(projectsApi.list).mockReturnValue(new Promise(() => {}))
    mockWorkspaceApi.listDeployments.mockResolvedValue({
      builds_visible: true,
      pick_required: false,
      items: [],
    })
    scope.run(() => useProjectSelectionEffects())

    await useDeploymentPickStore().loadOnce()

    expect(mockWorkspaceApi.listDeployments).toHaveBeenCalledOnce()
  })

  it('is moved before boot continues when projects answer in time', async () => {
    vi.useFakeTimers()
    onTestFinished(() => void vi.useRealTimers())
    vi.mocked(projectsApi.list).mockReturnValue(
      new Promise((resolve) => {
        setTimeout(() => resolve(restricted), BOOT_PROJECT_WAIT_MS - 1)
      }),
    )
    const store = useProjectsStore()
    void store.load()
    let movedTo: string | undefined = 'still waiting'
    void store.settleBootProject()?.then(() => {
      movedTo = currentProjectId()
    })

    await vi.advanceTimersByTimeAsync(BOOT_PROJECT_WAIT_MS - 1)

    expect(movedTo).toBe('proj-studio')
  })

  it('lists deployments only once their project is chosen', async () => {
    let listedIn: string | undefined = 'not listed'
    mockWorkspaceApi.listDeployments.mockImplementation(async () => {
      listedIn = currentProjectId()
      return { builds_visible: true, pick_required: false, items: [] }
    })
    scope.run(() => useProjectSelectionEffects())

    await useDeploymentPickStore().loadOnce()

    expect(listedIn).toBe('proj-studio')
  })
})
