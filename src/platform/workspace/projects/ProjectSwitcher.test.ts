import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import { i18n } from '@/i18n'
import { useAssetsStore } from '@/platform/assets/stores/assetsStore'
import { useQueueStore } from '@/platform/queue/stores/queueStore'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import ProjectSwitcher from '@/platform/workspace/projects/ProjectSwitcher.vue'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { api } from '@/scripts/api'

vi.mock(import('@/platform/distribution/types'), () => ({
  isCloud: true
}))

describe('ProjectSwitcher', () => {
  let listProjects: ReturnType<typeof vi.spyOn>

  beforeEach(() => {
    setSelectedProjectId(undefined)
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-1' })
    listProjects = vi.spyOn(projectsApi, 'list')
    vi.spyOn(api, 'reconnectSocket').mockResolvedValue(undefined)
    vi.spyOn(useWorkflowStore(), 'syncWorkflows').mockResolvedValue(undefined)
    vi.spyOn(useAssetsStore(), 'invalidateAll').mockResolvedValue(undefined)
    vi.spyOn(useQueueStore(), 'update').mockResolvedValue(undefined)
  })

  it('stays hidden when projects are not available', async () => {
    listProjects.mockRejectedValue(
      new WorkspaceApiError('Projects off', 403, 'projects_not_available')
    )

    render(ProjectSwitcher, { global: { plugins: [i18n] } })

    await waitFor(() => {
      expect(listProjects).toHaveBeenCalledOnce()
    })
    expect(screen.queryByTestId('project-switcher')).not.toBeInTheDocument()
  })

  it('shows the trigger without a Default badge when only the default project exists', async () => {
    const defaultOnly = {
      ...listProjectsByRole.owner,
      projects: [listProjectsByRole.owner.projects[0]],
      projects_in_use: false
    }
    listProjects.mockResolvedValue(defaultOnly)

    render(ProjectSwitcher, { global: { plugins: [i18n] } })

    const trigger = await screen.findByTestId('project-switcher-trigger')
    expect(trigger).toHaveTextContent('Project')
    expect(trigger).not.toHaveTextContent('Default')
  })

  it('calls select, reconnects the socket, and reloads dependent lists on switch', async () => {
    listProjects.mockResolvedValue(listProjectsByRole.owner)
    const user = userEvent.setup({ pointerEventsCheck: 0 })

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
    expect(api.reconnectSocket).toHaveBeenCalledOnce()
    expect(useWorkflowStore().syncWorkflows).toHaveBeenCalledOnce()
    expect(useAssetsStore().invalidateAll).toHaveBeenCalledOnce()
    expect(useQueueStore().update).toHaveBeenCalledOnce()
  })

  it('does not reload project lists when the workspace itself switches', async () => {
    listProjects.mockResolvedValue(listProjectsByRole.owner)

    render(ProjectSwitcher, { global: { plugins: [i18n] } })
    await screen.findByTestId('project-switcher-trigger')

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
})
