import userEvent from '@testing-library/user-event'
import { render, screen, within } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'
import { h } from 'vue'

import Menu from '@comfyorg/design-system/menu/Menu'
import TooltipProvider from '@comfyorg/design-system/tooltip/TooltipProvider'
import { appTooltipProviderDefaults } from '@comfyorg/design-system/lib/tooltip/tooltipConfig'

import { i18n } from '@/i18n'
import { listProjectsAtLimit } from '@/platform/workspace/api/__fixtures__/projects'
import ProjectSwitcherMenu from '@/platform/workspace/projects/ProjectSwitcherMenu.vue'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { platformLinkWindowFeatures } from '@/platform/workspace/utils/platformLink'

const projects = listProjectsAtLimit.projects

async function renderMenu(
  activeProjectId = 'proj-studio',
  canCreate = false,
  disabled = false,
) {
  const user = userEvent.setup({ pointerEventsCheck: 0 })
  const onSelect = vi.fn()
  const onCreate = vi.fn()
  render(
    () =>
      h(TooltipProvider, { delayDuration: 0 }, () =>
        h(
          Menu,
          { open: true, modal: false },
          {
            trigger: () => h('button', 'Open'),
            default: () =>
              h(ProjectSwitcherMenu, {
                projects,
                activeProjectId,
                canCreate,
                disabled,
                onSelect,
                onCreate,
              }),
          },
        ),
      ),
    { global: { plugins: [i18n] } },
  )
  await screen.findByRole('textbox')
  return { user, onSelect, onCreate }
}

