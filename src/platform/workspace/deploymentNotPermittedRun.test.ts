import { fromPartial } from '@total-typescript/shoehorn'
import { PromptExecutionError } from '@comfyorg/api-client/ComfyApi'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import type { WorkspaceDeploymentList } from '@/platform/workspace/api/workspaceApi'

import {
  currentProjectId,
  setSelectedProjectId,
} from '@/platform/remote/ingest/selectedProject'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { workspaceApi } from '@/platform/workspace/api/workspaceApi'
import {
  deploymentNotPermittedRefusal,
  handledDeploymentNotPermitted,
} from '@/platform/workspace/deploymentNotPermittedRun'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

vi.mock(import('@/platform/workspace/api/workspaceApi'))
vi.mock(import('@/platform/auth/composables/useCurrentUser'))

const distribution = vi.hoisted(() => ({ isCloud: true }))
vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return distribution.isCloud
  },
  isDesktop: false,
  isNightly: false,
}))

function makeRefusal(errorBody: Record<string, unknown>) {
  return new PromptExecutionError({ error: errorBody, node_errors: {} }, 400)
}

describe('deploymentNotPermittedRefusal', () => {
  it('parses shared_cloud refusal', () => {
    const error = makeRefusal({
      details: 'deployment_not_permitted',
      target: 'shared_cloud',
    })
    expect(deploymentNotPermittedRefusal(error)).toEqual({
      kind: 'shared_cloud',
    })
  })

  it('parses deployment_id refusal', () => {
    const error = makeRefusal({
      details: 'deployment_not_permitted',
      deployment_id: 'dep-other',
    })
    expect(deploymentNotPermittedRefusal(error)).toEqual({
      kind: 'deployment',
      deploymentId: 'dep-other',
    })
  })

  it('returns null for unrelated errors', () => {
    expect(
      deploymentNotPermittedRefusal(
        makeRefusal({ details: 'deployment_stopped' }),
      ),
    ).toBeNull()
  })
})

