import type { Project } from '@comfyorg/ingest-types'
import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import enMessages from '@/locales/en/main.json'
import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import type {
  WorkspaceDeployment,
  WorkspaceDeploymentList,
} from '@/platform/workspace/api/workspaceApi'
import { workspaceApi } from '@/platform/workspace/api/workspaceApi'
import ProjectDeploymentPickDialogContent from '@/platform/workspace/components/dialogs/ProjectDeploymentPickDialogContent.vue'
import ProjectDeploymentUnavailableDialogContent from '@/platform/workspace/components/dialogs/ProjectDeploymentUnavailableDialogContent.vue'
import { useDeploymentPickAtBoot } from '@/platform/workspace/composables/useDeploymentPickAtBoot'
import { useUnreadyDeploymentRun } from '@/platform/workspace/composables/useUnreadyDeploymentRun'
import { confirmUnsavedWorkBeforeSwitch } from '@/platform/workspace/confirmUnsavedWorkBeforeSwitch'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import {
  trackRunTargetFallbackApplied,
  trackRunTargetRepicked,
  trackRunTargetUnavailable,
} from '@/platform/workspace/projects/projectsTelemetry'
import { useProjectSwitchStore } from '@/platform/workspace/projects/projectSwitchStore'
import {
  reconcileProjectDeploymentOnSwitch,
  snapshotDeploymentPick,
} from '@/platform/workspace/projects/reconcileProjectDeployment'
import {
  showProjectDeploymentPickDialog,
  showProjectDeploymentUnavailableDialog,
} from '@/platform/workspace/showProjectDeploymentDialogs'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

vi.mock(import('@/platform/workspace/api/workspaceApi'))
vi.mock(import('@/platform/workspace/confirmUnsavedWorkBeforeSwitch'))
vi.mock(import('@/platform/workspace/showProjectDeploymentDialogs'))
vi.mock(import('@/platform/workspace/projects/projectsTelemetry'), {
  spy: true,
})
vi.mock(import('@/platform/auth/composables/useCurrentUser'))
vi.mock(import('@/platform/distribution/types'), () => ({
  isCloud: true,
  isDesktop: false,
  isNightly: false,
}))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: enMessages },
})

const DEP_A: WorkspaceDeployment = {
  deployment_id: 'dep-a',
  deployment_name: 'production',
  release_id: 'r-a',
  build_id: 'b-a',
  build_name: 'Project A Build',
  release_version: 1,
  status: 'ready',
  can_start: false,
  created_at: '2026-10-01T00:00:00Z',
}

const DEP_B: WorkspaceDeployment = {
  deployment_id: 'dep-b',
  deployment_name: 'staging',
  release_id: 'r-b',
  build_id: 'b-b',
  build_name: 'Just Ready Studio',
  release_version: 1,
  status: 'ready',
  can_start: false,
  created_at: '2026-10-02T00:00:00Z',
}

function makeProject(overrides: Partial<Project>): Project {
  return {
    ...listProjectsByRole.owner.projects[1],
    is_default: false,
    shared_cloud_allowed: true,
    ...overrides,
  }
}

async function setupProjects(projects: Project[]) {
  vi.spyOn(projectsApi, 'list').mockResolvedValue({
    ...listProjectsByRole.owner,
    projects,
  })
  await useProjectsStore().load()
}

