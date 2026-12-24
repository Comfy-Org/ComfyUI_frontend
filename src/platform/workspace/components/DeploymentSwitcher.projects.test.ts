import { PromptExecutionError } from '@comfyorg/api-client/ComfyApi'
import type { Project } from '@comfyorg/ingest-types'
import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import enMessages from '@/locales/en/main.json'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import {
  currentProjectId,
  setSelectedProjectId,
} from '@/platform/remote/ingest/selectedProject'
import { useSettingStore } from '@/platform/settings/settingStore'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import type {
  WorkspaceDeployment,
  WorkspaceDeploymentList,
} from '@/platform/workspace/api/workspaceApi'
import { workspaceApi } from '@/platform/workspace/api/workspaceApi'
import { useUnreadyDeploymentRun } from '@/platform/workspace/composables/useUnreadyDeploymentRun'
import { handledDeploymentNotPermitted } from '@/platform/workspace/deploymentNotPermittedRun'
import { usePlatformFrameStore } from '@/platform/workspace/platformFrame/platformFrameStore'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { trackRunTargetRepicked } from '@/platform/workspace/projects/projectsTelemetry'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

import DeploymentSwitcher from './DeploymentSwitcher.vue'

vi.mock(import('@/composables/useFeatureFlags'))
vi.mock(import('@/platform/workspace/api/workspaceApi'))
vi.mock(import('@/platform/auth/composables/useCurrentUser'))
vi.mock(import('@/platform/workspace/showUnsavedWorkDialog'))
vi.mock(import('@/platform/workflow/core/services/workflowService'))
vi.mock(import('@/platform/workspace/projects/projectsTelemetry'), {
  spy: true,
})

const distribution = vi.hoisted(() => ({ isCloud: true }))
vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return distribution.isCloud
  },
  isDesktop: false,
  isNightly: false,
}))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: enMessages },
})

const STUDIO_DEP: WorkspaceDeployment = {
  deployment_id: 'dep-studio-1',
  deployment_name: 'staging',
  release_id: 'r-1',
  build_id: 'b-1',
  build_name: 'Just Ready Studio',
  release_version: 1,
  status: 'ready',
  can_start: false,
  created_at: '2026-10-01T00:00:00Z',
}

const OTHER_PROJECT_DEP: WorkspaceDeployment = {
  deployment_id: 'dep-other-1',
  deployment_name: 'production',
  release_id: 'r-2',
  build_id: 'b-2',
  build_name: 'Other Project Build',
  release_version: 3,
  status: 'ready',
  can_start: false,
  created_at: '2026-10-02T00:00:00Z',
}

function makeProject(overrides: Partial<Project> = {}): Project {
  return {
    ...listProjectsByRole.owner.projects[1],
    id: 'proj-studio-b',
    name: 'Studio B',
    is_default: false,
    shared_cloud_allowed: true,
    ...overrides,
  }
}

async function enableProjects(
  projects: Project[],
  selectedId?: string,
): Promise<void> {
  vi.spyOn(projectsApi, 'list').mockResolvedValue({
    ...listProjectsByRole.owner,
    projects,
  })
  await useProjectsStore().load()
  if (selectedId) {
    useProjectsStore().select(selectedId)
    await nextTick()
  }
}

function renderSwitcher(props: { onTeamPlan?: boolean } = {}) {
  const user = userEvent.setup({ pointerEventsCheck: 0 })
  render(DeploymentSwitcher, {
    props: { onTeamPlan: true, ...props },
    global: { plugins: [i18n] },
  })
  return user
}

async function openMenu(user: ReturnType<typeof userEvent.setup>) {
  const trigger = await screen.findByTestId('deployment-switcher-trigger')
  await user.click(trigger)
  return trigger
}