describe('handledDeploymentNotPermitted', () => {
  beforeEach(() => {
    setSelectedProjectId(undefined)
    distribution.isCloud = true
    Object.assign(useTeamWorkspaceStore(), {
      workspaceId: 'ws-1',
      activeWorkspaceId: 'ws-1',
    })
    vi.mocked(workspaceApi.listDeployments).mockResolvedValue({
      builds_visible: true,
      pick_required: false,
      items: [],
    } satisfies WorkspaceDeploymentList)
  })

  it('ignores the refusal when Projects is off', () => {
    const error = makeRefusal({
      details: 'deployment_not_permitted',
      target: 'shared_cloud',
    })
    expect(handledDeploymentNotPermitted(error, currentProjectId())).toBe(false)
    expect(workspaceApi.listDeployments).not.toHaveBeenCalled()
  })

  it('marks pick as needed, refreshes listing, and opens switcher when Projects is on', async () => {
    vi.spyOn(projectsApi, 'list').mockResolvedValue(listProjectsByRole.owner)
    await useProjectsStore().load()
    useProjectsStore().select(listProjectsByRole.owner.projects[1].id)
    await nextTick()

    vi.mocked(workspaceApi.listDeployments).mockResolvedValue({
      builds_visible: true,
      pick_required: false,
      items: [
        {
          deployment_id: 'dep-other',
          release_id: 'r-1',
          status: 'ready',
          can_start: false,
          created_at: '2026-10-01T00:00:00Z',
        },
      ],
      picked_deployment_id: 'dep-other',
      pick_source: 'browser',
    } satisfies WorkspaceDeploymentList)

    const store = useDeploymentPickStore()
    await store.load()
    store.switcherMounts = 1
    const asksBefore = store.switcherOpenAsks

    const error = makeRefusal({
      details: 'deployment_not_permitted',
      deployment_id: 'dep-other',
    })
    expect(handledDeploymentNotPermitted(error, currentProjectId())).toBe(true)
    expect(store.noPickReason).toBe('needsPick')
    expect(store.switcherOpenAsks).toBe(asksBefore + 1)
    expect(workspaceApi.listDeployments).toHaveBeenCalledTimes(2)
  })

  it('suppresses Comfy Cloud immediately on shared_cloud refusal and refreshes /projects', async () => {
    const updatedList = {
      ...listProjectsByRole.owner,
      projects: listProjectsByRole.owner.projects.map((p) =>
        p.is_default ? p : { ...p, shared_cloud_allowed: false },
      ),
    }
    let resolveRefresh: (value: typeof updatedList) => void = () => {}
    const listSpy = vi
      .spyOn(projectsApi, 'list')
      .mockResolvedValueOnce(listProjectsByRole.owner)
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveRefresh = resolve
        }),
      )
    await useProjectsStore().load()
    useProjectsStore().select(listProjectsByRole.owner.projects[1].id)
    await nextTick()

    const store = useDeploymentPickStore()
    await store.load()
    store.switcherMounts = 1
    expect(store.sharedCloudAllowed).toBe(true)

    const error = makeRefusal({
      details: 'deployment_not_permitted',
      target: 'shared_cloud',
    })
    expect(handledDeploymentNotPermitted(error, currentProjectId())).toBe(true)
    expect(store.sharedCloudAllowed).toBe(false)
    expect(listSpy).toHaveBeenCalledTimes(2)

    resolveRefresh(updatedList)
    await vi.waitFor(() => {
      expect(useProjectsStore().selectedProject?.shared_cloud_allowed).toBe(
        false,
      )
    })
    expect(store.sharedCloudAllowed).toBe(false)
  })

  it('still marks pick needed and refreshes in App mode, but returns false so the default error path runs', async () => {
    useWorkflowStore().activeWorkflow = fromPartial<
      NonNullable<ReturnType<typeof useWorkflowStore>['activeWorkflow']>
    >({ activeMode: 'app' })
    vi.spyOn(projectsApi, 'list').mockResolvedValue(listProjectsByRole.owner)
    await useProjectsStore().load()
    useProjectsStore().select(listProjectsByRole.owner.projects[1].id)
    await nextTick()

    const store = useDeploymentPickStore()
    await store.load()
    store.switcherMounts = 1
    const asksBefore = store.switcherOpenAsks

    const error = makeRefusal({
      details: 'deployment_not_permitted',
      target: 'shared_cloud',
    })
    expect(handledDeploymentNotPermitted(error, currentProjectId())).toBe(false)
    expect(store.noPickReason).toBe('noTargets')
    expect(store.sharedCloudAllowed).toBe(false)
    expect(store.switcherOpenAsks).toBe(asksBefore)
    expect(workspaceApi.listDeployments).toHaveBeenCalledTimes(2)
  })

  it('keeps Comfy Cloud suppressed when /projects refresh rejects, then shows it again after a fresh load with shared_cloud_allowed true', async () => {
    const listSpy = vi
      .spyOn(projectsApi, 'list')
      .mockResolvedValueOnce(listProjectsByRole.owner)
      .mockRejectedValueOnce(new Error('503'))
      .mockResolvedValueOnce(listProjectsByRole.owner)
    await useProjectsStore().load()
    useProjectsStore().select(listProjectsByRole.owner.projects[1].id)
    await nextTick()

    const store = useDeploymentPickStore()
    await store.load()
    store.switcherMounts = 1
    expect(store.sharedCloudAllowed).toBe(true)

    const error = makeRefusal({
      details: 'deployment_not_permitted',
      target: 'shared_cloud',
    })
    expect(handledDeploymentNotPermitted(error, currentProjectId())).toBe(true)
    await vi.waitFor(() => expect(listSpy).toHaveBeenCalledTimes(2))
    expect(store.sharedCloudAllowed).toBe(false)

    await useProjectsStore().load()
    expect(listSpy).toHaveBeenCalledTimes(3)
    expect(store.sharedCloudAllowed).toBe(true)
  })

  it('returns false in the default project so the normal error shows (4868094995)', async () => {
    vi.spyOn(projectsApi, 'list').mockResolvedValue(listProjectsByRole.owner)
    await useProjectsStore().load()
    await nextTick()

    const store = useDeploymentPickStore()
    await store.load()
    store.switcherMounts = 1

    const error = makeRefusal({
      details: 'deployment_not_permitted',
      target: 'shared_cloud',
    })
    expect(handledDeploymentNotPermitted(error, currentProjectId())).toBe(false)
    expect(store.noPickReason).toBeNull()
  })

  it('returns false when the refused deployment_id does not match the current pickedDeploymentId (4868094995)', async () => {
    vi.spyOn(projectsApi, 'list').mockResolvedValue(listProjectsByRole.owner)
    await useProjectsStore().load()
    useProjectsStore().select(listProjectsByRole.owner.projects[1].id)
    await nextTick()

    const store = useDeploymentPickStore()
    await store.load()
    store.switcherMounts = 1

    const error = makeRefusal({
      details: 'deployment_not_permitted',
      deployment_id: 'dep-stale',
    })
    expect(handledDeploymentNotPermitted(error, currentProjectId())).toBe(false)
    expect(workspaceApi.listDeployments).toHaveBeenCalledTimes(1)
  })

  it('returns false when switcherMounts > 0 but listing is not visible (4868094949)', async () => {
    vi.spyOn(projectsApi, 'list').mockResolvedValue(listProjectsByRole.owner)
    await useProjectsStore().load()
    useProjectsStore().select(listProjectsByRole.owner.projects[1].id)
    await nextTick()

    const store = useDeploymentPickStore()
    store.switcherMounts = 1
    expect(store.isVisible).toBe(false)

    const error = makeRefusal({
      details: 'deployment_not_permitted',
      target: 'shared_cloud',
    })
    expect(handledDeploymentNotPermitted(error, currentProjectId())).toBe(false)
  })

  it('ignores a refusal whose submitted project is no longer selected (4868113393)', async () => {
    vi.spyOn(projectsApi, 'list').mockResolvedValue(listProjectsByRole.owner)
    await useProjectsStore().load()
    useProjectsStore().select(listProjectsByRole.owner.projects[1].id)
    await nextTick()

    const store = useDeploymentPickStore()
    await store.load()
    store.switcherMounts = 1

    const error = makeRefusal({
      details: 'deployment_not_permitted',
      target: 'shared_cloud',
    })
    expect(handledDeploymentNotPermitted(error, undefined)).toBe(false)
    expect(store.noPickReason).toBeNull()
    expect(store.sharedCloudAllowed).toBe(true)
    expect(workspaceApi.listDeployments).toHaveBeenCalledTimes(1)
  })

  it('bails out before mutating store state when a shared_cloud refusal arrives in the default project (4868447672)', async () => {
    const listSpy = vi
      .spyOn(projectsApi, 'list')
      .mockResolvedValue(listProjectsByRole.owner)
    await useProjectsStore().load()
    await nextTick()

    const store = useDeploymentPickStore()
    await store.load()
    store.switcherMounts = 1

    const error = makeRefusal({
      details: 'deployment_not_permitted',
      target: 'shared_cloud',
    })
    expect(handledDeploymentNotPermitted(error, currentProjectId())).toBe(false)
    expect(store.sharedCloudAllowed).toBe(true)
    expect(store.noPickReason).toBeNull()
    expect(listSpy).toHaveBeenCalledTimes(1)
    expect(workspaceApi.listDeployments).toHaveBeenCalledTimes(1)
  })

  it('clears pickNotPermitted when a fresh listing confirms a valid Comfy Cloud pick (4868447672)', async () => {
    vi.spyOn(projectsApi, 'list').mockResolvedValue(listProjectsByRole.owner)
    await useProjectsStore().load()
    useProjectsStore().select(listProjectsByRole.owner.projects[1].id)
    await nextTick()

    const store = useDeploymentPickStore()
    await store.load()
    store.switcherMounts = 1

    const error = makeRefusal({
      details: 'deployment_not_permitted',
      target: 'shared_cloud',
    })
    expect(handledDeploymentNotPermitted(error, currentProjectId())).toBe(true)
    await vi.waitFor(() => {
      expect(store.sharedCloudAllowed).toBe(true)
    })

    await store.load()
    expect(store.noPickReason).toBeNull()
  })

  it('does not clear pickNotPermitted when a listing requested before the refusal answers afterward (4868480694)', async () => {
    vi.spyOn(projectsApi, 'list').mockResolvedValue(listProjectsByRole.owner)
    await useProjectsStore().load()
    useProjectsStore().select(listProjectsByRole.owner.projects[1].id)
    await nextTick()

    const validListing: WorkspaceDeploymentList = {
      builds_visible: true,
      pick_required: false,
      items: [
        {
          deployment_id: 'dep-other',
          release_id: 'r-1',
          status: 'ready',
          can_start: false,
          created_at: '2026-10-01T00:00:00Z',
        },
      ],
      picked_deployment_id: 'dep-other',
      pick_source: 'browser',
    }
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce(validListing)
    const store = useDeploymentPickStore()
    await store.load()
    store.switcherMounts = 1

    let resolvePreRefusal: (value: WorkspaceDeploymentList) => void = () => {}
    let resolvePostRefusal: (value: WorkspaceDeploymentList) => void = () => {}
    vi.mocked(workspaceApi.listDeployments)
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolvePreRefusal = resolve
        }),
      )
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolvePostRefusal = resolve
        }),
      )

    const preRefusalLoad = store.load()
    const error = makeRefusal({
      details: 'deployment_not_permitted',
      deployment_id: 'dep-other',
    })
    expect(handledDeploymentNotPermitted(error, currentProjectId())).toBe(true)
    expect(store.noPickReason).toBe('needsPick')

    resolvePreRefusal(validListing)
    await preRefusalLoad
    expect(store.noPickReason).toBe('needsPick')

    resolvePostRefusal(validListing)
    await vi.waitFor(() => {
      expect(store.noPickReason).toBeNull()
    })
  })
})