describe('reconcileProjectDeploymentOnSwitch', () => {
  const defaultProject = listProjectsByRole.owner.projects[0]
  const projectA = makeProject({
    id: 'proj-a',
    name: 'Studio A',
    shared_cloud_allowed: true,
  })
  const projectB = makeProject({
    id: 'proj-b',
    name: 'Studio B',
    shared_cloud_allowed: true,
  })
  const projectNoCloud = makeProject({
    id: 'proj-private',
    name: 'Private Lab',
    shared_cloud_allowed: false,
  })

  beforeEach(() => {
    sessionStorage.clear()
    setSelectedProjectId(undefined)
    vi.mocked(useCurrentUser).mockReturnValue({
      isApiKeyLogin: computed(() => false),
    } as ReturnType<typeof useCurrentUser>)
    Object.defineProperty(window, 'location', {
      value: { reload: vi.fn(), origin: 'http://localhost' },
      writable: true,
      configurable: true,
    })
    Object.assign(useTeamWorkspaceStore(), {
      workspaceId: 'ws-1',
      activeWorkspaceId: 'ws-1',
    })
    vi.mocked(workspaceApi.pickDeployment).mockResolvedValue()
    vi.mocked(workspaceApi.clearDeployment).mockResolvedValue()
    vi.mocked(confirmUnsavedWorkBeforeSwitch).mockResolvedValue(true)
    vi.mocked(showProjectDeploymentUnavailableDialog).mockResolvedValue()
  })

  it('opens the unavailable dialog when switching to a project that allows nothing (0 options)', async () => {
    await setupProjects([defaultProject, projectA, projectNoCloud])
    useProjectsStore().select(projectA.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [DEP_A],
      picked_deployment_id: DEP_A.deployment_id,
      pick_source: 'browser',
    } satisfies WorkspaceDeploymentList)
    await useDeploymentPickStore().load()

    const previousPick = snapshotDeploymentPick()
    useProjectsStore().select(projectNoCloud.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [],
    } satisfies WorkspaceDeploymentList)

    await reconcileProjectDeploymentOnSwitch(
      'ws-1',
      projectNoCloud.id,
      previousPick,
    )

    expect(
      showProjectDeploymentUnavailableDialog,
    ).toHaveBeenCalledExactlyOnceWith('Private Lab')
    expect(showProjectDeploymentPickDialog).not.toHaveBeenCalled()
    expect(useDeploymentPickStore().noPickReason).toBe('noTargets')
    expect(useDeploymentPickStore().deployments).toEqual([])
    await nextTick()
    expect(trackRunTargetUnavailable).toHaveBeenCalledExactlyOnceWith(
      'nothing_allowed',
    )
    expect(trackRunTargetRepicked).not.toHaveBeenCalled()
  })

  it('auto-picks without a dialog when switching to a project with exactly 1 option (deployment only)', async () => {
    await setupProjects([defaultProject, projectA, projectNoCloud])
    useProjectsStore().select(projectA.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [DEP_A],
      picked_deployment_id: DEP_A.deployment_id,
      pick_source: 'browser',
    } satisfies WorkspaceDeploymentList)
    await useDeploymentPickStore().load()

    const previousPick = snapshotDeploymentPick()
    useProjectsStore().select(projectNoCloud.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [DEP_B],
    } satisfies WorkspaceDeploymentList)

    await reconcileProjectDeploymentOnSwitch(
      'ws-1',
      projectNoCloud.id,
      previousPick,
    )

    expect(showProjectDeploymentPickDialog).not.toHaveBeenCalled()
    expect(showProjectDeploymentUnavailableDialog).not.toHaveBeenCalled()
    expect(workspaceApi.pickDeployment).toHaveBeenCalledExactlyOnceWith(
      'ws-1',
      { deployment_id: DEP_B.deployment_id },
    )
    expect(trackRunTargetRepicked).toHaveBeenCalledExactlyOnceWith({
      source: 'auto',
      optionCount: 1,
      outcome: 'picked',
    })
  })

  it('auto-picks Comfy Cloud without a dialog when switching from a deployment to a project with only Comfy Cloud', async () => {
    await setupProjects([defaultProject, projectA, projectB])
    useProjectsStore().select(projectA.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [DEP_A],
      picked_deployment_id: DEP_A.deployment_id,
      pick_source: 'browser',
    } satisfies WorkspaceDeploymentList)
    await useDeploymentPickStore().load()

    const previousPick = snapshotDeploymentPick()
    useProjectsStore().select(projectB.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [],
      gone_picked_deployment_id: DEP_A.deployment_id,
    } satisfies WorkspaceDeploymentList)

    await reconcileProjectDeploymentOnSwitch('ws-1', projectB.id, previousPick)

    expect(showProjectDeploymentPickDialog).not.toHaveBeenCalled()
    expect(workspaceApi.clearDeployment).toHaveBeenCalledExactlyOnceWith('ws-1')
  })

  it('opens Choose where to run when switching to a project with 2+ options and picks the chosen target', async () => {
    await setupProjects([defaultProject, projectA, projectB])
    useProjectsStore().select(projectA.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [DEP_A],
      picked_deployment_id: DEP_A.deployment_id,
      pick_source: 'browser',
    } satisfies WorkspaceDeploymentList)
    await useDeploymentPickStore().load()

    const previousPick = snapshotDeploymentPick()
    useProjectsStore().select(projectB.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [DEP_B],
      gone_picked_deployment_id: DEP_A.deployment_id,
    } satisfies WorkspaceDeploymentList)
    vi.mocked(showProjectDeploymentPickDialog).mockImplementationOnce(
      async () => {
        expect(useDeploymentPickStore().noPickReason).toBe('needsPick')
        return DEP_B.deployment_id
      },
    )

    await reconcileProjectDeploymentOnSwitch('ws-1', projectB.id, previousPick)

    expect(showProjectDeploymentPickDialog).toHaveBeenCalledExactlyOnceWith({
      projectName: 'Studio B',
      sharedCloudAllowed: true,
      deployments: [DEP_B],
    })
    expect(workspaceApi.pickDeployment).toHaveBeenCalledExactlyOnceWith(
      'ws-1',
      { deployment_id: DEP_B.deployment_id },
    )
    expect(
      useDeploymentPickStore().deployments.map((d) => d.deployment_id),
    ).toEqual([DEP_B.deployment_id])
    expect(trackRunTargetRepicked).toHaveBeenCalledExactlyOnceWith({
      source: 'dialog',
      optionCount: 2,
      outcome: 'picked',
    })
  })

  it('leaves nothing picked when the user chooses Not now in the re-pick dialog', async () => {
    await setupProjects([defaultProject, projectA, projectB])
    useProjectsStore().select(projectA.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [DEP_A],
      picked_deployment_id: DEP_A.deployment_id,
      pick_source: 'browser',
    } satisfies WorkspaceDeploymentList)
    await useDeploymentPickStore().load()

    const previousPick = snapshotDeploymentPick()
    useProjectsStore().select(projectB.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [DEP_B],
    } satisfies WorkspaceDeploymentList)
    vi.mocked(showProjectDeploymentPickDialog).mockResolvedValueOnce(undefined)

    await reconcileProjectDeploymentOnSwitch('ws-1', projectB.id, previousPick)

    expect(useDeploymentPickStore().noPickReason).toBe('needsPick')
    expect(workspaceApi.pickDeployment).not.toHaveBeenCalled()
    expect(workspaceApi.clearDeployment).not.toHaveBeenCalled()
    expect(trackRunTargetRepicked).toHaveBeenCalledExactlyOnceWith({
      source: 'dialog',
      optionCount: 2,
      outcome: 'not_now',
    })
  })

  it('does not prompt when switching from Comfy Cloud to a project that allows Comfy Cloud', async () => {
    await setupProjects([defaultProject, projectB])
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [DEP_A],
    } satisfies WorkspaceDeploymentList)
    await useDeploymentPickStore().load()

    const previousPick = snapshotDeploymentPick()
    useProjectsStore().select(projectB.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [DEP_B],
    } satisfies WorkspaceDeploymentList)

    await reconcileProjectDeploymentOnSwitch('ws-1', projectB.id, previousPick)

    expect(showProjectDeploymentPickDialog).not.toHaveBeenCalled()
    expect(showProjectDeploymentUnavailableDialog).not.toHaveBeenCalled()
    expect(useDeploymentPickStore().noPickReason).toBeNull()
  })

  it('drops the previous project listing and keeps Run blocked when the new project listing returns 503, then recovers on a later load', async () => {
    await setupProjects([defaultProject, projectA, projectB])
    useProjectsStore().select(projectA.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [DEP_A],
      picked_deployment_id: DEP_A.deployment_id,
      pick_source: 'browser',
    } satisfies WorkspaceDeploymentList)
    const store = useDeploymentPickStore()
    store.switcherMounts = 1
    await store.load()
    expect(store.pickedDeploymentId).toBe(DEP_A.deployment_id)

    const previousPick = snapshotDeploymentPick()
    useProjectsStore().select(projectB.id)
    vi.mocked(workspaceApi.listDeployments).mockRejectedValueOnce(
      new WorkspaceApiError('Service unavailable', 503),
    )

    await reconcileProjectDeploymentOnSwitch('ws-1', projectB.id, previousPick)

    expect(store.isVisible).toBe(false)
    expect(store.deployments).toEqual([])
    expect(store.pickedDeploymentId).toBeNull()
    expect(store.pickedDeployment).toBeNull()
    expect(store.noPickReason).toBe('needsPick')
    expect(useUnreadyDeploymentRun().unreadyReason.value).toBe('noPick')
    expect(showProjectDeploymentPickDialog).not.toHaveBeenCalled()

    vi.mocked(showProjectDeploymentPickDialog).mockResolvedValue(undefined)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [DEP_B],
      picked_deployment_id: DEP_B.deployment_id,
      pick_source: 'browser',
    } satisfies WorkspaceDeploymentList)

    await store.load()

    expect(store.isVisible).toBe(true)
    expect(store.deployments).toEqual([DEP_B])
    expect(store.pickedDeploymentId).toBe(DEP_B.deployment_id)
    expect(store.awaitingProjectListing).toBe(false)
    expect(store.noPickReason).toBe('needsPick')
    expect(useUnreadyDeploymentRun().unreadyReason.value).toBe('noPick')
  })

  it.for([403, 404])(
    'clears awaitingProjectListing and leaves Run unblocked in the hidden/refused state when the new project listing returns %i',
    async (status) => {
      await setupProjects([defaultProject, projectA, projectB])
      useProjectsStore().select(projectA.id)
      vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
        builds_visible: true,
        pick_required: false,
        items: [DEP_A],
        picked_deployment_id: DEP_A.deployment_id,
        pick_source: 'browser',
      } satisfies WorkspaceDeploymentList)
      const store = useDeploymentPickStore()
      store.switcherMounts = 1
      await store.load()

      const previousPick = snapshotDeploymentPick()
      useProjectsStore().select(projectB.id)
      vi.mocked(workspaceApi.listDeployments).mockRejectedValueOnce(
        new WorkspaceApiError('Refused', status),
      )

      await reconcileProjectDeploymentOnSwitch(
        'ws-1',
        projectB.id,
        previousPick,
      )

      expect(store.isVisible).toBe(false)
      expect(store.listingRefused).toBe(true)
      expect(store.awaitingProjectListing).toBe(false)
      expect(store.noPickReason).toBeNull()
      expect(useUnreadyDeploymentRun().unreadyReason.value).toBeNull()
      expect(showProjectDeploymentPickDialog).not.toHaveBeenCalled()
    },
  )

  it('drops the previous listing and keeps Run blocked when the new project listing rejects with a network error', async () => {
    await setupProjects([defaultProject, projectA, projectB])
    useProjectsStore().select(projectA.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [DEP_A],
      picked_deployment_id: DEP_A.deployment_id,
      pick_source: 'browser',
    } satisfies WorkspaceDeploymentList)
    const store = useDeploymentPickStore()
    store.switcherMounts = 1
    await store.load()

    const previousPick = snapshotDeploymentPick()
    useProjectsStore().select(projectB.id)
    vi.mocked(workspaceApi.listDeployments).mockRejectedValueOnce(
      new WorkspaceApiError('Network error'),
    )

    await reconcileProjectDeploymentOnSwitch('ws-1', projectB.id, previousPick)

    expect(store.isVisible).toBe(false)
    expect(store.listingRefused).toBe(false)
    expect(store.deployments).toEqual([])
    expect(store.awaitingProjectListing).toBe(true)
    expect(store.noPickReason).toBe('needsPick')
    expect(useUnreadyDeploymentRun().unreadyReason.value).toBe('noPick')
    expect(showProjectDeploymentPickDialog).not.toHaveBeenCalled()
  })

  it('refreshes the listing when picking a deployment returns 422 deployment_not_permitted', async () => {
    await setupProjects([defaultProject, projectB])
    useProjectsStore().select(projectB.id)
    vi.mocked(workspaceApi.listDeployments)
      .mockResolvedValueOnce({
        builds_visible: true,
        pick_required: false,
        items: [DEP_A, DEP_B],
      } satisfies WorkspaceDeploymentList)
      .mockResolvedValueOnce({
        builds_visible: true,
        pick_required: false,
        items: [DEP_B],
      } satisfies WorkspaceDeploymentList)
    vi.mocked(workspaceApi.pickDeployment).mockRejectedValueOnce(
      new WorkspaceApiError(
        'Deployment belongs to another project',
        422,
        'deployment_not_permitted',
      ),
    )

    await useDeploymentPickStore().load()
    const refusal = await useDeploymentPickStore().pick(DEP_A.deployment_id)

    expect(refusal).toBe('Deployment belongs to another project')
    await waitFor(() =>
      expect(
        useDeploymentPickStore().deployments.map((d) => d.deployment_id),
      ).toEqual([DEP_B.deployment_id]),
    )
  })

  it('refreshes the listing and projects when setDefault returns 422 deployment_not_permitted', async () => {
    const listProjectsSpy = vi.spyOn(projectsApi, 'list').mockResolvedValue({
      ...listProjectsByRole.owner,
      projects: [defaultProject, projectB],
    })
    await useProjectsStore().load()
    vi.mocked(workspaceApi.listDeployments)
      .mockResolvedValueOnce({
        builds_visible: true,
        pick_required: false,
        items: [DEP_A, DEP_B],
      } satisfies WorkspaceDeploymentList)
      .mockResolvedValueOnce({
        builds_visible: true,
        pick_required: false,
        items: [DEP_A],
      } satisfies WorkspaceDeploymentList)
    vi.mocked(workspaceApi.setDefaultDeployment).mockRejectedValueOnce(
      new WorkspaceApiError(
        'Workspace default applies in the default project alone',
        422,
        'deployment_not_permitted',
      ),
    )

    await useDeploymentPickStore().load()
    const refusal = await useDeploymentPickStore().setDefault(
      DEP_B.deployment_id,
    )

    expect(refusal).toBe(
      'Workspace default applies in the default project alone',
    )
    await waitFor(() => expect(listProjectsSpy).toHaveBeenCalledTimes(2))
    await waitFor(() =>
      expect(
        useDeploymentPickStore().deployments.map((d) => d.deployment_id),
      ).toEqual([DEP_A.deployment_id]),
    )
  })

  describe('honors pick_required from the scoped listing', () => {
    const foreignPick = {
      builds_visible: true,
      items: [DEP_B],
      picked_deployment_id: DEP_A.deployment_id,
      pick_source: 'browser',
      pick_required: true,
    } satisfies WorkspaceDeploymentList

    it('blocks Run in the default project when the browser pick belongs to another project', async () => {
      await setupProjects([defaultProject, projectA])
      useProjectsStore().select(defaultProject.id)
      await nextTick()
      vi.mocked(workspaceApi.listDeployments).mockResolvedValue(foreignPick)

      await useDeploymentPickStore().load()

      expect(useDeploymentPickStore().noPickReason).toBe('needsPick')
      expect(useUnreadyDeploymentRun().unreadyReason.value).toBe('noPick')
    })

    it('blocks Run in a shared-Cloud non-default project when the server requires a pick', async () => {
      await setupProjects([defaultProject, projectB])
      useProjectsStore().select(projectB.id)
      await nextTick()
      vi.mocked(workspaceApi.listDeployments).mockResolvedValue(foreignPick)

      await useDeploymentPickStore().load()

      expect(useDeploymentPickStore().noPickReason).toBe('needsPick')
      expect(useUnreadyDeploymentRun().unreadyReason.value).toBe('noPick')
    })

    it('keeps Run blocked after a refusal when the refreshed listing still requires a pick', async () => {
      await setupProjects([defaultProject, projectB])
      useProjectsStore().select(projectB.id)
      await nextTick()
      vi.mocked(workspaceApi.listDeployments).mockResolvedValue(foreignPick)
      await useDeploymentPickStore().load()

      useDeploymentPickStore().notePickNotPermitted()
      await useDeploymentPickStore().load()

      expect(useDeploymentPickStore().noPickReason).toBe('needsPick')
    })

    it('keeps the default-project Comfy Cloud fallback for a deleted pick', async () => {
      await setupProjects([defaultProject, projectB])
      useProjectsStore().select(defaultProject.id)
      await nextTick()
      vi.mocked(workspaceApi.listDeployments).mockResolvedValue({
        builds_visible: true,
        items: [DEP_B],
        gone_picked_deployment_id: 'dep-gone',
        pick_required: false,
      } satisfies WorkspaceDeploymentList)

      await useDeploymentPickStore().load()

      expect(useDeploymentPickStore().goneDeployment).toBe('pick')
      expect(useDeploymentPickStore().noPickReason).toBeNull()
    })
  })

  it('does not toast Comfy Cloud fallback or auto-clear gone pick at boot in a non-default project', async () => {
    await setupProjects([defaultProject, projectB])
    useProjectsStore().select(projectB.id)
    await nextTick()
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [DEP_B],
      gone_picked_deployment_id: 'dep-gone',
    } satisfies WorkspaceDeploymentList)

    await useDeploymentPickAtBoot()

    expect(useDeploymentPickStore().noPickReason).toBe('pickGone')
    expect(useToast().toasts).toEqual([])
    expect(workspaceApi.clearDeployment).not.toHaveBeenCalled()
    await nextTick()
    expect(trackRunTargetUnavailable).toHaveBeenCalledExactlyOnceWith(
      'pick_gone',
    )
    expect(trackRunTargetFallbackApplied).not.toHaveBeenCalled()
  })

  it('does not record a Comfy Cloud fallback while the default project still needs a pick', async () => {
    await setupProjects([defaultProject, projectB])
    useProjectsStore().select(defaultProject.id)
    await nextTick()
    useDeploymentPickStore().markNeedsPickAfterSwitch()
    vi.mocked(workspaceApi.listDeployments).mockResolvedValue({
      builds_visible: true,
      pick_required: false,
      items: [DEP_B],
      gone_picked_deployment_id: 'dep-gone',
    } satisfies WorkspaceDeploymentList)

    await useDeploymentPickStore().load()
    await nextTick()

    expect(useDeploymentPickStore().goneDeployment).toBe('pick')
    expect(useDeploymentPickStore().noPickReason).toBe('needsPick')
    expect(trackRunTargetFallbackApplied).not.toHaveBeenCalled()
  })

  it('records the Comfy Cloud fallback once when the default project pick is gone', async () => {
    await setupProjects([defaultProject, projectB])
    useProjectsStore().select(defaultProject.id)
    await nextTick()
    vi.mocked(workspaceApi.listDeployments).mockResolvedValue({
      builds_visible: true,
      pick_required: false,
      items: [DEP_B],
      gone_picked_deployment_id: 'dep-gone',
    } satisfies WorkspaceDeploymentList)

    await useDeploymentPickStore().load()
    await nextTick()
    await useDeploymentPickStore().load()
    await nextTick()

    expect(useDeploymentPickStore().goneDeployment).toBe('pick')
    expect(useDeploymentPickStore().noPickReason).toBeNull()
    expect(trackRunTargetFallbackApplied).toHaveBeenCalledOnce()
    expect(trackRunTargetUnavailable).not.toHaveBeenCalled()
  })

  it('guards auto-pick and dialog Done with confirmUnsavedWorkBeforeSwitch and keeps Run blocked when cancelled (4868094925)', async () => {
    await setupProjects([defaultProject, projectA, projectNoCloud, projectB])
    useProjectsStore().select(projectA.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [DEP_A],
      picked_deployment_id: DEP_A.deployment_id,
      pick_source: 'browser',
    } satisfies WorkspaceDeploymentList)
    await useDeploymentPickStore().load()

    const previousPick = snapshotDeploymentPick()
    useProjectsStore().select(projectNoCloud.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [DEP_B],
    } satisfies WorkspaceDeploymentList)
    vi.mocked(confirmUnsavedWorkBeforeSwitch).mockResolvedValueOnce(false)

    await reconcileProjectDeploymentOnSwitch(
      'ws-1',
      projectNoCloud.id,
      previousPick,
    )

    expect(confirmUnsavedWorkBeforeSwitch).toHaveBeenCalledOnce()
    expect(workspaceApi.pickDeployment).not.toHaveBeenCalled()
    expect(useDeploymentPickStore().noPickReason).toBe('needsPick')
    expect(trackRunTargetRepicked).toHaveBeenCalledExactlyOnceWith({
      source: 'auto',
      optionCount: 1,
      outcome: 'not_now',
    })
  })

  it('waits for projectSwitchStore.isSwitching to settle before auto-picking and reloading (4868094925)', async () => {
    await setupProjects([defaultProject, projectA, projectNoCloud])
    useProjectsStore().select(projectA.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [DEP_A],
      picked_deployment_id: DEP_A.deployment_id,
      pick_source: 'browser',
    } satisfies WorkspaceDeploymentList)
    await useDeploymentPickStore().load()

    const switchStore = useProjectSwitchStore()
    switchStore.isSwitching = true
    const previousPick = snapshotDeploymentPick()
    useProjectsStore().select(projectNoCloud.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [DEP_B],
    } satisfies WorkspaceDeploymentList)

    const reconciling = reconcileProjectDeploymentOnSwitch(
      'ws-1',
      projectNoCloud.id,
      previousPick,
    )
    await nextTick()
    await Promise.resolve()

    expect(workspaceApi.pickDeployment).not.toHaveBeenCalled()

    switchStore.isSwitching = false
    await reconciling

    expect(workspaceApi.pickDeployment).toHaveBeenCalledExactlyOnceWith(
      'ws-1',
      { deployment_id: DEP_B.deployment_id },
    )
  })

  it('reloads deployments on project switch even when the listing was idle or previously refused (4868094940)', async () => {
    await setupProjects([defaultProject, projectB])
    vi.mocked(workspaceApi.listDeployments).mockRejectedValueOnce(
      new WorkspaceApiError('Forbidden', 403),
    )
    const store = useDeploymentPickStore()
    await store.load()
    expect(store.isVisible).toBe(false)

    useProjectsStore().select(projectB.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [DEP_B],
      picked_deployment_id: DEP_B.deployment_id,
      pick_source: 'browser',
    } satisfies WorkspaceDeploymentList)

    await reconcileProjectDeploymentOnSwitch('ws-1', projectB.id, {
      kind: 'cloud',
    })

    expect(store.isVisible).toBe(true)
    expect(store.deployments).toEqual([DEP_B])
  })

  it('does not block Run when switching to the default project and its listing fails (4868094949)', async () => {
    await setupProjects([defaultProject, projectA])
    useProjectsStore().select(projectA.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [DEP_A],
      picked_deployment_id: DEP_A.deployment_id,
      pick_source: 'browser',
    } satisfies WorkspaceDeploymentList)
    const store = useDeploymentPickStore()
    store.switcherMounts = 1
    await store.load()

    const previousPick = snapshotDeploymentPick()
    useProjectsStore().select(defaultProject.id)
    vi.mocked(workspaceApi.listDeployments).mockRejectedValueOnce(
      new WorkspaceApiError('Service unavailable', 503),
    )

    await reconcileProjectDeploymentOnSwitch('ws-1', undefined, previousPick)

    expect(store.awaitingProjectListing).toBe(false)
    expect(store.noPickReason).toBeNull()
    expect(useUnreadyDeploymentRun().unreadyReason.value).toBeNull()
  })

  it('does not set pickNotPermitted on a refused attempt to pick a different deployment or on setDefault(null), and clears pickNotPermitted when a fresh listing confirms a valid pick (4868094960, 4868094986)', async () => {
    await setupProjects([defaultProject, projectB])
    useProjectsStore().select(projectB.id)
    const store = useDeploymentPickStore()
    vi.mocked(workspaceApi.listDeployments).mockResolvedValue({
      builds_visible: true,
      pick_required: false,
      items: [DEP_B],
      picked_deployment_id: DEP_B.deployment_id,
      pick_source: 'browser',
    } satisfies WorkspaceDeploymentList)
    await store.load()

    vi.mocked(workspaceApi.pickDeployment).mockRejectedValueOnce(
      new WorkspaceApiError('Other project', 422, 'deployment_not_permitted'),
    )
    await store.pick(DEP_A.deployment_id)
    expect(store.noPickReason).toBeNull()

    vi.mocked(workspaceApi.clearDefaultDeployment).mockRejectedValueOnce(
      new WorkspaceApiError(
        'Default project only',
        422,
        'deployment_not_permitted',
      ),
    )
    useProjectsStore().select(defaultProject.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [DEP_A],
      default_deployment_id: DEP_A.deployment_id,
    } satisfies WorkspaceDeploymentList)
    await store.load()
    await store.setDefault(null)
    expect(store.sharedCloudAllowed).toBe(true)
    expect(store.noPickReason).toBeNull()

    useProjectsStore().select(projectB.id)
    store.notePickNotPermitted()
    expect(store.noPickReason).toBe('needsPick')
    await store.load()
    expect(store.noPickReason).toBeNull()
  })

  it('ignores a stale in-flight listing from a previous project so it cannot set sawPickGone on the new project (4868094967)', async () => {
    await setupProjects([defaultProject, projectA, projectB])
    useProjectsStore().select(projectA.id)
    let resolveStale: (value: WorkspaceDeploymentList) => void = () => {}
    vi.mocked(workspaceApi.listDeployments)
      .mockReturnValueOnce(
        new Promise((resolve) => {
          resolveStale = resolve
        }),
      )
      .mockResolvedValueOnce({
        builds_visible: true,
        pick_required: false,
        items: [DEP_B],
        picked_deployment_id: DEP_B.deployment_id,
        pick_source: 'browser',
      } satisfies WorkspaceDeploymentList)

    const store = useDeploymentPickStore()
    const staleLoad = store.load()

    useProjectsStore().select(projectB.id)
    await store.reloadForProjectSwitch()

    resolveStale({
      builds_visible: true,
      pick_required: false,
      items: [],
      gone_picked_deployment_id: DEP_A.deployment_id,
    })
    await staleLoad

    expect(store.goneDeployment).toBeNull()
    expect(store.noPickReason).toBeNull()
    expect(store.pickedDeploymentId).toBe(DEP_B.deployment_id)
  })

  it('snapshots from bootDeployment across a quick A -> B -> C project switch (4868095003)', async () => {
    await setupProjects([defaultProject, projectA, projectB, projectNoCloud])
    useProjectsStore().select(projectA.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [DEP_A],
      picked_deployment_id: DEP_A.deployment_id,
      pick_source: 'browser',
    } satisfies WorkspaceDeploymentList)
    const store = useDeploymentPickStore()
    await store.load()
    expect(store.bootDeployment?.deployment_id).toBe(DEP_A.deployment_id)

    useProjectsStore().select(projectB.id)
    vi.mocked(workspaceApi.listDeployments).mockRejectedValueOnce(
      new WorkspaceApiError('503', 503),
    )
    await store.reloadForProjectSwitch()
    expect(store.pickedDeploymentId).toBeNull()

    expect(snapshotDeploymentPick()).toEqual({
      kind: 'deployment',
      id: DEP_A.deployment_id,
    })
  })

  it('snapshots as none when bootDeployment is still undefined (4868113406)', async () => {
    await setupProjects([defaultProject, projectA, projectB])
    useProjectsStore().select(projectA.id)
    const store = useDeploymentPickStore()
    expect(store.bootDeployment).toBeUndefined()

    expect(snapshotDeploymentPick()).toEqual({ kind: 'none' })
  })

  it('resumes target reconciliation after a transient listing failure before releasing the run block (4868113415)', async () => {
    await setupProjects([defaultProject, projectA, projectB])
    useProjectsStore().select(projectB.id)
    const store = useDeploymentPickStore()
    store.switcherMounts = 1

    vi.mocked(workspaceApi.listDeployments).mockRejectedValueOnce(
      new WorkspaceApiError('Service unavailable', 503),
    )

    await reconcileProjectDeploymentOnSwitch('ws-1', projectB.id, {
      kind: 'none',
    })

    expect(store.state.phase).toBe('hidden')
    expect(store.isVisible).toBe(false)
    expect(store.awaitingProjectListing).toBe(true)
    expect(useUnreadyDeploymentRun().unreadyReason.value).toBe('noPick')
    expect(showProjectDeploymentPickDialog).not.toHaveBeenCalled()

    vi.mocked(showProjectDeploymentPickDialog).mockResolvedValue(undefined)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [DEP_B],
    } satisfies WorkspaceDeploymentList)

    await store.load()

    expect(store.awaitingProjectListing).toBe(false)
    expect(store.noPickReason).toBe('needsPick')
    expect(useUnreadyDeploymentRun().unreadyReason.value).toBe('noPick')
    await vi.waitFor(() => {
      expect(showProjectDeploymentPickDialog).toHaveBeenCalledExactlyOnceWith({
        projectName: projectB.name,
        sharedCloudAllowed: true,
        deployments: [DEP_B],
      })
    })
  })

  it('reconciles when switching back to the default project if bootDeployment is not usable there (4868447665)', async () => {
    await setupProjects([defaultProject, projectA])
    useProjectsStore().select(projectA.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [DEP_A],
      picked_deployment_id: DEP_A.deployment_id,
      pick_source: 'browser',
    } satisfies WorkspaceDeploymentList)
    const store = useDeploymentPickStore()
    await store.load()
    const previousPick = snapshotDeploymentPick()

    useProjectsStore().select(defaultProject.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [DEP_B],
    } satisfies WorkspaceDeploymentList)
    vi.mocked(showProjectDeploymentPickDialog).mockResolvedValue(undefined)

    await reconcileProjectDeploymentOnSwitch('ws-1', undefined, previousPick)

    expect(showProjectDeploymentPickDialog).toHaveBeenCalledExactlyOnceWith({
      projectName: 'Project',
      sharedCloudAllowed: true,
      deployments: [DEP_B],
    })
    expect(store.noPickReason).toBe('needsPick')
    expect(useUnreadyDeploymentRun().unreadyReason.value).toBe('noPick')
  })

  it('does nothing when switching to the default project and the boot target is already usable there (4868447665)', async () => {
    await setupProjects([defaultProject, projectA])
    useProjectsStore().select(projectA.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [DEP_A],
    } satisfies WorkspaceDeploymentList)
    const store = useDeploymentPickStore()
    await store.load()
    const previousPick = snapshotDeploymentPick()

    useProjectsStore().select(defaultProject.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [DEP_B],
    } satisfies WorkspaceDeploymentList)

    await reconcileProjectDeploymentOnSwitch('ws-1', undefined, previousPick)

    expect(showProjectDeploymentPickDialog).not.toHaveBeenCalled()
    expect(workspaceApi.pickDeployment).not.toHaveBeenCalled()
    expect(workspaceApi.clearDeployment).not.toHaveBeenCalled()
  })

  it('keeps Run blocked when a Run-triggered second listing arrives before the initial project-switch listing (4868358993)', async () => {
    await setupProjects([defaultProject, projectA, projectB])
    useProjectsStore().select(projectA.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [DEP_A],
      picked_deployment_id: DEP_A.deployment_id,
      pick_source: 'browser',
    } satisfies WorkspaceDeploymentList)
    const store = useDeploymentPickStore()
    store.switcherMounts = 1
    await store.load()
    const previousPick = snapshotDeploymentPick()

    useProjectsStore().select(projectB.id)
    let resolveFirst: (value: WorkspaceDeploymentList) => void = () => {}
    let resolveSecond: (value: WorkspaceDeploymentList) => void = () => {}
    vi.mocked(workspaceApi.listDeployments)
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
    vi.mocked(showProjectDeploymentPickDialog).mockResolvedValue(undefined)

    const reconciling = reconcileProjectDeploymentOnSwitch(
      'ws-1',
      projectB.id,
      previousPick,
    )
    const runBlocked = useUnreadyDeploymentRun().openSwitcherInsteadOfRun(
      () => true,
    )

    resolveSecond({
      builds_visible: true,
      pick_required: false,
      items: [DEP_B],
    })
    expect(await runBlocked).toBe(true)
    expect(store.noPickReason).toBe('needsPick')

    resolveFirst({
      builds_visible: true,
      pick_required: false,
      items: [DEP_B],
    })
    await reconciling
    expect(showProjectDeploymentPickDialog).toHaveBeenCalledExactlyOnceWith({
      projectName: projectB.name,
      sharedCloudAllowed: true,
      deployments: [DEP_B],
    })
  })

  it('re-reads refreshed sharedCloudAllowed after waitForTabSwap during deferred recovery while keeping Run blocked (4868480688)', async () => {
    await setupProjects([defaultProject, projectNoCloud])
    useProjectsStore().select(projectNoCloud.id)
    const store = useDeploymentPickStore()
    store.switcherMounts = 1
    const switchStore = useProjectSwitchStore()
    switchStore.isSwitching = true

    vi.mocked(workspaceApi.listDeployments).mockRejectedValueOnce(
      new WorkspaceApiError('Service unavailable', 503),
    )
    await reconcileProjectDeploymentOnSwitch('ws-1', projectNoCloud.id, {
      kind: 'none',
    })

    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [],
    } satisfies WorkspaceDeploymentList)
    await store.load()

    expect(store.awaitingProjectListing).toBe(false)
    expect(useUnreadyDeploymentRun().unreadyReason.value).toBe('noPick')
    expect(showProjectDeploymentUnavailableDialog).not.toHaveBeenCalled()

    vi.spyOn(projectsApi, 'list').mockResolvedValueOnce({
      ...listProjectsByRole.owner,
      projects: [
        defaultProject,
        { ...projectNoCloud, shared_cloud_allowed: true },
      ],
    })
    await useProjectsStore().load()

    switchStore.isSwitching = false
    await vi.waitFor(() => {
      expect(window.location.reload).toHaveBeenCalledOnce()
    })
    expect(workspaceApi.clearDeployment).not.toHaveBeenCalled()
    expect(showProjectDeploymentUnavailableDialog).not.toHaveBeenCalled()
  })

  it('treats a Comfy Cloud boot as usable when switching from a no-pick project to a Cloud-only project (4868739658)', async () => {
    const projectCloudOnly = makeProject({
      id: 'proj-cloud-only',
      name: 'Cloud Only',
      shared_cloud_allowed: true,
    })
    await setupProjects([defaultProject, projectNoCloud, projectCloudOnly])
    useProjectsStore().select(projectNoCloud.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [],
    } satisfies WorkspaceDeploymentList)
    const store = useDeploymentPickStore()
    await store.load()
    expect(store.bootDeployment).toBeNull()
    expect(store.noPickReason).toBe('noTargets')

    const previousPick = snapshotDeploymentPick()
    expect(previousPick).toEqual({ kind: 'cloud' })

    useProjectsStore().select(projectCloudOnly.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [],
    } satisfies WorkspaceDeploymentList)

    await reconcileProjectDeploymentOnSwitch(
      'ws-1',
      projectCloudOnly.id,
      previousPick,
    )

    expect(workspaceApi.clearDeployment).not.toHaveBeenCalled()
    expect(window.location.reload).not.toHaveBeenCalled()
    expect(store.noPickReason).toBeNull()
  })

  it('blocks Run while a switch into the default project is in flight, then releases on failure (4868924211)', async () => {
    await setupProjects([defaultProject, projectA])
    useProjectsStore().select(projectA.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [DEP_A],
      picked_deployment_id: DEP_A.deployment_id,
      pick_source: 'browser',
    } satisfies WorkspaceDeploymentList)
    const store = useDeploymentPickStore()
    store.switcherMounts = 1
    await store.load()
    const previousPick = snapshotDeploymentPick()

    useProjectsStore().select(defaultProject.id)
    let rejectDefaultList: (err: unknown) => void = () => {}
    vi.mocked(workspaceApi.listDeployments).mockReturnValueOnce(
      new Promise((_, reject) => {
        rejectDefaultList = reject
      }),
    )

    const reconciling = reconcileProjectDeploymentOnSwitch(
      'ws-1',
      undefined,
      previousPick,
    )
    expect(store.noPickReason).toBe('needsPick')
    expect(useUnreadyDeploymentRun().unreadyReason.value).toBe('noPick')

    rejectDefaultList(new WorkspaceApiError('Service unavailable', 503))
    await reconciling

    expect(store.awaitingProjectListing).toBe(false)
    expect(store.noPickReason).toBeNull()
    expect(useUnreadyDeploymentRun().unreadyReason.value).toBeNull()
  })

  it('does not mark needsPickAfterSwitch on unsaved-work cancel if the project changed while the prompt was open (4868924236)', async () => {
    await setupProjects([defaultProject, projectA, projectNoCloud])
    useProjectsStore().select(projectA.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [DEP_A],
      picked_deployment_id: DEP_A.deployment_id,
      pick_source: 'browser',
    } satisfies WorkspaceDeploymentList)
    const store = useDeploymentPickStore()
    await store.load()
    const previousPick = snapshotDeploymentPick()

    useProjectsStore().select(projectNoCloud.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [DEP_B],
    } satisfies WorkspaceDeploymentList)

    let resolveConfirm: (confirmed: boolean) => void = () => {}
    vi.mocked(confirmUnsavedWorkBeforeSwitch).mockReturnValueOnce(
      new Promise((resolve) => {
        resolveConfirm = resolve
      }),
    )

    const reconciling = reconcileProjectDeploymentOnSwitch(
      'ws-1',
      projectNoCloud.id,
      previousPick,
    )
    await vi.waitFor(() => {
      expect(confirmUnsavedWorkBeforeSwitch).toHaveBeenCalledOnce()
    })

    useProjectsStore().select(defaultProject.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [DEP_A],
      picked_deployment_id: DEP_A.deployment_id,
      pick_source: 'browser',
    } satisfies WorkspaceDeploymentList)
    await store.reloadForProjectSwitch()
    expect(store.noPickReason).toBeNull()

    resolveConfirm(false)
    await reconciling

    expect(store.noPickReason).toBeNull()
  })

  it('reloads without PUT when choosing a target the browser already follows as workspace default (4868924248)', async () => {
    await setupProjects([defaultProject, projectA])
    useProjectsStore().select(projectA.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [DEP_A],
      picked_deployment_id: DEP_A.deployment_id,
      pick_source: 'browser',
    } satisfies WorkspaceDeploymentList)
    const store = useDeploymentPickStore()
    await store.load()
    const previousPick = snapshotDeploymentPick()

    useProjectsStore().select(defaultProject.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [DEP_B],
      picked_deployment_id: DEP_B.deployment_id,
      default_deployment_id: DEP_B.deployment_id,
      pick_source: 'workspace_default',
    } satisfies WorkspaceDeploymentList)
    vi.mocked(showProjectDeploymentPickDialog).mockResolvedValue(
      DEP_B.deployment_id,
    )

    await reconcileProjectDeploymentOnSwitch('ws-1', undefined, previousPick)

    expect(workspaceApi.pickDeployment).not.toHaveBeenCalled()
    expect(window.location.reload).toHaveBeenCalledOnce()
  })

  it('keeps reconciliation callback in the default project after a failed switch listing and re-blocks Run while tab swap is pending (4869176954, 4869287158)', async () => {
    await setupProjects([defaultProject, projectA])
    useProjectsStore().select(projectA.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [DEP_A],
      picked_deployment_id: DEP_A.deployment_id,
      pick_source: 'browser',
    } satisfies WorkspaceDeploymentList)
    const store = useDeploymentPickStore()
    store.switcherMounts = 1
    await store.load()
    const previousPick = snapshotDeploymentPick()

    const switchStore = useProjectSwitchStore()
    switchStore.isSwitching = true
    useProjectsStore().select(defaultProject.id)
    vi.mocked(workspaceApi.listDeployments).mockRejectedValueOnce(
      new WorkspaceApiError('Service unavailable', 503),
    )
    await reconcileProjectDeploymentOnSwitch('ws-1', undefined, previousPick)
    expect(store.noPickReason).toBeNull()

    vi.mocked(showProjectDeploymentPickDialog).mockResolvedValue(undefined)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValue({
      builds_visible: true,
      pick_required: false,
      items: [DEP_B],
    } satisfies WorkspaceDeploymentList)
    await store.load()

    expect(store.noPickReason).toBe('needsPick')
    expect(showProjectDeploymentPickDialog).not.toHaveBeenCalled()
    expect(
      await useUnreadyDeploymentRun().openSwitcherInsteadOfRun(() => true),
    ).toBe(true)

    switchStore.isSwitching = false
    await vi.waitFor(() => {
      expect(showProjectDeploymentPickDialog).toHaveBeenCalledExactlyOnceWith({
        projectName: 'Project',
        sharedCloudAllowed: true,
        deployments: [DEP_B],
      })
    })
    expect(store.noPickReason).toBe('needsPick')
  })

  it('reloads without DELETE when choosing Comfy Cloud and the browser already follows a workspace with no default (4869176973)', async () => {
    await setupProjects([defaultProject, projectA])
    useProjectsStore().select(projectA.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [DEP_A],
      picked_deployment_id: DEP_A.deployment_id,
      pick_source: 'browser',
    } satisfies WorkspaceDeploymentList)
    const store = useDeploymentPickStore()
    await store.load()
    const previousPick = snapshotDeploymentPick()

    useProjectsStore().select(defaultProject.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValueOnce({
      builds_visible: true,
      pick_required: false,
      items: [DEP_B],
    } satisfies WorkspaceDeploymentList)
    vi.mocked(showProjectDeploymentPickDialog).mockResolvedValue(null)

    await reconcileProjectDeploymentOnSwitch('ws-1', undefined, previousPick)

    expect(workspaceApi.clearDeployment).not.toHaveBeenCalled()
    expect(window.location.reload).toHaveBeenCalledOnce()
  })
})

