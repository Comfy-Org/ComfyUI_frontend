import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'

import { i18n } from '@/i18n'
import { listProjectsAtLimit } from '@/platform/workspace/api/__fixtures__/projects'
import ProjectSwitcherMenu from '@/platform/workspace/projects/ProjectSwitcherMenu.vue'

const projects = listProjectsAtLimit.projects

function renderMenu(activeProjectId = 'proj-studio') {
  const user = userEvent.setup()
  const { emitted } = render(ProjectSwitcherMenu, {
    props: { projects, activeProjectId },
    global: { plugins: [i18n] }
  })
  return { user, emitted }
}

describe('ProjectSwitcherMenu', () => {
  it('names the default project "Project" and marks it Default', () => {
    renderMenu()

    const defaultRow = screen.getByRole('button', { name: /^Project/ })
    expect(defaultRow).toHaveTextContent('ProjectDefault')
    expect(screen.queryByRole('button', { name: /Default$/ })).toBe(defaultRow)
  })

  it('marks only the active project as current', () => {
    renderMenu()

    expect(screen.getByRole('button', { current: true })).toHaveTextContent(
      'Studio'
    )
  })

  it('narrows the list to projects that match the search', async () => {
    const { user } = renderMenu()

    await user.type(screen.getByRole('textbox'), 'arch')

    expect(
      screen.getAllByRole('button').map((row) => row.textContent.trim())
    ).toEqual(['Archived campaign'])
  })

  it('says when no project matches the search', async () => {
    const { user } = renderMenu()

    await user.type(screen.getByRole('textbox'), 'zzz')

    expect(screen.getByText('No projects match “zzz”.')).toBeInTheDocument()
  })

  it('asks for the project the user picks', async () => {
    const { user, emitted } = renderMenu()

    await user.click(screen.getByRole('button', { name: /^Project/ }))

    expect(emitted('select')).toEqual([['proj-default']])
  })
})