describe('DeploymentSwitcher project-scoped states', () => {
  beforeEach(() => {
    setSelectedProjectId(undefined)
    distribution.isCloud = true
    Object.defineProperty(window, 'location', {
      value: { reload: vi.fn(), origin: 'http://localhost' },
      writable: true,
      configurable: true,
    })
    vi.mocked(useFeatureFlags().flags).deploymentStartEnabled = true
    Object.assign(useTeamWorkspaceStore(), {
      workspaceId: 'ws-1',
      activeWorkspaceId: 'ws-1',
      activeWorkspace: { id: 'ws-1', role: 'owner' },
    })
    vi.spyOn(useSettingStore(), 'get').mockReturnValue(true)
    vi.mocked(workspaceApi.pickDeployment).mockResolvedValue(undefined)
    vi.mocked(workspaceApi.clearDeployment).mockResolvedValue(undefined)
  })

  it('keeps Projects-off behavior unchanged for gone pick and workspace default', async () => {
    const reply: WorkspaceDeploymentList = {
      builds_visible: true,
      pick_required: false,
      items: [STUDIO_DEP],
      gone_picked_deployment_id: 'dep-gone',
    }
    vi.mocked(workspaceApi.listDeployments).mockResolvedValue(reply)

    const user = renderSwitcher()
    const trigger = await openMenu(user)

    expect(useProjectsStore().available).toBe(false)
    expect(screen.queryByTestId('deployment-switcher-warning')).toBeNull()
    expect(trigger).toHaveAttribute(
      'aria-label',
      'Running on Comfy Cloud. Choose where this editor runs',
    )
    const notice = screen.getByTestId('deployment-switcher-notice')
    expect(notice).toHaveTextContent(
      'The deployment you picked no longer exists.',
    )
    expect(
      screen.getByTestId('deployment-switcher-notice-icon'),
    ).toBeInTheDocument()
    expect(screen.getByTestId('deployment-row-cloud')).toHaveAttribute(
      'aria-checked',
      'true',
    )
    expect(
      screen.getByTestId('deployment-switcher-default'),
    ).toBeInTheDocument()
    expect(useUnreadyDeploymentRun().unreadyReason.value).toBeNull()
  })

  it('falls back to Comfy Cloud on default project pick gone with R5h-6 copy and no notice icon', async () => {
    const defaultProject = listProjectsByRole.owner.projects[0]
    await enableProjects([defaultProject, makeProject()])
    vi.mocked(workspaceApi.listDeployments).mockResolvedValue({
      builds_visible: true,
      pick_required: false,
      items: [STUDIO_DEP],
      gone_picked_deployment_id: 'dep-gone',
    } satisfies WorkspaceDeploymentList)

    const user = renderSwitcher()
    const trigger = await screen.findByTestId('deployment-switcher-trigger')

    expect(screen.queryByTestId('deployment-switcher-warning')).toBeNull()
    expect(useUnreadyDeploymentRun().unreadyReason.value).toBeNull()

    await user.click(trigger)

    const notice = screen.getByTestId('deployment-switcher-notice')
    expect(notice).toHaveTextContent(
      'Defaulting to Comfy Cloud because the previous environment is not available.',
    )
    expect(screen.queryByTestId('deployment-switcher-notice-icon')).toBeNull()
    expect(screen.getByTestId('deployment-row-cloud')).toHaveAttribute(
      'aria-checked',
      'true',
    )
    expect(
      screen.getByTestId('deployment-switcher-default'),
    ).toBeInTheDocument()
  })

  it('lists Comfy Cloud and project deployments without Workspace default when shared_cloud_allowed is true (R2b)', async () => {
    const defaultProject = listProjectsByRole.owner.projects[0]
    const studioB = makeProject({ shared_cloud_allowed: true })
    await enableProjects([defaultProject, studioB], studioB.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValue({
      builds_visible: true,
      pick_required: false,
      items: [STUDIO_DEP],
      picked_deployment_id: STUDIO_DEP.deployment_id,
      pick_source: 'browser',
    } satisfies WorkspaceDeploymentList)

    const user = renderSwitcher()
    await openMenu(user)

    expect(screen.getByTestId('deployment-row-cloud')).toBeInTheDocument()
    expect(
      screen.getByTestId(`deployment-row-${STUDIO_DEP.deployment_id}`),
    ).toHaveAttribute('aria-checked', 'true')
    expect(screen.queryByTestId('deployment-switcher-default')).toBeNull()
    expect(
      screen.queryByTestId(`deployment-row-${OTHER_PROJECT_DEP.deployment_id}`),
    ).toBeNull()
  })

  it('hides Comfy Cloud and Workspace default when shared_cloud_allowed is false (R3b)', async () => {
    const defaultProject = listProjectsByRole.owner.projects[0]
    const studioB = makeProject({ shared_cloud_allowed: false })
    await enableProjects([defaultProject, studioB], studioB.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValue({
      builds_visible: true,
      pick_required: false,
      items: [STUDIO_DEP],
      picked_deployment_id: STUDIO_DEP.deployment_id,
      pick_source: 'browser',
    } satisfies WorkspaceDeploymentList)

    const user = renderSwitcher()
    await openMenu(user)

    expect(screen.queryByTestId('deployment-row-cloud')).toBeNull()
    expect(
      screen.getByTestId(`deployment-row-${STUDIO_DEP.deployment_id}`),
    ).toHaveAttribute('aria-checked', 'true')
    expect(screen.queryByTestId('deployment-switcher-default')).toBeNull()
    expect(useUnreadyDeploymentRun().unreadyReason.value).toBeNull()
  })

  it('gives non-default project pick gone no fallback, warning trigger, blocked Run, and pickGone notice (R5g-8)', async () => {
    const defaultProject = listProjectsByRole.owner.projects[0]
    const studioB = makeProject({ shared_cloud_allowed: true })
    await enableProjects([defaultProject, studioB], studioB.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValue({
      builds_visible: true,
      items: [STUDIO_DEP],
      gone_picked_deployment_id: 'dep-gone',
      pick_required: true,
    } satisfies WorkspaceDeploymentList)

    const user = renderSwitcher()
    const trigger = await screen.findByTestId('deployment-switcher-trigger')

    expect(
      screen.getByTestId('deployment-switcher-warning'),
    ).toBeInTheDocument()
    expect(trigger).toHaveAttribute(
      'aria-label',
      'The deployment you picked no longer exists.',
    )
    expect(useUnreadyDeploymentRun().unreadyReason.value).toBe('noPick')

    await user.click(trigger)

    const notice = screen.getByTestId('deployment-switcher-notice')
    expect(notice).toHaveTextContent(
      'The deployment you picked no longer exists.',
    )
    expect(
      screen.getByTestId('deployment-switcher-notice-icon'),
    ).toBeInTheDocument()
    expect(screen.getByTestId('deployment-row-cloud')).toHaveAttribute(
      'aria-checked',
      'false',
    )
    expect(
      screen.getByTestId(`deployment-row-${STUDIO_DEP.deployment_id}`),
    ).toHaveAttribute('aria-checked', 'false')

    await user.click(screen.getByTestId('deployment-row-cloud'))
    await waitFor(() =>
      expect(workspaceApi.clearDeployment).toHaveBeenCalledExactlyOnceWith(
        'ws-1',
      ),
    )
  })

  it('shows warning trigger, blocked Run, and pickNeeded notice after Not now (R5e-2 / R5g-7)', async () => {
    const defaultProject = listProjectsByRole.owner.projects[0]
    const studioB = makeProject({ shared_cloud_allowed: true })
    await enableProjects([defaultProject, studioB], studioB.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValue({
      builds_visible: true,
      pick_required: false,
      items: [STUDIO_DEP],
    } satisfies WorkspaceDeploymentList)

    const user = renderSwitcher()
    const trigger = await screen.findByTestId('deployment-switcher-trigger')
    useDeploymentPickStore().markNeedsPickAfterSwitch()
    await nextTick()

    expect(
      screen.getByTestId('deployment-switcher-warning'),
    ).toBeInTheDocument()
    expect(trigger).toHaveAttribute(
      'aria-label',
      'Pick where to run your workflows in this project.',
    )
    expect(useUnreadyDeploymentRun().unreadyReason.value).toBe('noPick')

    await user.click(trigger)

    const notice = screen.getByTestId('deployment-switcher-notice')
    expect(notice).toHaveTextContent(
      'Pick where to run your workflows in this project.',
    )
    expect(
      screen.getByTestId('deployment-switcher-notice-icon'),
    ).toBeInTheDocument()
    expect(screen.getByTestId('deployment-row-cloud')).toHaveAttribute(
      'aria-checked',
      'false',
    )
    expect(
      screen.getByTestId(`deployment-row-${STUDIO_DEP.deployment_id}`),
    ).toHaveAttribute('aria-checked', 'false')
  })

  it('records a menu re-pick after a project switch left nothing picked', async () => {
    const defaultProject = listProjectsByRole.owner.projects[0]
    const studioB = makeProject({ shared_cloud_allowed: true })
    await enableProjects([defaultProject, studioB], studioB.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValue({
      builds_visible: true,
      pick_required: false,
      items: [STUDIO_DEP],
    } satisfies WorkspaceDeploymentList)

    const user = renderSwitcher()
    await screen.findByTestId('deployment-switcher-trigger')
    useDeploymentPickStore().markNeedsPickAfterSwitch()
    await nextTick()
    await openMenu(user)
    await user.click(
      screen.getByTestId(`deployment-row-${STUDIO_DEP.deployment_id}`),
    )

    await waitFor(() =>
      expect(trackRunTargetRepicked).toHaveBeenCalledExactlyOnceWith({
        source: 'menu',
        optionCount: 2,
        outcome: 'picked',
      }),
    )
  })

  it('records a menu re-pick when the workspace-default deployment is chosen after a switch', async () => {
    const defaultProject = listProjectsByRole.owner.projects[0]
    await enableProjects([defaultProject], defaultProject.id)
    const otherDep = {
      ...STUDIO_DEP,
      deployment_id: 'dep-other',
      deployment_name: 'other',
    }
    vi.mocked(workspaceApi.listDeployments).mockResolvedValue({
      builds_visible: true,
      pick_required: false,
      items: [STUDIO_DEP, otherDep],
      default_deployment_id: STUDIO_DEP.deployment_id,
      picked_deployment_id: otherDep.deployment_id,
      pick_source: 'browser',
    } satisfies WorkspaceDeploymentList)

    const user = renderSwitcher()
    await screen.findByTestId('deployment-switcher-trigger')
    useDeploymentPickStore().markNeedsPickAfterSwitch()
    await nextTick()
    await openMenu(user)
    await user.click(
      screen.getByTestId(`deployment-row-${STUDIO_DEP.deployment_id}`),
    )

    await waitFor(() =>
      expect(trackRunTargetRepicked).toHaveBeenCalledExactlyOnceWith({
        source: 'menu',
        optionCount: 3,
        outcome: 'picked',
      }),
    )
  })

  it('does not record a menu re-pick for an ordinary pick', async () => {
    const defaultProject = listProjectsByRole.owner.projects[0]
    const studioB = makeProject({ shared_cloud_allowed: true })
    await enableProjects([defaultProject, studioB], studioB.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValue({
      builds_visible: true,
      pick_required: false,
      items: [STUDIO_DEP],
    } satisfies WorkspaceDeploymentList)

    const user = renderSwitcher()
    await openMenu(user)
    await user.click(
      screen.getByTestId(`deployment-row-${STUDIO_DEP.deployment_id}`),
    )

    await waitFor(() => expect(workspaceApi.pickDeployment).toHaveBeenCalled())
    expect(trackRunTargetRepicked).not.toHaveBeenCalled()
  })

  it.for([
    {
      caller: 'can add a deployment',
      level: 'write',
      tooltip:
        'Studio B has no places to run yet. Add a custom build from the Run on menu.',
      reason: 'noTargetsCanAdd',
      createItems: 1,
      empty:
        'No deployments in this project yet. Add one with Create a custom build below.',
    },
    {
      caller: 'can only view deployments',
      level: 'read',
      tooltip:
        'Studio B has no places to run yet. Ask a workspace admin to add one.',
      reason: 'noTargets',
      createItems: 0,
      empty:
        'No deployment is available for this project. Ask a workspace admin to add one.',
    },
  ] as const)(
    'shows warning trigger, blocked Run, and project empty copy when project allows nothing and the caller $caller',
    async ({ level, tooltip, reason, empty, createItems }) => {
      const defaultProject = listProjectsByRole.owner.projects[0]
      const studioB = makeProject({
        shared_cloud_allowed: false,
        permissions: { 'project.deployments': level },
      })
      await enableProjects([defaultProject, studioB], studioB.id)
      vi.mocked(workspaceApi.listDeployments).mockResolvedValue({
        builds_visible: true,
        pick_required: false,
        items: [],
      } satisfies WorkspaceDeploymentList)

      const user = renderSwitcher()
      const trigger = await screen.findByTestId('deployment-switcher-trigger')

      expect(
        screen.getByTestId('deployment-switcher-warning'),
      ).toBeInTheDocument()
      expect(trigger).toHaveAttribute('aria-label', tooltip)
      expect(useUnreadyDeploymentRun().unreadyReason.value).toBe(reason)

      await user.click(trigger)

      expect(screen.queryByTestId('deployment-switcher-notice')).toBeNull()
      expect(screen.queryByTestId('deployment-row-cloud')).toBeNull()
      expect(screen.getByTestId('deployment-switcher-empty')).toHaveTextContent(
        empty,
      )
      expect(
        screen.queryAllByRole('menuitem', { name: 'Create a custom build' }),
      ).toHaveLength(createItems)
    },
  )

  it('does not offer to create a build in a frozen project', async () => {
    const defaultProject = listProjectsByRole.owner.projects[0]
    const studioB = makeProject({
      writable: false,
      permissions: { 'project.deployments': 'write' },
    })
    await enableProjects([defaultProject, studioB], studioB.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValue({
      builds_visible: true,
      pick_required: false,
      items: [],
    } satisfies WorkspaceDeploymentList)

    const user = renderSwitcher()
    await openMenu(user)

    expect(
      screen.queryByRole('menuitem', { name: 'Create a custom build' }),
    ).toBeNull()
  })

  it('says the project has no deployments, and creates a build for that project', async () => {
    const defaultProject = listProjectsByRole.owner.projects[0]
    const studioB = makeProject()
    await enableProjects([defaultProject, studioB], studioB.id)
    vi.mocked(workspaceApi.listDeployments).mockResolvedValue({
      builds_visible: true,
      pick_required: false,
      items: [],
    } satisfies WorkspaceDeploymentList)
    const open = vi.spyOn(usePlatformFrameStore(), 'open').mockReturnValue(true)

    const user = renderSwitcher()
    await openMenu(user)
    expect(screen.getByTestId('deployment-switcher-empty')).toHaveTextContent(
      'No deployments in this project yet.',
    )
    await user.click(
      screen.getByRole('menuitem', { name: 'Create a custom build' }),
    )

    expect(open).toHaveBeenCalledWith(
      expect.objectContaining({ step: 'new', projectId: studioB.id }),
      'run_on_row',
    )
  })

  it('refreshes /projects and removes Comfy Cloud from the menu after a shared_cloud run refusal', async () => {
    const defaultProject = listProjectsByRole.owner.projects[0]
    const studioB = makeProject({ shared_cloud_allowed: true })
    const studioBNoCloud = { ...studioB, shared_cloud_allowed: false }
    const listSpy = vi
      .spyOn(projectsApi, 'list')
      .mockResolvedValueOnce({
        ...listProjectsByRole.owner,
        projects: [defaultProject, studioB],
      })
      .mockResolvedValueOnce({
        ...listProjectsByRole.owner,
        projects: [defaultProject, studioBNoCloud],
      })
    await useProjectsStore().load()
    useProjectsStore().select(studioB.id)
    await nextTick()

    vi.mocked(workspaceApi.listDeployments).mockResolvedValue({
      builds_visible: true,
      pick_required: false,
      items: [STUDIO_DEP],
    } satisfies WorkspaceDeploymentList)

    renderSwitcher()
    await screen.findByTestId('deployment-switcher-trigger')

    const refusal = new PromptExecutionError(
      {
        error: {
          details: 'deployment_not_permitted',
          target: 'shared_cloud',
        },
        node_errors: {},
      },
      400,
    )
    expect(handledDeploymentNotPermitted(refusal, currentProjectId())).toBe(
      true,
    )

    await waitFor(() => expect(listSpy).toHaveBeenCalledTimes(2))
    expect(useDeploymentPickStore().sharedCloudAllowed).toBe(false)
    expect(
      await screen.findByTestId(`deployment-row-${STUDIO_DEP.deployment_id}`),
    ).toBeInTheDocument()
    expect(screen.queryByTestId('deployment-row-cloud')).toBeNull()
  })

  it('refreshes /projects and removes Comfy Cloud from the menu after a 422 deployment_not_permitted pick refusal', async () => {
    const defaultProject = listProjectsByRole.owner.projects[0]
    const studioB = makeProject({ shared_cloud_allowed: true })
    const studioBNoCloud = { ...studioB, shared_cloud_allowed: false }
    const listSpy = vi
      .spyOn(projectsApi, 'list')
      .mockResolvedValueOnce({
        ...listProjectsByRole.owner,
        projects: [defaultProject, studioB],
      })
      .mockResolvedValueOnce({
        ...listProjectsByRole.owner,
        projects: [defaultProject, studioBNoCloud],
      })
    await useProjectsStore().load()
    useProjectsStore().select(studioB.id)
    await nextTick()

    vi.mocked(workspaceApi.listDeployments).mockResolvedValue({
      builds_visible: true,
      pick_required: false,
      items: [STUDIO_DEP],
      picked_deployment_id: STUDIO_DEP.deployment_id,
      pick_source: 'browser',
    } satisfies WorkspaceDeploymentList)
    vi.mocked(workspaceApi.clearDeployment).mockRejectedValueOnce(
      new WorkspaceApiError(
        'Comfy Cloud is not allowed',
        422,
        'deployment_not_permitted',
      ),
    )

    const user = renderSwitcher()
    await openMenu(user)
    await user.click(screen.getByTestId('deployment-row-cloud'))

    await waitFor(() => expect(listSpy).toHaveBeenCalledTimes(2))
    expect(useDeploymentPickStore().sharedCloudAllowed).toBe(false)

    await openMenu(user)
    expect(screen.queryByTestId('deployment-row-cloud')).toBeNull()
    expect(
      screen.getByTestId(`deployment-row-${STUDIO_DEP.deployment_id}`),
    ).toBeInTheDocument()
  })
})
