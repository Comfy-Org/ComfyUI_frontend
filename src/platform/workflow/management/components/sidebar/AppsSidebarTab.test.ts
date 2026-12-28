import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { computed } from 'vue'
import { createI18n } from 'vue-i18n'

import { useAppMode } from '@/composables/useAppMode'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import { useWorkflowBookmarkStore } from '@/platform/workflow/management/stores/workflowBookmarkStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'

import AppsSidebarTab from './AppsSidebarTab.vue'
vi.mock(import('firebase/auth'))

beforeEach(() => {
  useAppMode().isAppMode = computed(() => true)
  vi.mocked(useCommandStore().execute).mockResolvedValue(undefined)
  vi.mocked(useWorkflowStore().syncWorkflows).mockResolvedValue(undefined)
  vi.mocked(useWorkflowBookmarkStore().loadBookmarks).mockResolvedValue(
    undefined,
  )
})

vi.mock(import('@/platform/workflow/management/services/workflowService'))

vi.mock(
  import('@/platform/telemetry/searchQuery/useSearchQueryTracking'),
  () => ({
    useSearchQueryTracking: () => undefined,
  }),
)

vi.mock(import('@/composables/useAppMode'))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      g: {
        beta: 'Beta',
        refresh: 'Refresh',
        searchPlaceholder: 'Search {subject}',
      },
      sideToolbar: {
        workflowTab: {
          workflowTreeType: {
            open: 'Open',
            bookmarks: 'Bookmarks',
            browse: 'Browse',
          },
        },
      },
      linearMode: {
        appModeToolbar: {
          apps: 'Apps',
          create: 'Create',
          createApp: 'Create app',
          appsEmptyMessage: 'No apps yet',
          appsEmptyMessageAction: 'Create one to get started',
        },
      },
    },
  },
})

function renderTab({ hasResults = true }: { hasResults?: boolean } = {}) {
  const user = userEvent.setup()
  const result = render(AppsSidebarTab, {
    global: {
      plugins: [i18n],
      stubs: {
        BaseWorkflowsSidebarTab: {
          template: `<div><slot name="header-actions" :has-results="${hasResults}" /><slot name="empty-state" /></div>`,
        },
      },
    },
  })
  return { ...result, user }
}

async function makeWorkflow(path: string): Promise<ComfyWorkflow> {
  const { ComfyWorkflow } =
    await import('@/platform/workflow/management/stores/comfyWorkflow')
  return new ComfyWorkflow({ path, modified: 0, size: 1 })
}

function renderTabWithRealBase() {
  const user = userEvent.setup()
  const result = render(AppsSidebarTab, {
    global: {
      plugins: [i18n],
      stubs: {
        SidebarTabTemplate: {
          template:
            '<div><slot name="alt-title" /><slot name="tool-buttons" /><slot name="header" /><slot name="body" /></div>',
        },
        SidebarTopArea: { template: '<div><slot /></div>' },
        TreeExplorer: { template: '<div data-testid="tree-explorer" />' },
      },
    },
  })
  return { ...result, user }
}

describe('AppsSidebarTab', () => {
  beforeEach(() => {
    Object.assign(useWorkflowStore(), { persistedWorkflows: [] })
  })

  it('shows the create action only when there are results', () => {
    const { unmount } = renderTab({ hasResults: false })
    expect(
      screen.queryByRole('button', { name: 'Create' }),
    ).not.toBeInTheDocument()
    unmount()

    renderTab({ hasResults: true })
    expect(screen.getByRole('button', { name: 'Create' })).toBeInTheDocument()
  })

  it('runs the new-workflow command when the create action is clicked', async () => {
    const { user } = renderTab({ hasResults: true })

    await user.click(screen.getByRole('button', { name: 'Create' }))

    expect(useCommandStore().execute).toHaveBeenCalledWith(
      'Comfy.NewBlankWorkflow',
    )
  })

  it('runs the new-workflow command from the empty-state action', async () => {
    const { user } = renderTab({ hasResults: false })

    await user.click(screen.getByRole('button', { name: 'Create app' }))

    expect(useCommandStore().execute).toHaveBeenCalledWith(
      'Comfy.NewBlankWorkflow',
    )
  })

  describe('with the real workflows tab', () => {
    it('counts only app workflows as results', async () => {
      Object.assign(useWorkflowStore(), {
        persistedWorkflows: [
          await makeWorkflow('workflows/my-app.app.json'),
          await makeWorkflow('workflows/regular.json'),
        ],
      })

      renderTabWithRealBase()

      expect(screen.getByRole('button', { name: 'Create' })).toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Create app' }),
      ).not.toBeInTheDocument()
    })

    it('shows the empty state when no app workflows exist', async () => {
      Object.assign(useWorkflowStore(), {
        persistedWorkflows: [await makeWorkflow('workflows/regular.json')],
      })

      renderTabWithRealBase()

      expect(
        screen.queryByRole('button', { name: 'Create' }),
      ).not.toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'Create app' }),
      ).toBeInTheDocument()
    })
  })

  it.for([
    ['viewer in project', listProjectsByRole.viewer, 'proj-studio', false],
    ['editor in project', listProjectsByRole.editor, 'proj-studio', true],
    [
      'project_admin in project',
      listProjectsByRole.projectAdmin,
      'proj-studio',
      true,
    ],
    [
      'workspace_admin in project',
      listProjectsByRole.workspaceAdmin,
      'proj-studio',
      true,
    ],
    ['owner in project', listProjectsByRole.owner, 'proj-studio', true],
    [
      'viewer in default project',
      listProjectsByRole.viewer,
      'proj-default',
      true,
    ],
    ['projects off', null, null, true],
  ] as const)(
    'gates header Create and empty-state Create app by project.workflow permission for %s',
    async ([, response, projectId, expected]) => {
      onTestFinished(() => setSelectedProjectId(undefined))
      if (response) {
        vi.spyOn(projectsApi, 'list').mockResolvedValueOnce(response)
        const store = useProjectsStore()
        await store.load()
        store.select(projectId)
      }

      renderTab({ hasResults: true })

      expect(screen.queryByRole('button', { name: 'Create' }) !== null).toBe(
        expected,
      )
      expect(
        screen.queryByRole('button', { name: 'Create app' }) !== null,
      ).toBe(expected)
      expect(screen.getByText(/No apps yet/)).toBeInTheDocument()
      expect(screen.queryByText(/Create one to get started/) !== null).toBe(
        expected,
      )
    },
  )
})