describe('ProjectDeploymentPickDialogContent', () => {
  it('disables Done until a target is selected and supports Not now and long project names', async () => {
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    const onResult = vi.fn()
    const longName =
      'Spring 2027 product launch for Europe, Asia Pacific and Latin America'

    render(ProjectDeploymentPickDialogContent, {
      props: {
        projectName: longName,
        sharedCloudAllowed: true,
        deployments: [DEP_B],
        onResult,
      },
      global: { plugins: [i18n] },
    })

    expect(
      screen.getByText(
        `${longName} runs workflows in different places than your last project. Pick one to keep going.`,
      ),
    ).toBeInTheDocument()
    const doneButton = screen.getByTestId('project-deployment-pick-done')
    expect(doneButton).toBeDisabled()

    await user.click(screen.getByTestId('project-deployment-pick-not-now'))
    expect(onResult).toHaveBeenCalledWith(undefined)
  })
})

describe('ProjectDeploymentUnavailableDialogContent', () => {
  it.for([
    {
      caller: 'can add a deployment with the Run on menu on screen',
      level: 'write',
      writable: true,
      switcherMounts: 1,
      copy: 'Add a custom build from the Run on menu.',
    },
    {
      caller: 'can add a deployment with no Run on menu on screen',
      level: 'write',
      writable: true,
      switcherMounts: 0,
      copy: 'Add a custom build to this project to run here.',
    },
    {
      caller: 'can only view deployments',
      level: 'read',
      writable: true,
      switcherMounts: 1,
      copy: 'Ask a workspace admin to add one.',
    },
    {
      caller: 'is in a frozen project',
      level: 'write',
      writable: false,
      switcherMounts: 1,
      copy: 'Ask a workspace admin to add one.',
    },
  ] as const)(
    'tells a caller who $caller what to do, and closes on Got it',
    async ({ level, writable, switcherMounts, copy }) => {
      Object.assign(useTeamWorkspaceStore(), {
        workspaceId: 'ws-1',
        activeWorkspaceId: 'ws-1',
      })
      const studioB = makeProject({
        id: 'proj-b',
        name: 'Studio B',
        writable,
        permissions: { 'project.deployments': level },
      })
      await setupProjects([listProjectsByRole.owner.projects[0], studioB])
      useProjectsStore().select(studioB.id)
      vi.mocked(workspaceApi.listDeployments).mockResolvedValue({
        builds_visible: true,
        pick_required: false,
        items: [],
      })
      await useDeploymentPickStore().load()
      useDeploymentPickStore().switcherMounts = switcherMounts
      const user = userEvent.setup({ pointerEventsCheck: 0 })
      const onClose = vi.fn()

      render(ProjectDeploymentUnavailableDialogContent, {
        props: {
          projectName: 'Studio B',
          onClose,
        },
        global: { plugins: [i18n] },
      })

      expect(screen.getByText("Can't run here yet")).toBeInTheDocument()
      expect(
        screen.getByText(`Studio B has no places to run yet. ${copy}`),
      ).toBeInTheDocument()

      await user.click(
        screen.getByTestId('project-deployment-unavailable-got-it'),
      )
      expect(onClose).toHaveBeenCalledOnce()
    },
  )
})
