import { reportError } from '@comfyorg/telemetry/reportError'
import { getActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick } from 'vue'

import type { WorkspaceDeploymentList } from '@/platform/workspace/api/workspaceApi'

import { useToast } from '@/components/ui/toast/toastStore'
import { useAssetsStore } from '@/platform/assets/stores/assetsStore'
import { useQueueStore } from '@/platform/queue/stores/queueStore'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import {
  ingestApiClient,
  setIngestApiAuth,
} from '@/platform/remote/ingest/ingestApi'
import {
  currentProjectId,
  setSelectedProjectId,
} from '@/platform/remote/ingest/selectedProject'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import {
  DEPLOYMENT_LISTING_BACKSTOP_MS,
  DEPLOYMENT_LISTING_NO_HINT_WAIT_MS,
} from '@/platform/workspace/api/deploymentListingTimeouts'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import {
  readDeploymentHint,
  setDeploymentHint,
} from '@/platform/workspace/deploymentHint'
import { switchToDeployment } from '@/platform/workspace/composables/useDeploymentSwitchGuard'
import { waitForDeploymentPick } from '@/platform/workspace/composables/waitForDeploymentPick'
import {
  hasPendingDeploymentSwitchProject,
  peekDeploymentSwitchProject,
} from '@/platform/workspace/deploymentSwitchProject'
import { reloadForDeploymentSwitch } from '@/platform/workspace/deploymentSwitchReload'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useProjectSelectionEffects } from '@/platform/workspace/projects/useProjectSelectionEffects'
import { showProjectDeploymentPickDialog } from '@/platform/workspace/showProjectDeploymentDialogs'
import {
  DEPLOYMENT_SWITCH_CANCELED,
  useDeploymentPickStore,
} from '@/platform/workspace/stores/deploymentPickStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { api } from '@/scripts/api'

vi.mock(import('@comfyorg/telemetry/reportError'), { spy: true })
vi.mock(import('@/platform/workspace/showProjectDeploymentDialogs'))
vi.mock(import('@/platform/distribution/types'), () => ({
  isCloud: true,
  isDesktop: false,
  isNightly: false,
}))

setIngestApiAuth({
  getWorkspaceAuthHeader: async () => ({ Authorization: 'Bearer token' }),
  getFirebaseAuthHeader: async () => ({ Authorization: 'Bearer firebase' }),
  attachRetryInterceptor: () => {},
})

const DEPLOYMENT = {
  deployment_id: 'dep-studio-1',
  deployment_name: 'staging',
  release_id: 'r-1',
  build_id: 'b-1',
  build_name: 'Studio Build',
  release_version: 1,
  status: 'ready' as const,
  can_start: false,
  created_at: '2026-10-01T00:00:00Z',
}

const LISTING: WorkspaceDeploymentList = {
  builds_visible: true,
  pick_required: false,
  items: [DEPLOYMENT],
  picked_deployment_id: DEPLOYMENT.deployment_id,
  pick_source: 'browser',
}

function resetFreshSession(workspaceId: string) {
  setSelectedProjectId(undefined)
  for (const store of [useDeploymentPickStore(), useProjectsStore()]) {
    store.$dispose()
    delete getActivePinia()?.state.value[store.$id]
  }
  Object.assign(useTeamWorkspaceStore(), {
    workspaceId,
    activeWorkspaceId: workspaceId,
  })
}