describe('ProjectSwitcherMenu', () => {
  it('names the default project "Project" and marks it Default', async () => {
    await renderMenu()

    expect(
      screen.getByRole('menuitemradio', { name: /^Project/ }),
    ).toHaveTextContent('ProjectDefault')
    expect(
      screen.getByRole('menuitemradio', { name: /^Studio/ }),
    ).not.toHaveTextContent('Default')
  })

  it('orders search, separator, project list, separator, and create action', async () => {
    await renderMenu('proj-default', true)

    const menu = screen.getByRole('menu')
    const search = screen.getByTestId('project-switcher-search')
    const separators = screen.getAllByRole('separator')
    const firstProject = screen.getByRole('menuitemradio', { name: /^Project/ })
    const lastProject = screen.getByRole('menuitemradio', {
      name: /^Archived campaign/,
    })
    const create = screen.getByTestId('project-switcher-create')

    expect(menu).toContainElement(search)
    expect(separators).toHaveLength(2)
    expect(
      search.compareDocumentPosition(separators[0]) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(
      separators[0].compareDocumentPosition(firstProject) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(
      lastProject.compareDocumentPosition(separators[1]) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
    expect(
      separators[1].compareDocumentPosition(create) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('checks only the active project', async () => {
    await renderMenu()

    expect(
      screen.getByRole('menuitemradio', { checked: true }),
    ).toHaveTextContent('Studio')
    expect(
      screen.getAllByRole('menuitemradio', { checked: false }),
    ).toHaveLength(2)
  })

  it('narrows the list to projects that match the search', async () => {
    const { user } = await renderMenu()

    await user.type(screen.getByRole('textbox'), 'arch')

    expect(
      screen.getAllByRole('menuitemradio').map((row) => row.textContent.trim()),
    ).toEqual(['Archived campaign'])
  })

  it('says when no project matches the search', async () => {
    const { user } = await renderMenu()

    await user.type(screen.getByRole('textbox'), 'zzz')

    expect(screen.getByText('No projects match “zzz”.')).toBeInTheDocument()
    expect(screen.queryByRole('menuitemradio')).not.toBeInTheDocument()
  })

  it('asks for the project the user picks', async () => {
    const { user, onSelect } = await renderMenu()

    await user.click(screen.getByRole('menuitemradio', { name: /^Project/ }))

    expect(onSelect).toHaveBeenCalledWith('proj-default')
  })

  it('emits create when the create action is selected', async () => {
    const { user, onCreate } = await renderMenu('proj-default', true)

    await user.click(screen.getByTestId('project-switcher-create'))

    expect(onCreate).toHaveBeenCalledOnce()
  })

  it('shows a tooltip on a disabled row', async () => {
    const { user } = await renderMenu('proj-studio', false, true)

    await user.hover(screen.getByRole('menuitemradio', { name: /^Project/ }))

    expect(
      await screen.findByRole('tooltip', { name: 'Switching project…' }),
    ).toBeInTheDocument()
  })

  it('keeps focus in the search input on Home and End while ArrowDown enters the list', async () => {
    const { user } = await renderMenu()
    const input = screen.getByRole('textbox')

    await user.click(input)
    await user.type(input, 'st')
    await user.keyboard('{Home}{End}')

    expect(input).toHaveFocus()

    await user.keyboard('{ArrowDown}')

    expect(screen.getByRole('menuitemradio', { name: /^Studio/ })).toHaveFocus()
  })

  it('moves from the search to the projects with the arrow keys', async () => {
    const { user } = await renderMenu()

    await user.click(screen.getByRole('textbox'))
    await user.keyboard('{ArrowDown}')

    expect(
      screen.getByRole('menuitemradio', { name: /^Project/ }),
    ).toHaveFocus()
  })

  it('provides a Manage project button on every row that opens the platform page in a new tab without switching projects', async () => {
    const workspaceId = '550e8400-e29b-41d4-a716-446655440000'
    Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: workspaceId })
    const openSpy = vi.spyOn(window, 'open').mockReturnValue(null)
    const { user, onSelect } = await renderMenu()

    const rows = screen.getAllByRole('menuitemradio')
    expect(rows).toHaveLength(projects.length)
    for (const row of rows) {
      expect(
        within(row).getByRole('button', { name: 'Manage project' }),
      ).toBeInTheDocument()
    }

    const defaultRow = screen.getByRole('menuitemradio', { name: /^Project/ })
    await user.click(
      within(defaultRow).getByRole('button', { name: 'Manage project' }),
    )

    expect(onSelect).not.toHaveBeenCalled()
    expect(openSpy).toHaveBeenCalledOnce()
    const [openedUrl, target, features] = openSpy.mock.calls[0]
    const parsed = new URL(String(openedUrl))
    expect(parsed.pathname).toBe('/profile/projects/proj-default')
    expect(parsed.searchParams.get('workspace')).toBe(workspaceId)
    expect(target).toBe('_blank')
    expect(features).toBe(platformLinkWindowFeatures())
  })

  it('shows the Manage project tooltip immediately despite the default provider delay', async () => {
    vi.useFakeTimers()
    try {
      const user = userEvent.setup({
        pointerEventsCheck: 0,
        advanceTimers: (ms) => vi.advanceTimersByTime(ms),
      })
      render(
        () =>
          h(
            TooltipProvider,
            { delayDuration: appTooltipProviderDefaults.delayDuration },
            () =>
              h(
                Menu,
                { open: true, modal: false },
                {
                  trigger: () => h('button', 'Open'),
                  default: () =>
                    h(ProjectSwitcherMenu, {
                      projects,
                      activeProjectId: 'proj-studio',
                    }),
                },
              ),
          ),
        { global: { plugins: [i18n] } },
      )
      await screen.findByRole('textbox')

      const studioRow = screen.getByRole('menuitemradio', { name: /^Studio/ })
      const manageButton = within(studioRow).getByRole('button', {
        name: 'Manage project',
      })
      await user.hover(manageButton)
      await vi.advanceTimersByTimeAsync(1)

      expect(screen.getByTestId('tooltip-content')).toHaveTextContent(
        'Manage project',
      )
    } finally {
      vi.useRealTimers()
    }
  })
})
