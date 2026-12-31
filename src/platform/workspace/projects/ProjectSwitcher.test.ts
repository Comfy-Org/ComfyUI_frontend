import { PromptExecutionError } from '@comfyorg/api-client/ComfyApi'
import type { ListProjectsResponse } from '@comfyorg/ingest-types'
import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { i18n } from '@/i18n'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import {
  listProjectsByRole,
  projectAsOwner,
} from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { handledDefaultProjectRunNotPermitted } from '@/platform/workspace/defaultProjectRunNotPermitted'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import ProjectSwitcher from '@/platform/workspace/projects/ProjectSwitcher.vue'
import { useProjectSwitchStore } from '@/platform/workspace/projects/projectSwitchStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { useWorkspaceStore } from '@/stores/workspaceStore'

vi.mock(import('firebase/auth'))
vi.mock(import('@/platform/distribution/types'), () => ({
  isCloud: true,
}))

describe('ProjectSwitcher', () => {
  let listProjects: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    setSelectedProjectId(undefined)
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-1' })
    useWorkflowStore().markTabsRestored()
    listProjects = vi.spyOn(projectsApi, 'list')
  })

  it('stays hidden when projects are not available', async () => {
    listProjects.mockRejectedValue(
      new WorkspaceApiError('Projects off', 403, 'projects_not_available'),
    )

    await useProjectsStore().load()
    render(ProjectSwitcher, { global: { plugins: [i18n] } })

    expect(screen.queryByTestId('project-switcher')).not.toBeInTheDocument()
  })

  it('shows the trigger without a Default badge when only the default project exists', async () => {
    const defaultOnly = {
      ...listProjectsByRole.owner,
      projects: [listProjectsByRole.owner.projects[0]],
      projects_in_use: false,
    }
    listProjects.mockResolvedValue(defaultOnly)

    await useProjectsStore().load()
    render(ProjectSwitcher, { global: { plugins: [i18n] } })

    const trigger = await screen.findByTestId('project-switcher-trigger')
    expect(trigger).toHaveTextContent('Project')
    expect(trigger).not.toHaveTextContent('Default')
  })

  it('shows the create item when the caller can create', async () => {
    listProjects.mockResolvedValue(listProjectsByRole.owner)
    const user = userEvent.setup({ pointerEventsCheck: 0 })

    await useProjectsStore().load()
    render(ProjectSwitcher, { global: { plugins: [i18n] } })

    await user.click(await screen.findByTestId('project-switcher-trigger'))

    expect(
      await screen.findByTestId('project-switcher-create'),
    ).toBeInTheDocument()
  })

  it('hides the create item when the caller cannot create', async () => {
    listProjects.mockResolvedValue(listProjectsByRole.viewer)
    const user = userEvent.setup({ pointerEventsCheck: 0 })

    await useProjectsStore().load()
    render(ProjectSwitcher, { global: { plugins: [i18n] } })

    await user.click(await screen.findByTestId('project-switcher-trigger'))
    await screen.findByRole('menuitemradio', { name: /^Studio/ })

    expect(
      screen.queryByTestId('project-switcher-create'),
    ).not.toBeInTheDocument()
  })

  it('shows a project a teammate created when the menu opens again', async () => {
    listProjects.mockResolvedValue(listProjectsByRole.owner)
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    await useProjectsStore().load()
    render(ProjectSwitcher, { global: { plugins: [i18n] } })
    const trigger = await screen.findByTestId('project-switcher-trigger')
    await user.click(trigger)
    await waitFor(() => expect(listProjects).toHaveBeenCalledTimes(2))
    await user.keyboard('{Escape}')
    listProjects.mockResolvedValue({
      ...listProjectsByRole.owner,
      projects: [
        ...listProjectsByRole.owner.projects,
        { ...projectAsOwner, id: 'proj-teammate', name: 'Teammate' },
      ],
    })

    await user.click(trigger)

    expect(
      await screen.findByRole('menuitemradio', { name: /^Teammate/ }),
    ).toBeInTheDocument()
  })

  it('keeps the shown projects while the reload is pending', async () => {
    listProjects.mockResolvedValue(listProjectsByRole.owner)
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    await useProjectsStore().load()
    render(ProjectSwitcher, { global: { plugins: [i18n] } })
    let finishReload!: (response: ListProjectsResponse) => void
    listProjects.mockReturnValue(
      new Promise<ListProjectsResponse>((resolve) => {
        finishReload = resolve
      }),
    )

    const trigger = await screen.findByTestId('project-switcher-trigger')
    await user.click(trigger)
    await user.keyboard('{Escape}')
    await user.click(trigger)

    expect(
      await screen.findByRole('menuitemradio', { name: /^Studio/ }),
    ).toBeInTheDocument()
    expect(listProjects).toHaveBeenCalledTimes(2)
    finishReload(listProjectsByRole.owner)
  })

  it('keeps the shown projects when the reload fails', async () => {
    listProjects.mockResolvedValue(listProjectsByRole.owner)
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    await useProjectsStore().load()
    render(ProjectSwitcher, { global: { plugins: [i18n] } })
    listProjects.mockRejectedValue(new Error('Network down'))

    await user.click(await screen.findByTestId('project-switcher-trigger'))
    await waitFor(() => expect(listProjects).toHaveBeenCalledTimes(2))

    expect(
      await screen.findByRole('menuitemradio', { name: /^Studio/ }),
    ).toBeInTheDocument()
  })

  it('opens the menu when something asks for the switcher', async () => {
    listProjects.mockResolvedValue(listProjectsByRole.owner)
    await useProjectsStore().load()
    render(ProjectSwitcher, { global: { plugins: [i18n] } })

    expect(useProjectsStore().switcherMounts).toBe(1)
    useProjectsStore().requestSwitcherOpen()

    expect(
      await screen.findByRole('menuitemradio', { name: /^Studio/ }),
    ).toBeInTheDocument()
  })

  it('opens a switcher that only mounts once focus mode is left', async () => {
    listProjects.mockResolvedValue(listProjectsByRole.editor)
    await useProjectsStore().load()
    const Topbar = defineComponent(
      () => () => (useWorkspaceStore().focusMode ? null : h(ProjectSwitcher)),
    )
    render(Topbar, { global: { plugins: [i18n] } })
    handledDefaultProjectRunNotPermitted(
      new PromptExecutionError(
        {
          error: {
            type: 'DEFAULT_PROJECT_RUN_NOT_PERMITTED',
            code: 'default_project_run_not_permitted',
            message: 'refused',
          },
        },
        403,
      ),
    )
    useWorkspaceStore().focusMode = true
    await nextTick()

    await useToast().toasts[0].actions[0].onClick()

    expect(
      await screen.findByRole('menuitemradio', { name: /^Studio/ }),
    ).toBeInTheDocument()
  })

  it('ignores a request made during a project switch', async () => {
    listProjects.mockResolvedValue(listProjectsByRole.owner)
    await useProjectsStore().load()
    useProjectSwitchStore().isSwitching = true
    render(ProjectSwitcher, { global: { plugins: [i18n] } })

    useProjectsStore().requestSwitcherOpen()
    await nextTick()

    expect(
      await screen.findByTestId('project-switcher-trigger'),
    ).toHaveAttribute('aria-expanded', 'false')
  })

  it('ignores a request made while projects are unavailable', async () => {
    listProjects.mockRejectedValueOnce(
      new WorkspaceApiError('Projects off', 403, 'projects_not_available'),
    )
    await useProjectsStore().load()
    render(ProjectSwitcher, { global: { plugins: [i18n] } })

    useProjectsStore().requestSwitcherOpen()
    await nextTick()
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-2' })
    listProjects.mockResolvedValue(listProjectsByRole.owner)
    await useProjectsStore().load()

    expect(
      await screen.findByTestId('project-switcher-trigger'),
    ).toHaveAttribute('aria-expanded', 'false')
  })

  it('switches projects via projectSwitchStore and updates the trigger label', async () => {
    listProjects.mockResolvedValue(listProjectsByRole.owner)
    const user = userEvent.setup({ pointerEventsCheck: 0 })

    await useProjectsStore().load()
    const switchSpy = vi
      .spyOn(useProjectSwitchStore(), 'switchTo')
      .mockImplementation(async (projectId) => {
        useProjectsStore().select(projectId)
        return true
      })
    render(ProjectSwitcher, { global: { plugins: [i18n] } })

    const trigger = await screen.findByTestId('project-switcher-trigger')

    await user.click(trigger)
    await user.click(
      await screen.findByRole('menuitemradio', { name: /^Studio/ }),
    )

    expect(switchSpy).toHaveBeenCalledWith('proj-studio')
    await waitFor(() => {
      expect(trigger).toHaveTextContent('Studio')
    })
  })

  it('catches switch errors and surfaces them through the error toast', async () => {
    listProjects.mockResolvedValue(listProjectsByRole.owner)
    const user = userEvent.setup({ pointerEventsCheck: 0 })
    const toastError = vi.spyOn(useToast(), 'error')

    await useProjectsStore().load()
    vi.spyOn(useProjectSwitchStore(), 'switchTo').mockRejectedValueOnce(
      new Error('Switch failed'),
    )
    render(ProjectSwitcher, { global: { plugins: [i18n] } })

    const trigger = await screen.findByTestId('project-switcher-trigger')
    await user.click(trigger)
    await user.click(
      await screen.findByRole('menuitemradio', { name: /^Studio/ }),
    )

    await waitFor(() => {
      expect(toastError).toHaveBeenCalledWith(expect.any(String), {
        description: 'Switch failed',
      })
    })
  })
})