describe('project selection persistence across deployment-switch reload', () => {
  beforeEach(() => {
    sessionStorage.clear()
    setSelectedProjectId(undefined)
    Object.defineProperty(window, 'location', {
      value: { reload: vi.fn(), origin: 'http://localhost' },
      writable: true,
      configurable: true,
    })
    Object.assign(useTeamWorkspaceStore(), {
      workspaceId: 'ws-1',
      activeWorkspaceId: 'ws-1',
    })
  })

  it('restores the non-default project after reload and sends X-Comfy-Project-ID on the boot deployments request', async () => {
    const studioProject = listProjectsByRole.owner.projects[1]
    vi.spyOn(projectsApi, 'list').mockResolvedValue(listProjectsByRole.owner)
    const getSpy = vi.spyOn(ingestApiClient, 'get').mockResolvedValue({
      data: LISTING,
    })
    const putSpy = vi.spyOn(ingestApiClient, 'put').mockResolvedValue({
      data: undefined,
    })

    await useProjectsStore().load()
    useProjectsStore().select(studioProject.id)
    await useDeploymentPickStore().load()

    await useDeploymentPickStore().pickTarget(DEPLOYMENT.deployment_id)

    expect(putSpy).toHaveBeenCalledOnce()
    expect(hasPendingDeploymentSwitchProject()).toBe(true)

    resetFreshSession('ws-1')
    getSpy.mockClear()
    vi.spyOn(projectsApi, 'list').mockResolvedValue(listProjectsByRole.owner)

    await useDeploymentPickStore().loadOnce()

    expect(currentProjectId()).toBe(studioProject.id)
    expect(useProjectsStore().selectedProject?.id).toBe(studioProject.id)
    expect(hasPendingDeploymentSwitchProject()).toBe(false)
    const deploymentsCall = getSpy.mock.calls.find(([url]) =>
      url.includes('/workspaces/ws-1/deployments'),
    )
    expect(deploymentsCall).toBeDefined()
    expect(deploymentsCall?.[1]?.headers).toMatchObject({
      'X-Comfy-Project-ID': studioProject.id,
    })
  })

  it('ignores and clears a saved project belonging to another workspace', async () => {
    const studioProject = listProjectsByRole.owner.projects[1]
    reloadForDeploymentSwitch(() => {}, {
      workspaceId: 'ws-other',
      projectId: studioProject.id,
    })
    expect(hasPendingDeploymentSwitchProject()).toBe(true)

    resetFreshSession('ws-1')
    vi.spyOn(projectsApi, 'list').mockResolvedValue(listProjectsByRole.owner)

    await useProjectsStore().load()

    expect(currentProjectId()).toBeUndefined()
    expect(useProjectsStore().selectedProject?.is_default).toBe(true)
    expect(hasPendingDeploymentSwitchProject()).toBe(false)
  })

  it('ignores and clears a saved project id not in the loaded project list', async () => {
    reloadForDeploymentSwitch(() => {}, {
      workspaceId: 'ws-1',
      projectId: 'proj-deleted',
    })

    resetFreshSession('ws-1')
    vi.spyOn(projectsApi, 'list').mockResolvedValue(listProjectsByRole.owner)

    await useProjectsStore().load()

    expect(currentProjectId()).toBeUndefined()
    expect(useProjectsStore().selectedProject?.is_default).toBe(true)
    expect(hasPendingDeploymentSwitchProject()).toBe(false)
  })

  it('writes no project selection to sessionStorage when Projects is off', async () => {
    vi.spyOn(ingestApiClient, 'get').mockResolvedValue({ data: LISTING })
    vi.spyOn(ingestApiClient, 'put').mockResolvedValue({ data: undefined })

    await useDeploymentPickStore().load()
    await useDeploymentPickStore().pickTarget(DEPLOYMENT.deployment_id)

    expect(useProjectsStore().available).toBe(false)
    expect(hasPendingDeploymentSwitchProject()).toBe(false)
  })

  it('restores the non-default project after reload through switchToDeployment / landWhenAlreadyPicked', async () => {
    const studioProject = listProjectsByRole.owner.projects[1]
    const updatedDeployment = { ...DEPLOYMENT, release_id: 'r-2' }
    vi.spyOn(projectsApi, 'list').mockResolvedValue(listProjectsByRole.owner)
    const getSpy = vi
      .spyOn(ingestApiClient, 'get')
      .mockResolvedValueOnce({ data: LISTING })
      .mockResolvedValue({
        data: {
          ...LISTING,
          items: [updatedDeployment],
        },
      })

    await useProjectsStore().load()
    useProjectsStore().select(studioProject.id)
    await useDeploymentPickStore().load()
    await useDeploymentPickStore().load()

    await switchToDeployment(DEPLOYMENT.deployment_id, 'Studio Build')

    expect(hasPendingDeploymentSwitchProject()).toBe(true)

    resetFreshSession('ws-1')
    getSpy.mockClear()
    vi.spyOn(projectsApi, 'list').mockResolvedValue(listProjectsByRole.owner)

    await useDeploymentPickStore().loadOnce()

    expect(currentProjectId()).toBe(studioProject.id)
    expect(useProjectsStore().selectedProject?.id).toBe(studioProject.id)
    expect(hasPendingDeploymentSwitchProject()).toBe(false)
    const deploymentsCall = getSpy.mock.calls.find(([url]) =>
      url.includes('/workspaces/ws-1/deployments'),
    )
    expect(deploymentsCall?.[1]?.headers).toMatchObject({
      'X-Comfy-Project-ID': studioProject.id,
    })
  })

  it('keeps the saved project marker and retries /projects before booting /deployments on transient failure', async () => {
    vi.useFakeTimers()
    try {
      const studioProject = listProjectsByRole.owner.projects[1]
      reloadForDeploymentSwitch(() => {}, {
        workspaceId: 'ws-1',
        projectId: studioProject.id,
      })
      resetFreshSession('ws-1')

      const listProjectsSpy = vi
        .spyOn(projectsApi, 'list')
        .mockRejectedValueOnce(new Error('temporary outage'))
        .mockResolvedValueOnce(listProjectsByRole.owner)
      const getSpy = vi.spyOn(ingestApiClient, 'get').mockResolvedValue({
        data: LISTING,
      })

      const loading = useDeploymentPickStore().loadOnce()
      await vi.advanceTimersByTimeAsync(0)

      expect(hasPendingDeploymentSwitchProject()).toBe(true)
      expect(getSpy).not.toHaveBeenCalled()

      await vi.runAllTimersAsync()
      await loading

      expect(listProjectsSpy).toHaveBeenCalledTimes(2)
      expect(currentProjectId()).toBe(studioProject.id)
      expect(hasPendingDeploymentSwitchProject()).toBe(false)
      const deploymentsCall = getSpy.mock.calls.find(([url]) =>
        url.includes('/workspaces/ws-1/deployments'),
      )
      expect(deploymentsCall?.[1]?.headers).toMatchObject({
        'X-Comfy-Project-ID': studioProject.id,
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it('drops the reload marker when /projects fails across all retries so a later load does not restore mid-session (4868094955)', async () => {
    vi.useFakeTimers()
    try {
      const studioProject = listProjectsByRole.owner.projects[1]
      reloadForDeploymentSwitch(() => {}, {
        workspaceId: 'ws-1',
        projectId: studioProject.id,
      })
      resetFreshSession('ws-1')

      const listSpy = vi
        .spyOn(projectsApi, 'list')
        .mockRejectedValue(new Error('503'))
      const getSpy = vi.spyOn(ingestApiClient, 'get').mockResolvedValue({
        data: LISTING,
      })

      const loading = useDeploymentPickStore().loadOnce()
      await vi.runAllTimersAsync()
      await loading

      expect(hasPendingDeploymentSwitchProject()).toBe(false)
      expect(getSpy).not.toHaveBeenCalled()
      expect(useDeploymentPickStore().bootDeployment).toBeUndefined()

      listSpy.mockResolvedValueOnce(listProjectsByRole.owner)
      await useProjectsStore().load()
      expect(currentProjectId()).toBeUndefined()
    } finally {
      vi.useRealTimers()
    }
  })

  it('restores a single-target project at boot without triggering a second pickDeployment call', async () => {
    const privateProject = {
      ...listProjectsByRole.owner.projects[1],
      id: 'proj-single',
      name: 'Single Target',
      shared_cloud_allowed: false,
    }
    const projectsResponse = {
      ...listProjectsByRole.owner,
      projects: [listProjectsByRole.owner.projects[0], privateProject],
    }
    reloadForDeploymentSwitch(() => {}, {
      workspaceId: 'ws-1',
      projectId: privateProject.id,
    })
    resetFreshSession('ws-1')

    vi.spyOn(projectsApi, 'list').mockResolvedValue(projectsResponse)
    const getSpy = vi.spyOn(ingestApiClient, 'get').mockResolvedValue({
      data: LISTING,
    })
    const putSpy = vi.spyOn(ingestApiClient, 'put').mockResolvedValue({
      data: undefined,
    })

    await useDeploymentPickStore().loadOnce()

    expect(currentProjectId()).toBe(privateProject.id)
    expect(useDeploymentPickStore().pickedDeploymentId).toBe(
      DEPLOYMENT.deployment_id,
    )
    expect(useDeploymentPickStore().noPickReason).toBeNull()
    expect(putSpy).not.toHaveBeenCalled()
    const deploymentsCall = getSpy.mock.calls.find(([url]) =>
      url.includes('/workspaces/ws-1/deployments'),
    )
    expect(deploymentsCall?.[1]?.headers).toMatchObject({
      'X-Comfy-Project-ID': privateProject.id,
    })
  })

  it('scopes the boot deployment hint by workspace and project for non-default projects without affecting other projects or Projects off', async () => {
    localStorage.clear()
    const projectA = {
      ...listProjectsByRole.owner.projects[1],
      id: 'proj-a',
      name: 'Project A',
    }
    const projectB = {
      ...listProjectsByRole.owner.projects[1],
      id: 'proj-b',
      name: 'Project B',
    }
    vi.spyOn(projectsApi, 'list').mockResolvedValue({
      ...listProjectsByRole.owner,
      projects: [listProjectsByRole.owner.projects[0], projectA, projectB],
    })
    vi.spyOn(ingestApiClient, 'get').mockResolvedValue({ data: LISTING })

    await useProjectsStore().load()
    useProjectsStore().select(projectA.id)
    await useDeploymentPickStore().load()

    expect(readDeploymentHint('ws-1', projectA.id)).toBe('deployment')
    expect(readDeploymentHint('ws-1', projectB.id)).toBe('unknown')
    expect(readDeploymentHint('ws-1')).toBe('unknown')
  })

  it('waits for /projects instead of taking the workspace Comfy Cloud fast path when a reload project is pending', async () => {
    localStorage.clear()
    const studioProject = listProjectsByRole.owner.projects[1]
    setDeploymentHint('ws-1', null)
    setDeploymentHint('ws-1', DEPLOYMENT.deployment_id, studioProject.id)
    reloadForDeploymentSwitch(() => {}, {
      workspaceId: 'ws-1',
      projectId: studioProject.id,
    })
    resetFreshSession('ws-1')

    let resolveProjects: (
      value: typeof listProjectsByRole.owner,
    ) => void = () => {}
    vi.spyOn(projectsApi, 'list').mockReturnValueOnce(
      new Promise((resolve) => {
        resolveProjects = resolve
      }),
    )
    vi.spyOn(ingestApiClient, 'get').mockResolvedValue({ data: LISTING })

    const waiting = waitForDeploymentPick()
    await Promise.resolve()

    expect(useDeploymentPickStore().bootDeployment).toBeUndefined()

    resolveProjects(listProjectsByRole.owner)
    expect(await waiting).toBe(true)
    expect(useDeploymentPickStore().bootDeployment).toEqual(DEPLOYMENT)
  })

  it('still takes the Comfy Cloud fast path when Projects is off and no reload project is pending', async () => {
    localStorage.clear()
    setDeploymentHint('ws-1', null)
    resetFreshSession('ws-1')

    const getSpy = vi
      .spyOn(ingestApiClient, 'get')
      .mockResolvedValue({ data: LISTING })

    expect(await waitForDeploymentPick()).toBe(true)
    expect(useDeploymentPickStore().bootDeployment).toBeNull()
    expect(getSpy).not.toHaveBeenCalled()
  })

  it('peeks the pending reload marker to keep the long backstop for a project deployment hint (4868094974)', async () => {
    vi.useFakeTimers()
    try {
      localStorage.clear()
      const studioProject = listProjectsByRole.owner.projects[1]
      setDeploymentHint('ws-1', null)
      setDeploymentHint('ws-1', DEPLOYMENT.deployment_id, studioProject.id)
      reloadForDeploymentSwitch(() => {}, {
        workspaceId: 'ws-1',
        projectId: studioProject.id,
      })
      resetFreshSession('ws-1')

      let resolveDeployments: (value: {
        data: WorkspaceDeploymentList
      }) => void = () => {}
      vi.spyOn(projectsApi, 'list').mockResolvedValue(listProjectsByRole.owner)
      vi.spyOn(ingestApiClient, 'get').mockReturnValueOnce(
        new Promise((resolve) => {
          resolveDeployments = resolve
        }),
      )

      const waiting = waitForDeploymentPick()
      await vi.advanceTimersByTimeAsync(
        DEPLOYMENT_LISTING_NO_HINT_WAIT_MS + 100,
      )

      expect(useDeploymentPickStore().bootDeployment).toBeUndefined()

      resolveDeployments({ data: LISTING })
      expect(await waiting).toBe(true)
      expect(useDeploymentPickStore().bootDeployment).toEqual(DEPLOYMENT)
      expect(DEPLOYMENT_LISTING_BACKSTOP_MS).toBeGreaterThan(
        DEPLOYMENT_LISTING_NO_HINT_WAIT_MS,
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it.for([
    { label: 'single-target project', sharedCloudAllowed: false },
    { label: 'multi-target project', sharedCloudAllowed: true },
  ])(
    'does not treat boot marker restore as a user project switch with useProjectSelectionEffects mounted ($label) (4868447645)',
    async ({ sharedCloudAllowed }) => {
      const studioProject = {
        ...listProjectsByRole.owner.projects[1],
        shared_cloud_allowed: sharedCloudAllowed,
      }
      const projectsList = {
        ...listProjectsByRole.owner,
        projects: [listProjectsByRole.owner.projects[0], studioProject],
      }
      reloadForDeploymentSwitch(() => {}, {
        workspaceId: 'ws-1',
        projectId: studioProject.id,
      })
      resetFreshSession('ws-1')
      vi.mocked(window.location.reload).mockClear()

      vi.spyOn(api, 'reconnectSocket').mockResolvedValue(undefined)
      vi.spyOn(useWorkflowStore(), 'syncWorkflows').mockResolvedValue(undefined)
      vi.spyOn(useAssetsStore(), 'invalidateAll').mockResolvedValue(undefined)
      vi.spyOn(useQueueStore(), 'update').mockResolvedValue(undefined)
      vi.spyOn(projectsApi, 'list').mockResolvedValue(projectsList)
      const getSpy = vi.spyOn(ingestApiClient, 'get').mockResolvedValue({
        data: LISTING,
      })
      const putSpy = vi.spyOn(ingestApiClient, 'put').mockResolvedValue({
        data: undefined,
      })

      const scope = effectScope()
      try {
        scope.run(() => useProjectSelectionEffects())
        await useDeploymentPickStore().loadOnce()
        await nextTick()
        await Promise.resolve()

        expect(currentProjectId()).toBe(studioProject.id)
        expect(useDeploymentPickStore().bootDeployment).toEqual(DEPLOYMENT)
        expect(useDeploymentPickStore().noPickReason).toBeNull()
        const deploymentCalls = getSpy.mock.calls.filter(([url]) =>
          url.includes('/workspaces/ws-1/deployments'),
        )
        expect(deploymentCalls).toHaveLength(1)
        expect(putSpy).not.toHaveBeenCalled()
        expect(window.location.reload).not.toHaveBeenCalled()
        expect(showProjectDeploymentPickDialog).not.toHaveBeenCalled()
      } finally {
        scope.stop()
      }
    },
  )

  it('aborts before calling the server or writing the hint when persisting the reload marker fails (4868447656)', async () => {
    localStorage.clear()
    const studioProject = listProjectsByRole.owner.projects[1]
    vi.spyOn(projectsApi, 'list').mockResolvedValue(listProjectsByRole.owner)
    vi.spyOn(ingestApiClient, 'get').mockResolvedValue({
      data: { builds_visible: true, items: [DEPLOYMENT] },
    })
    const putSpy = vi.spyOn(ingestApiClient, 'put').mockResolvedValue({
      data: undefined,
    })

    await useProjectsStore().load()
    useProjectsStore().select(studioProject.id)
    await useDeploymentPickStore().load()

    vi.spyOn(window.sessionStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError')
    })

    const toastsBefore = useToast().toasts.length
    await useDeploymentPickStore().pick(DEPLOYMENT.deployment_id)

    expect(putSpy).not.toHaveBeenCalled()
    expect(readDeploymentHint('ws-1', studioProject.id)).toBe('cloud')
    expect(window.location.reload).not.toHaveBeenCalled()
    expect(useToast().toasts.length).toBe(toastsBefore + 1)
    expect(useToast().toasts.at(-1)?.kind).toBe('error')
  })

  it('skips hint write and reload when the active project changes while a pick request is in flight (4868447686)', async () => {
    localStorage.clear()
    const projectA = listProjectsByRole.owner.projects[1]
    const projectB = {
      ...projectA,
      id: 'proj-other',
      name: 'Other Project',
    }
    vi.spyOn(projectsApi, 'list').mockResolvedValue({
      ...listProjectsByRole.owner,
      projects: [listProjectsByRole.owner.projects[0], projectA, projectB],
    })
    vi.spyOn(ingestApiClient, 'get').mockResolvedValue({
      data: { builds_visible: true, items: [DEPLOYMENT] },
    })

    let resolvePut: () => void = () => {}
    vi.spyOn(ingestApiClient, 'put').mockReturnValueOnce(
      new Promise((resolve) => {
        resolvePut = () => resolve({ data: undefined })
      }),
    )

    await useProjectsStore().load()
    useProjectsStore().select(projectA.id)
    await useDeploymentPickStore().load()

    const picking = useDeploymentPickStore().pick(DEPLOYMENT.deployment_id)
    useProjectsStore().select(projectB.id)
    resolvePut()
    await picking

    expect(window.location.reload).not.toHaveBeenCalled()
    expect(readDeploymentHint('ws-1', projectB.id)).toBe('unknown')
    expect(hasPendingDeploymentSwitchProject()).toBe(false)
  })

  it('awaits the superseding in-flight /projects load without sleeping or issuing an extra request (4868447698)', async () => {
    vi.useFakeTimers()
    try {
      const studioProject = listProjectsByRole.owner.projects[1]
      reloadForDeploymentSwitch(() => {}, {
        workspaceId: 'ws-1',
        projectId: studioProject.id,
      })
      resetFreshSession('ws-1')

      let resolveFirst: (
        value: typeof listProjectsByRole.owner,
      ) => void = () => {}
      let resolveSecond: (
        value: typeof listProjectsByRole.owner,
      ) => void = () => {}
      const listSpy = vi
        .spyOn(projectsApi, 'list')
        .mockReturnValueOnce(
          new Promise((resolve) => {
            resolveFirst = resolve
          }),
        )
        .mockReturnValueOnce(
          new Promise((resolve) => {
            resolveSecond = resolve
          }),
        )
      vi.spyOn(ingestApiClient, 'get').mockResolvedValue({ data: LISTING })

      const booting = useDeploymentPickStore().loadOnce()
      const superseding = useProjectsStore().load()

      resolveFirst(listProjectsByRole.owner)
      resolveSecond(listProjectsByRole.owner)

      await superseding
      await booting

      expect(listSpy).toHaveBeenCalledTimes(2)
      expect(currentProjectId()).toBe(studioProject.id)
      expect(useDeploymentPickStore().bootDeployment).toEqual(DEPLOYMENT)
    } finally {
      vi.useRealTimers()
    }
  })

  it('reports failure_loading_projects only on the final failed boot restore retry (4868447705)', async () => {
    vi.useFakeTimers()
    try {
      const studioProject = listProjectsByRole.owner.projects[1]
      reloadForDeploymentSwitch(() => {}, {
        workspaceId: 'ws-1',
        projectId: studioProject.id,
      })
      resetFreshSession('ws-1')
      vi.mocked(reportError).mockClear()

      vi.spyOn(projectsApi, 'list').mockRejectedValue(new Error('503'))
      vi.spyOn(ingestApiClient, 'get').mockResolvedValue({ data: LISTING })

      const booting = useDeploymentPickStore().loadOnce()
      await vi.runAllTimersAsync()
      await booting

      const projectFailureReports = vi
        .mocked(reportError)
        .mock.calls.filter(
          ([, opts]) => opts.errorType === 'failure_loading_projects',
        )
      expect(projectFailureReports).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('ignores a failed pick error when the active project changed while the pick was in flight (4868739636)', async () => {
    const projectA = listProjectsByRole.owner.projects[1]
    const projectB = {
      ...projectA,
      id: 'proj-other',
      name: 'Other Project',
    }
    vi.spyOn(projectsApi, 'list').mockResolvedValue({
      ...listProjectsByRole.owner,
      projects: [listProjectsByRole.owner.projects[0], projectA, projectB],
    })
    vi.spyOn(ingestApiClient, 'get').mockResolvedValue({
      data: LISTING,
    })

    let rejectDelete: (err: unknown) => void = () => {}
    vi.spyOn(ingestApiClient, 'delete').mockReturnValueOnce(
      new Promise((_, reject) => {
        rejectDelete = reject
      }),
    )

    await useProjectsStore().load()
    useProjectsStore().select(projectA.id)
    const store = useDeploymentPickStore()
    await store.load()

    const picking = store.pickTarget(null)
    useProjectsStore().select(projectB.id)
    await store.reloadForProjectSwitch()

    rejectDelete(
      new WorkspaceApiError('Not permitted', 422, 'deployment_not_permitted'),
    )
    expect(await picking).toBe(DEPLOYMENT_SWITCH_CANCELED)

    expect(store.sharedCloudAllowed).toBe(true)
    expect(store.noPickReason).toBeNull()
    expect(hasPendingDeploymentSwitchProject()).toBe(false)
  })

  it('keeps a newer switch marker intact when an earlier project pick settles after a switch (4868924176)', async () => {
    const projectA = listProjectsByRole.owner.projects[1]
    const projectB = {
      ...projectA,
      id: 'proj-other',
      name: 'Other Project',
    }
    vi.spyOn(projectsApi, 'list').mockResolvedValue({
      ...listProjectsByRole.owner,
      projects: [listProjectsByRole.owner.projects[0], projectA, projectB],
    })
    vi.spyOn(ingestApiClient, 'get').mockResolvedValue({
      data: { builds_visible: true, items: [DEPLOYMENT] },
    })

    let resolvePutA: () => void = () => {}
    let resolvePutB: () => void = () => {}
    vi.spyOn(ingestApiClient, 'put')
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolvePutA = () => resolve({ data: undefined })
        }),
      )
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolvePutB = () => resolve({ data: undefined })
        }),
      )

    await useProjectsStore().load()
    useProjectsStore().select(projectA.id)
    const store = useDeploymentPickStore()
    await store.load()

    const pickA = store.pickTarget(DEPLOYMENT.deployment_id)
    useProjectsStore().select(projectB.id)
    await store.reloadForProjectSwitch()
    const pickB = store.pickTarget(DEPLOYMENT.deployment_id)
    expect(peekDeploymentSwitchProject()?.projectId).toBe(projectB.id)

    resolvePutA()
    await pickA
    expect(peekDeploymentSwitchProject()?.projectId).toBe(projectB.id)

    resolvePutB()
    await pickB
    expect(window.location.reload).toHaveBeenCalledOnce()
  })

  it('skips non-reloading setDefault state updates when the active project changed while in flight (4868924220)', async () => {
    const projectA = listProjectsByRole.owner.projects[1]
    const projectB = {
      ...projectA,
      id: 'proj-other',
      name: 'Other Project',
    }
    vi.spyOn(projectsApi, 'list').mockResolvedValue({
      ...listProjectsByRole.owner,
      projects: [listProjectsByRole.owner.projects[0], projectA, projectB],
    })
    const getSpy = vi.spyOn(ingestApiClient, 'get').mockResolvedValue({
      data: LISTING,
    })

    let resolveDefaultPut: () => void = () => {}
    vi.spyOn(ingestApiClient, 'put').mockReturnValueOnce(
      new Promise((resolve) => {
        resolveDefaultPut = () => resolve({ data: undefined })
      }),
    )

    await useProjectsStore().load()
    useProjectsStore().select(projectA.id)
    const store = useDeploymentPickStore()
    await store.load()

    const settingDefault = store.setDefault(DEPLOYMENT.deployment_id)
    useProjectsStore().select(projectB.id)
    await store.load()
    const getsBefore = getSpy.mock.calls.length

    resolveDefaultPut()
    expect(await settingDefault).toBe(DEPLOYMENT_SWITCH_CANCELED)
    expect(store.defaultDeploymentId).toBeNull()
    expect(getSpy.mock.calls.length).toBe(getsBefore)
  })

  it('does not write the reload marker a second time after a successful server pick (4868739642)', async () => {
    const studioProject = listProjectsByRole.owner.projects[1]
    vi.spyOn(projectsApi, 'list').mockResolvedValue(listProjectsByRole.owner)
    vi.spyOn(ingestApiClient, 'get').mockResolvedValue({
      data: { builds_visible: true, items: [DEPLOYMENT] },
    })

    let resolvePut: () => void = () => {}
    vi.spyOn(ingestApiClient, 'put').mockReturnValueOnce(
      new Promise((resolve) => {
        resolvePut = () => resolve({ data: undefined })
      }),
    )

    await useProjectsStore().load()
    useProjectsStore().select(studioProject.id)
    await useDeploymentPickStore().load()

    const picking = useDeploymentPickStore().pick(DEPLOYMENT.deployment_id)
    expect(hasPendingDeploymentSwitchProject()).toBe(true)

    vi.spyOn(window.sessionStorage, 'setItem').mockImplementation(() => {
      throw new DOMException('quota', 'QuotaExceededError')
    })

    const toastsBefore = useToast().toasts.length
    resolvePut()
    await picking

    expect(window.location.reload).toHaveBeenCalledOnce()
    expect(useToast().toasts.length).toBe(toastsBefore)
  })

  it('does not restore a leftover reload marker on a mid-session projectsStore.load() (4868739653)', async () => {
    const studioProject = listProjectsByRole.owner.projects[1]
    vi.spyOn(projectsApi, 'list').mockResolvedValue(listProjectsByRole.owner)
    await useProjectsStore().load()
    expect(currentProjectId()).toBeUndefined()

    reloadForDeploymentSwitch(() => {}, {
      workspaceId: 'ws-1',
      projectId: studioProject.id,
    })
    window.dispatchEvent(new Event('pointerdown'))
    expect(hasPendingDeploymentSwitchProject()).toBe(true)

    await useProjectsStore().load()
    expect(currentProjectId()).toBeUndefined()
  })

  it('rejects a stale pick across an A -> B -> A round trip via selection generation (4869176965)', async () => {
    const projectA = listProjectsByRole.owner.projects[1]
    const projectB = {
      ...projectA,
      id: 'proj-other',
      name: 'Other Project',
    }
    vi.spyOn(projectsApi, 'list').mockResolvedValue({
      ...listProjectsByRole.owner,
      projects: [listProjectsByRole.owner.projects[0], projectA, projectB],
    })
    vi.spyOn(ingestApiClient, 'get').mockResolvedValue({
      data: { builds_visible: true, items: [DEPLOYMENT] },
    })

    let resolvePutA: () => void = () => {}
    vi.spyOn(ingestApiClient, 'put').mockReturnValueOnce(
      new Promise((resolve) => {
        resolvePutA = () => resolve({ data: undefined })
      }),
    )

    await useProjectsStore().load()
    useProjectsStore().select(projectA.id)
    const store = useDeploymentPickStore()
    await store.load()

    const pickA = store.pickTarget(DEPLOYMENT.deployment_id)
    useProjectsStore().select(projectB.id)
    await store.reloadForProjectSwitch()
    useProjectsStore().select(projectA.id)
    await store.reloadForProjectSwitch()

    resolvePutA()
    await pickA

    expect(window.location.reload).not.toHaveBeenCalled()
  })

  it('clears switching phase when a mid-session /projects refresh turns Projects unavailable (4869176983)', async () => {
    const projectA = listProjectsByRole.owner.projects[1]
    vi.spyOn(projectsApi, 'list')
      .mockResolvedValueOnce(listProjectsByRole.owner)
      .mockRejectedValueOnce(
        new WorkspaceApiError('Not available', 403, 'projects_not_available'),
      )
    vi.spyOn(ingestApiClient, 'get').mockResolvedValue({
      data: { builds_visible: true, items: [DEPLOYMENT] },
    })

    let resolvePut: () => void = () => {}
    vi.spyOn(ingestApiClient, 'put').mockReturnValueOnce(
      new Promise((resolve) => {
        resolvePut = () => resolve({ data: undefined })
      }),
    )

    await useProjectsStore().load()
    useProjectsStore().select(projectA.id)
    const store = useDeploymentPickStore()
    await store.load()

    const picking = store.pickTarget(DEPLOYMENT.deployment_id)
    expect(store.isSwitching).toBe(true)

    await useProjectsStore().load()
    expect(useProjectsStore().available).toBe(false)

    resolvePut()
    await picking

    expect(store.isSwitching).toBe(false)
    expect(window.location.reload).not.toHaveBeenCalled()
  })

  it('keeps the newer A marker when an older A pick fails after an A -> B -> A round trip', async () => {
    const projectA = listProjectsByRole.owner.projects[1]
    const projectB = {
      ...projectA,
      id: 'proj-other',
      name: 'Other Project',
    }
    vi.spyOn(projectsApi, 'list').mockResolvedValue({
      ...listProjectsByRole.owner,
      projects: [listProjectsByRole.owner.projects[0], projectA, projectB],
    })
    vi.spyOn(ingestApiClient, 'get').mockResolvedValue({
      data: { builds_visible: true, items: [DEPLOYMENT] },
    })

    let rejectFirstA: (err: unknown) => void = () => {}
    let resolveSecondA: () => void = () => {}
    vi.spyOn(ingestApiClient, 'put')
      .mockReturnValueOnce(
        new Promise((_, reject) => {
          rejectFirstA = reject
        }),
      )
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveSecondA = () => resolve({ data: undefined })
        }),
      )

    await useProjectsStore().load()
    useProjectsStore().select(projectA.id)
    const store = useDeploymentPickStore()
    await store.load()

    const firstA = store.pickTarget(DEPLOYMENT.deployment_id)
    const firstToken = peekDeploymentSwitchProject()?.token
    expect(firstToken).toBeDefined()

    useProjectsStore().select(projectB.id)
    await store.reloadForProjectSwitch()
    useProjectsStore().select(projectA.id)
    await store.reloadForProjectSwitch()

    const secondA = store.pickTarget(DEPLOYMENT.deployment_id)
    const secondToken = peekDeploymentSwitchProject()?.token
    expect(secondToken).toBeDefined()
    expect(secondToken).not.toBe(firstToken)

    rejectFirstA(new Error('network'))
    expect(await firstA).toBe(DEPLOYMENT_SWITCH_CANCELED)
    expect(peekDeploymentSwitchProject()?.token).toBe(secondToken)

    resolveSecondA()
    expect(await secondA).toBeNull()
    expect(window.location.reload).toHaveBeenCalledOnce()
  })

  it('does not reload or toast when a stale pick fails through switchToDeployment', async () => {
    const projectA = listProjectsByRole.owner.projects[1]
    const projectB = {
      ...projectA,
      id: 'proj-other',
      name: 'Other Project',
    }
    vi.spyOn(projectsApi, 'list').mockResolvedValue({
      ...listProjectsByRole.owner,
      projects: [listProjectsByRole.owner.projects[0], projectA, projectB],
    })
    vi.spyOn(ingestApiClient, 'get')
      .mockResolvedValueOnce({
        data: { builds_visible: true, items: [DEPLOYMENT] },
      })
      .mockResolvedValueOnce({
        data: LISTING,
      })

    let rejectPut: (err: unknown) => void = () => {}
    vi.spyOn(ingestApiClient, 'put').mockReturnValueOnce(
      new Promise((_, reject) => {
        rejectPut = reject
      }),
    )

    await useProjectsStore().load()
    useProjectsStore().select(projectA.id)
    const store = useDeploymentPickStore()
    await store.load()
    expect(store.bootDeployment).toBeNull()

    const toastsBefore = useToast().toasts.length
    const switching = switchToDeployment(
      DEPLOYMENT.deployment_id,
      'Studio Build',
    )
    await vi.waitFor(() => {
      expect(store.isSwitching).toBe(true)
    })

    useProjectsStore().select(projectB.id)
    await store.reloadForProjectSwitch()
    expect(store.changeSinceBoot).toBe('deployment')

    rejectPut(new Error('stale failure'))
    await switching

    expect(window.location.reload).not.toHaveBeenCalled()
    expect(useToast().toasts.length).toBe(toastsBefore)
  })

  it('cancels pending project restoration when /projects is still pending at the boot deadline (4868725212)', async () => {
    vi.useFakeTimers()
    try {
      localStorage.clear()
      const studioProject = listProjectsByRole.owner.projects[1]
      reloadForDeploymentSwitch(() => {}, {
        workspaceId: 'ws-1',
        projectId: studioProject.id,
      })
      resetFreshSession('ws-1')

      let resolveProjects: (
        value: typeof listProjectsByRole.owner,
      ) => void = () => {}
      vi.spyOn(projectsApi, 'list').mockReturnValueOnce(
        new Promise((resolve) => {
          resolveProjects = resolve
        }),
      )
      vi.spyOn(ingestApiClient, 'get').mockResolvedValue({ data: LISTING })

      const waiting = waitForDeploymentPick()
      await vi.advanceTimersByTimeAsync(DEPLOYMENT_LISTING_NO_HINT_WAIT_MS)
      expect(await waiting).toBe(true)
      expect(hasPendingDeploymentSwitchProject()).toBe(false)
      expect(useDeploymentPickStore().bootDeployment).toBeNull()

      resolveProjects(listProjectsByRole.owner)
      await Promise.resolve()
      await Promise.resolve()

      expect(currentProjectId()).toBeUndefined()
      expect(useProjectsStore().selectedProject?.is_default).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })
})
