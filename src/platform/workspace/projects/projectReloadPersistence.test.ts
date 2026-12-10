import { getActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { WorkspaceDeploymentList } from '@/platform/workspace/api/workspaceApi'

import {
  ingestApiClient,
  setIngestApiAuth
} from '@/platform/remote/ingest/ingestApi'
import {
  currentProjectId,
  setSelectedProjectId
} from '@/platform/remote/ingest/selectedProject'
import {
  DEPLOYMENT_LISTING_BACKSTOP_MS,
  DEPLOYMENT_LISTING_NO_HINT_WAIT_MS
} from '@/platform/workspace/api/deploymentListingTimeouts'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import {
  readDeploymentHint,
  setDeploymentHint
} from '@/platform/workspace/deploymentHint'
import { switchToDeployment } from '@/platform/workspace/composables/useDeploymentSwitchGuard'
import { waitForDeploymentPick } from '@/platform/workspace/composables/waitForDeploymentPick'
import { hasPendingDeploymentSwitchProject } from '@/platform/workspace/deploymentSwitchProject'
import { reloadForDeploymentSwitch } from '@/platform/workspace/deploymentSwitchReload'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

setIngestApiAuth({
  getWorkspaceAuthHeader: async () => ({ Authorization: 'Bearer token' }),
  getFirebaseAuthHeader: async () => ({ Authorization: 'Bearer firebase' }),
  attachRetryInterceptor: () => {}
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
  created_at: '2026-10-01T00:00:00Z'
}

const LISTING: WorkspaceDeploymentList = {
  builds_visible: true,
  items: [DEPLOYMENT],
  picked_deployment_id: DEPLOYMENT.deployment_id,
  pick_source: 'browser'
}

function resetFreshSession(workspaceId: string) {
  setSelectedProjectId(undefined)
  for (const store of [useDeploymentPickStore(), useProjectsStore()]) {
    store.$dispose()
    delete getActivePinia()?.state.value[store.$id]
  }
  Object.assign(useTeamWorkspaceStore(), {
    workspaceId,
    activeWorkspaceId: workspaceId
  })
}

describe('project selection persistence across deployment-switch reload', () => {
  beforeEach(() => {
    sessionStorage.clear()
    setSelectedProjectId(undefined)
    Object.defineProperty(window, 'location', {
      value: { reload: vi.fn(), origin: 'http://localhost' },
      writable: true,
      configurable: true
    })
    Object.assign(useTeamWorkspaceStore(), {
      workspaceId: 'ws-1',
      activeWorkspaceId: 'ws-1'
    })
  })

  it('restores the non-default project after reload and sends X-Comfy-Project-ID on the boot deployments request', async () => {
    const studioProject = listProjectsByRole.owner.projects[1]
    vi.spyOn(projectsApi, 'list').mockResolvedValue(listProjectsByRole.owner)
    const getSpy = vi.spyOn(ingestApiClient, 'get').mockResolvedValue({
      data: LISTING
    })
    const putSpy = vi.spyOn(ingestApiClient, 'put').mockResolvedValue({
      data: undefined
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
      url.includes('/workspaces/ws-1/deployments')
    )
    expect(deploymentsCall).toBeDefined()
    expect(deploymentsCall?.[1]?.headers).toMatchObject({
      'X-Comfy-Project-ID': studioProject.id
    })
  })

  it('ignores and clears a saved project belonging to another workspace', async () => {
    const studioProject = listProjectsByRole.owner.projects[1]
    reloadForDeploymentSwitch(() => {}, {
      workspaceId: 'ws-other',
      projectId: studioProject.id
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
      projectId: 'proj-deleted'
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
          items: [updatedDeployment]
        }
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
      url.includes('/workspaces/ws-1/deployments')
    )
    expect(deploymentsCall?.[1]?.headers).toMatchObject({
      'X-Comfy-Project-ID': studioProject.id
    })
  })

  it('keeps the saved project marker and retries /projects before booting /deployments on transient failure', async () => {
    vi.useFakeTimers()
    try {
      const studioProject = listProjectsByRole.owner.projects[1]
      reloadForDeploymentSwitch(() => {}, {
        workspaceId: 'ws-1',
        projectId: studioProject.id
      })
      resetFreshSession('ws-1')

      const listProjectsSpy = vi
        .spyOn(projectsApi, 'list')
        .mockRejectedValueOnce(new Error('temporary outage'))
        .mockResolvedValueOnce(listProjectsByRole.owner)
      const getSpy = vi.spyOn(ingestApiClient, 'get').mockResolvedValue({
        data: LISTING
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
        url.includes('/workspaces/ws-1/deployments')
      )
      expect(deploymentsCall?.[1]?.headers).toMatchObject({
        'X-Comfy-Project-ID': studioProject.id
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
        projectId: studioProject.id
      })
      resetFreshSession('ws-1')

      const listSpy = vi
        .spyOn(projectsApi, 'list')
        .mockRejectedValue(new Error('503'))
      const getSpy = vi.spyOn(ingestApiClient, 'get').mockResolvedValue({
        data: LISTING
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
      shared_cloud_allowed: false
    }
    const projectsResponse = {
      ...listProjectsByRole.owner,
      projects: [listProjectsByRole.owner.projects[0], privateProject]
    }
    reloadForDeploymentSwitch(() => {}, {
      workspaceId: 'ws-1',
      projectId: privateProject.id
    })
    resetFreshSession('ws-1')

    vi.spyOn(projectsApi, 'list').mockResolvedValue(projectsResponse)
    const getSpy = vi.spyOn(ingestApiClient, 'get').mockResolvedValue({
      data: LISTING
    })
    const putSpy = vi.spyOn(ingestApiClient, 'put').mockResolvedValue({
      data: undefined
    })

    await useDeploymentPickStore().loadOnce()

    expect(currentProjectId()).toBe(privateProject.id)
    expect(useDeploymentPickStore().pickedDeploymentId).toBe(
      DEPLOYMENT.deployment_id
    )
    expect(useDeploymentPickStore().noPickReason).toBeNull()
    expect(putSpy).not.toHaveBeenCalled()
    const deploymentsCall = getSpy.mock.calls.find(([url]) =>
      url.includes('/workspaces/ws-1/deployments')
    )
    expect(deploymentsCall?.[1]?.headers).toMatchObject({
      'X-Comfy-Project-ID': privateProject.id
    })
  })

  it('scopes the boot deployment hint by workspace and project for non-default projects without affecting other projects or Projects off', async () => {
    localStorage.clear()
    const projectA = {
      ...listProjectsByRole.owner.projects[1],
      id: 'proj-a',
      name: 'Project A'
    }
    const projectB = {
      ...listProjectsByRole.owner.projects[1],
      id: 'proj-b',
      name: 'Project B'
    }
    vi.spyOn(projectsApi, 'list').mockResolvedValue({
      ...listProjectsByRole.owner,
      projects: [listProjectsByRole.owner.projects[0], projectA, projectB]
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
      projectId: studioProject.id
    })
    resetFreshSession('ws-1')

    let resolveProjects: (
      value: typeof listProjectsByRole.owner
    ) => void = () => {}
    vi.spyOn(projectsApi, 'list').mockReturnValueOnce(
      new Promise((resolve) => {
        resolveProjects = resolve
      })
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
        projectId: studioProject.id
      })
      resetFreshSession('ws-1')

      let resolveDeployments: (value: {
        data: WorkspaceDeploymentList
      }) => void = () => {}
      vi.spyOn(projectsApi, 'list').mockResolvedValue(listProjectsByRole.owner)
      vi.spyOn(ingestApiClient, 'get').mockReturnValueOnce(
        new Promise((resolve) => {
          resolveDeployments = resolve
        })
      )

      const waiting = waitForDeploymentPick()
      await vi.advanceTimersByTimeAsync(
        DEPLOYMENT_LISTING_NO_HINT_WAIT_MS + 100
      )

      expect(useDeploymentPickStore().bootDeployment).toBeUndefined()

      resolveDeployments({ data: LISTING })
      expect(await waiting).toBe(true)
      expect(useDeploymentPickStore().bootDeployment).toEqual(DEPLOYMENT)
      expect(DEPLOYMENT_LISTING_BACKSTOP_MS).toBeGreaterThan(
        DEPLOYMENT_LISTING_NO_HINT_WAIT_MS
      )
    } finally {
      vi.useRealTimers()
    }
  })
})
