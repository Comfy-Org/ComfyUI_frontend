import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { i18n } from '@/i18n'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import ProjectSwitcher from '@/platform/workspace/projects/ProjectSwitcher.vue'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

vi.mock(import('@/platform/distribution/types'), () => ({
  isCloud: true
}))

describe('ProjectSwitcher', () => {
  let listProjects: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    setSelectedProjectId(undefined)
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-1' })
    listProjects = vi.spyOn(projectsApi, 'list')
  })

  it('stays hidden when projects are not available', async () => {
    listProjects.mockRejectedValue(
      new WorkspaceApiError('Projects off', 403, 'projects_not_available')
    )

    await useProjectsStore().load()
    render(ProjectSwitcher, { global: { plugins: [i18n] } })

    expect(screen.queryByTestId('project-switcher')).not.toBeInTheDocument()
  })

  it('shows the trigger without a Default badge when only the default project exists', async () => {
    const defaultOnly = {
      ...listProjectsByRole.owner,
      projects: [listProjectsByRole.owner.projects[0]],
      projects_in_use: false
    }
    listProjects.mockResolvedValue(defaultOnly)

    await useProjectsStore().load()
    render(ProjectSwitcher, { global: { plugins: [i18n] } })

    const trigger = await screen.findByTestId('project-switcher-trigger')
    expect(trigger).toHaveTextContent('Project')
    expect(trigger).not.toHaveTextContent('Default')
  })

  it('calls projectsStore.select and updates the trigger label on switch', async () => {
    listProjects.mockResolvedValue(listProjectsByRole.owner)
    const user = userEvent.setup({ pointerEventsCheck: 0 })

    await useProjectsStore().load()
    render(ProjectSwitcher, { global: { plugins: [i18n] } })

    const trigger = await screen.findByTestId('project-switcher-trigger')
    const selectSpy = vi.spyOn(useProjectsStore(), 'select')

    await user.click(trigger)
    await user.click(
      await screen.findByRole('menuitemradio', { name: /^Studio/ })
    )

    expect(selectSpy).toHaveBeenCalledWith('proj-studio')
    await waitFor(() => {
      expect(trigger).toHaveTextContent('Studio')
    })
  })
})
