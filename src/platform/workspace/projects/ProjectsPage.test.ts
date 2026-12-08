import userEvent from '@testing-library/user-event'
import { render, screen, within } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import enMessages from '@/locales/en/main.json'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import ProjectsPage from '@/platform/workspace/projects/ProjectsPage.vue'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useDialogStore } from '@/stores/dialogStore'
import { useSidebarTabStore } from '@/stores/workspace/sidebarTabStore'

vi.mock(import('@/platform/workspace/api/projectsApi'))
vi.mock(import('@/platform/distribution/types'), () => ({
  isCloud: true
}))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: enMessages }
})

async function renderPage(list = listProjectsByRole.owner) {
  vi.mocked(projectsApi.list).mockResolvedValue(list)
  await useProjectsStore().load()
  const user = userEvent.setup()
  const utils = render(ProjectsPage, { global: { plugins: [i18n] } })
  return { user, ...utils }
}

beforeEach(() => {
  vi.mocked(useDialogStore().showDialog).mockReturnValue(undefined!)
})

describe('ProjectsPage', () => {
  it('shows the default project as "Project" with a Default badge and lists other projects as plain text', async () => {
    await renderPage()

    expect(
      screen.getByRole('heading', { name: 'Projects' })
    ).toBeInTheDocument()

    const defaultRow = screen.getByTestId('project-row-proj-default')
    expect(within(defaultRow).getByText('Project')).toBeInTheDocument()
    expect(
      within(defaultRow).queryByRole('button', { name: 'Project' })
    ).not.toBeInTheDocument()
    expect(within(defaultRow).getByText('Default')).toBeInTheDocument()

    const studioRow = screen.getByTestId('project-row-proj-studio')
    expect(within(studioRow).getByText('Studio')).toBeInTheDocument()
    expect(
      within(studioRow).queryByRole('button', { name: 'Studio' })
    ).not.toBeInTheDocument()
    expect(within(studioRow).queryByText('Default')).not.toBeInTheDocument()
  })

  it('opens the create project dialog when New project is clicked', async () => {
    const { user } = await renderPage()

    await user.click(screen.getByRole('button', { name: 'New project' }))

    expect(useDialogStore().showDialog).toHaveBeenCalledWith(
      expect.objectContaining({
        key: 'project-form',
        props: expect.objectContaining({ project: undefined })
      })
    )
  })

  it('hides the New project button when the user cannot create projects', async () => {
    await renderPage(listProjectsByRole.runner)

    expect(
      screen.queryByRole('button', { name: 'New project' })
    ).not.toBeInTheDocument()
  })

  it('closes the projects page when the close button is clicked', async () => {
    const sidebarTabStore = useSidebarTabStore()
    sidebarTabStore.activeSidebarTabId = 'projects'
    const { user } = await renderPage()

    await user.click(screen.getByRole('button', { name: 'Close' }))

    expect(sidebarTabStore.activeSidebarTabId).toBeNull()
  })
})
