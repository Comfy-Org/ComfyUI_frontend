import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import {
  afterEach,
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import { nextTick, watchEffect } from 'vue'
import { createI18n } from 'vue-i18n'

import BaseWorkflowsSidebarTab from '@/components/sidebar/tabs/BaseWorkflowsSidebarTab.vue'
import { useToast } from '@/components/ui/toast/toastStore'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useWorkflowService } from '@/platform/workflow/core/services/workflowService'
import { useWorkflowBookmarkStore } from '@/platform/workflow/management/stores/workflowBookmarkStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import {
  clearProjectWorkflowMeta,
  setProjectWorkflowMeta,
} from '@/platform/workspace/projects/projectWorkflowRegistry'
import { useDialogStore } from '@/stores/dialogStore'
import { useSidebarTabStore } from '@/stores/workspace/sidebarTabStore'
import type {
  RenderedTreeExplorerNode,
  TreeExplorerNode,
} from '@/types/treeExplorerTypes'
import { flattenTree } from '@/utils/treeUtil'
vi.mock(import('firebase/auth'))
vi.mock(import('@/platform/workspace/api/projectsApi'))
const distribution = vi.hoisted(() => ({ isCloud: false }))
vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return distribution.isCloud
  },
}))

beforeEach(() => {
  useSettingStore().settingValues['Comfy.Workflow.WorkflowTabsPosition'] =
    'Sidebar'
  vi.mocked(useWorkflowStore().syncWorkflows).mockResolvedValue(undefined)
  vi.mocked(useWorkflowBookmarkStore().loadBookmarks).mockResolvedValue(
    undefined,
  )
})

const { capturedRoots, mockExpandNode, mockToggleNodeOnEvent } = vi.hoisted(
  () => ({
    capturedRoots: {
      search: null as TreeExplorerNode<ComfyWorkflow> | null,
      open: null as TreeExplorerNode<ComfyWorkflow> | null,
      browseExpandedKeys: undefined as Record<string, boolean> | undefined,
      expandBrowse: (_keys: Record<string, boolean>) => {},
    },
    mockExpandNode: vi.fn(),
    mockToggleNodeOnEvent: vi.fn(),
  }),
)

const getSearchRoot = () => capturedRoots.search
const getOpenRoot = () => capturedRoots.open
const resetCapturedSearchRoot = () => {
  capturedRoots.search = null
  capturedRoots.open = null
}

vi.mock<unknown>(
  import('@comfyorg/design-system/navigation/SidebarTopArea'),
  () => ({
    default: { name: 'SidebarTopArea', template: '<div><slot /></div>' },
  }),
)

vi.mock<unknown>(import('@/components/common/TreeExplorer.vue'), () => ({
  default: {
    name: 'TreeExplorer',
    template: '<div data-testid="tree-explorer" />',
    props: ['root', 'selectionKeys', 'expandedKeys'],
    emits: ['update:expandedKeys'],
    setup(
      props: {
        root: TreeExplorerNode<ComfyWorkflow>
        selectionKeys?: Record<string, boolean>
        expandedKeys?: Record<string, boolean>
      },
      {
        emit,
      }: {
        emit: (
          event: 'update:expandedKeys',
          keys: Record<string, boolean>,
        ) => void
      },
    ) {
      if (props.selectionKeys !== undefined) {
        capturedRoots.expandBrowse = (keys) => emit('update:expandedKeys', keys)
      }
      watchEffect(() => {
        if (props.selectionKeys === undefined) {
          capturedRoots.search = props.root
        } else {
          capturedRoots.browseExpandedKeys = props.expandedKeys
        }
        if (props.selectionKeys !== undefined && props.root.children?.length) {
          capturedRoots.open = props.root
        }
      })
    },
  },
}))

vi.mock<unknown>(
  import('@/components/common/TreeExplorerTreeNode.vue'),
  () => ({
    default: {
      name: 'TreeExplorerTreeNode',
      template:
        '<div><slot name="before-label" :node="node" /><slot /><slot name="actions" :node="node" /></div>',
      props: ['node'],
    },
  }),
)

vi.mock<unknown>(
  import('@/components/sidebar/tabs/SidebarTabTemplate.vue'),
  () => ({
    default: {
      name: 'SidebarTabTemplate',
      template:
        '<div><slot name="alt-title" /><slot name="tool-buttons" /><slot name="header" /><slot name="body" /></div>',
    },
  }),
)

vi.mock<unknown>(
  import('@/components/sidebar/tabs/workflows/WorkflowTreeLeaf.vue'),
  () => ({
    default: { name: 'WorkflowTreeLeaf', template: '<div />', props: ['node'] },
  }),
)

vi.mock<unknown>(import('@/composables/useTreeExpansion'), () => ({
  useTreeExpansion: () => ({
    expandNode: mockExpandNode,
    toggleNodeOnEvent: mockToggleNodeOnEvent,
  }),
}))

vi.mock(import('@/platform/workflow/core/services/workflowService'))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: {} },
})

const createMockWorkflow = (path: string, instanceId?: string) =>
  fromPartial<ComfyWorkflow>({
    path,
    key: path.replace('workflows/', ''),
    isModified: false,
    isPersisted: true,
    isTemporary: false,
    suffix: 'json',
    directory: 'workflows',
    ...(instanceId ? { instanceId } : {}),
  })

const getLeafPaths = (
  root: TreeExplorerNode<ComfyWorkflow> | null,
): string[] => {
  if (!root) return []
  return flattenTree<ComfyWorkflow>(root)
    .map((w) => w.path)
    .sort()
}

const mockMobileViewport = (matchesMobile: boolean) =>
  vi.spyOn(window, 'matchMedia').mockImplementation((query) =>
    fromPartial<MediaQueryList>({
      media: query,
      matches: matchesMobile && query.includes('max-width: 767'),
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }),
  )

describe('BaseWorkflowsSidebarTab', () => {
  beforeEach(() => {
    resetCapturedSearchRoot()

    Object.assign(useWorkflowStore(), { workflows: [] })
    Object.assign(useWorkflowStore(), { persistedWorkflows: [] })
    Object.assign(useWorkflowStore(), { bookmarkedWorkflows: [] })
    Object.assign(useWorkflowStore(), { openWorkflows: [] })
    useWorkflowStore().activeWorkflow = null
    useWorkflowStore().isSyncLoading = false
  })

  const renderComponent = () =>
    render(BaseWorkflowsSidebarTab, {
      props: {
        title: 'Workflows',
        searchSubject: 'Workflow',
        dataTestid: 'workflows-sidebar',
      },
      global: {
        plugins: [i18n],
        stubs: { teleport: true },
      },
    })

  it('returns an empty filtered workflow set when searchQuery is empty', async () => {
    Object.assign(useWorkflowStore(), {
      workflows: [
        createMockWorkflow('workflows/test-alpha.json'),
        createMockWorkflow('workflows/test-beta.json'),
      ],
    })

    renderComponent()
    await nextTick()

    expect(mockExpandNode).not.toHaveBeenCalled()
    expect(getLeafPaths(getSearchRoot())).toHaveLength(0)
  })

  it('keeps the browse view for a whitespace-only query', async () => {
    Object.assign(useWorkflowStore(), {
      workflows: [createMockWorkflow('workflows/my workflow.json')],
    })

    renderComponent()

    await userEvent.type(screen.getByRole('combobox'), '   ')
    await nextTick()

    expect(getSearchRoot()).toBeNull()
  })

  it('keeps browse folders expanded while the query stays blank', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: false })
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    const nested = createMockWorkflow('workflows/nested/alpha.json')
    Object.assign(useWorkflowStore(), {
      workflows: [nested],
      persistedWorkflows: [nested],
    })
    renderComponent()
    await nextTick()

    capturedRoots.expandBrowse({ 'root/nested': true })
    await nextTick()
    await user.type(screen.getByRole('combobox'), '   ')
    await vi.advanceTimersByTimeAsync(300)
    await nextTick()

    expect(capturedRoots.browseExpandedKeys).toEqual({ 'root/nested': true })
  })

  it('filters workflows by case-insensitive path match', async () => {
    Object.assign(useWorkflowStore(), {
      workflows: [
        createMockWorkflow('workflows/test-alpha.json'),
        createMockWorkflow('workflows/other-workflow.json'),
        createMockWorkflow('workflows/TEST-gamma.json'),
      ],
    })

    renderComponent()

    await userEvent.type(screen.getByRole('combobox'), 'ALPHA')
    await nextTick()

    expect(getLeafPaths(getSearchRoot())).toEqual(['workflows/test-alpha.json'])
  })

  it('refreshes when idle and exposes busy state while workflows are syncing', async () => {
    const user = userEvent.setup()

    renderComponent()

    const refreshButton = screen.getByRole('button', { name: 'g.refresh' })
    expect(refreshButton).toBeEnabled()
    expect(refreshButton).toHaveAttribute('aria-busy', 'false')

    await user.click(refreshButton)

    expect(useWorkflowStore().syncWorkflows).toHaveBeenCalledTimes(1)

    useWorkflowStore().isSyncLoading = true
    await nextTick()

    expect(refreshButton).toBeDisabled()
    expect(refreshButton).toHaveAttribute('aria-busy', 'true')

    useWorkflowStore().isSyncLoading = false
    await nextTick()

    expect(refreshButton).toBeEnabled()
    expect(refreshButton).toHaveAttribute('aria-busy', 'false')

    await user.click(refreshButton)

    expect(useWorkflowStore().syncWorkflows).toHaveBeenCalledTimes(2)
  })

  it('reactively updates filtered workflows when a workflow is removed', async () => {
    Object.assign(useWorkflowStore(), {
      workflows: [
        createMockWorkflow('workflows/test-alpha.json'),
        createMockWorkflow('workflows/TEST-alpha-2.json'),
        createMockWorkflow('workflows/test-beta.json'),
      ],
    })

    renderComponent()

    await userEvent.type(screen.getByRole('combobox'), 'alpha')
    await nextTick()
    expect(getLeafPaths(getSearchRoot())).toEqual([
      'workflows/TEST-alpha-2.json',
      'workflows/test-alpha.json',
    ])

    Object.assign(useWorkflowStore(), {
      workflows: useWorkflowStore().workflows.filter(
        (workflow) => workflow.path !== 'workflows/TEST-alpha-2.json',
      ),
    })
    await nextTick()

    expect(getLeafPaths(getSearchRoot())).toEqual(['workflows/test-alpha.json'])
  })

  it.for([
    { viewport: 'mobile', matchesMobile: true, activeSidebarTabId: null },
    {
      viewport: 'desktop',
      matchesMobile: false,
      activeSidebarTabId: 'workflows',
    },
  ])(
    'on $viewport, closes the sidebar after opening a workflow',
    async ({ matchesMobile, activeSidebarTabId }) => {
      const matchMediaSpy = mockMobileViewport(matchesMobile)
      onTestFinished(() => matchMediaSpy.mockRestore())

      const workflow = createMockWorkflow('workflows/mobile-target.json')
      Object.assign(useWorkflowStore(), {
        workflows: [workflow],
        persistedWorkflows: [workflow],
      })
      const sidebarTabStore = useSidebarTabStore()
      sidebarTabStore.activeSidebarTabId = 'workflows'
      vi.mocked(useWorkflowService().openWorkflow).mockResolvedValueOnce(true)

      renderComponent()
      await userEvent.type(screen.getByRole('combobox'), 'mobile-target')
      await nextTick()

      const leafNode = getSearchRoot()?.children?.find(
        (child) => child.data === workflow,
      )
      assert.exists(leafNode)
      await leafNode.handleClick?.(new MouseEvent('click'))

      expect(sidebarTabStore.activeSidebarTabId).toBe(activeSidebarTabId)
    },
  )

  it('keeps the mobile sidebar open when openWorkflow resolves false', async () => {
    const matchMediaSpy = mockMobileViewport(true)
    onTestFinished(() => matchMediaSpy.mockRestore())

    const workflow = createMockWorkflow('workflows/mobile-failed.json')
    Object.assign(useWorkflowStore(), {
      workflows: [workflow],
      persistedWorkflows: [workflow],
    })
    const sidebarTabStore = useSidebarTabStore()
    sidebarTabStore.activeSidebarTabId = 'workflows'
    vi.mocked(useWorkflowService().openWorkflow).mockResolvedValueOnce(false)

    renderComponent()
    await userEvent.type(screen.getByRole('combobox'), 'mobile-failed')
    await nextTick()

    const leafNode = getSearchRoot()?.children?.find(
      (child) => child.data === workflow,
    )
    assert.exists(leafNode)
    await leafNode.handleClick?.(new MouseEvent('click'))

    expect(sidebarTabStore.activeSidebarTabId).toBe('workflows')
  })

  it('does not close a sidebar tab selected while a workflow is opening', async () => {
    const matchMediaSpy = mockMobileViewport(true)
    onTestFinished(() => matchMediaSpy.mockRestore())

    const workflow = createMockWorkflow('workflows/mobile-pending.json')
    Object.assign(useWorkflowStore(), {
      workflows: [workflow],
      persistedWorkflows: [workflow],
    })
    const sidebarTabStore = useSidebarTabStore()
    sidebarTabStore.activeSidebarTabId = 'workflows'
    let resolveOpen!: (opened: boolean) => void
    vi.mocked(useWorkflowService().openWorkflow).mockReturnValueOnce(
      new Promise<boolean>((resolve) => {
        resolveOpen = resolve
      }),
    )

    renderComponent()
    await userEvent.type(screen.getByRole('combobox'), 'mobile-pending')
    await nextTick()

    const leafNode = getSearchRoot()?.children?.find(
      (child) => child.data === workflow,
    )
    assert.exists(leafNode)
    const opening = leafNode.handleClick?.(new MouseEvent('click'))
    await nextTick()
    sidebarTabStore.activeSidebarTabId = 'model-library'
    resolveOpen(true)
    await opening

    expect(sidebarTabStore.activeSidebarTabId).toBe('model-library')
  })

  it('duplicates a workflow from its sidebar context menu as a user activation', async () => {
    const workflow = createMockWorkflow('workflows/source.json')
    Object.assign(useWorkflowStore(), {
      workflows: [workflow],
    })

    renderComponent()
    await userEvent.type(screen.getByRole('combobox'), 'source')
    await nextTick()

    const root = getSearchRoot()
    const leafNode = root?.children?.find((child) => child.data === workflow)
    assert.exists(leafNode)
    const contextMenuItems = leafNode.contextMenuItems
    assert(typeof contextMenuItems === 'function')
    const duplicateItem = contextMenuItems(
      fromPartial<RenderedTreeExplorerNode<ComfyWorkflow>>(leafNode),
    ).find((item) => item.label === 'g.duplicate')
    assert.exists(duplicateItem)
    await duplicateItem.command?.({
      originalEvent: new Event('click'),
      item: duplicateItem,
    })

    expect(useWorkflowService().duplicateWorkflow).toHaveBeenCalledWith(
      workflow,
      { initiator: 'user' },
    )
  })

  describe('copy to project', () => {
    async function menuFor(workflow: ComfyWorkflow) {
      Object.assign(useWorkflowStore(), { workflows: [workflow] })
      renderComponent()
      await userEvent.type(screen.getByRole('combobox'), 'source')
      await nextTick()
      const leafNode = getSearchRoot()?.children?.find(
        (child) => child.data === workflow,
      )
      assert.exists(leafNode)
      const contextMenuItems = leafNode.contextMenuItems
      assert(typeof contextMenuItems === 'function')
      return contextMenuItems(
        fromPartial<RenderedTreeExplorerNode<ComfyWorkflow>>(leafNode),
      )
    }

    const savedWorkflow = ({ isTemporary = false, isModified = false } = {}) =>
      fromPartial<ComfyWorkflow>({
        path: 'workflows/source.json',
        key: 'source.json',
        filename: 'source',
        isModified,
        isPersisted: true,
        isTemporary,
        suffix: 'json',
        directory: 'workflows',
      })

    beforeEach(async () => {
      distribution.isCloud = true
      vi.mocked(projectsApi.list).mockResolvedValue(
        structuredClone(listProjectsByRole.owner),
      )
      await useProjectsStore().load()
    })

    afterEach(() => {
      clearProjectWorkflowMeta()
      distribution.isCloud = false
    })

    it('opens the copy dialog with sourceWorkflow id when copying a project workflow', async () => {
      const workflow = fromPartial<ComfyWorkflow>({
        path: 'workflows/source.json',
        key: 'source.json',
        filename: 'source',
        instanceId: 'inst-proj',
        isModified: false,
        isPersisted: true,
        isTemporary: false,
        suffix: 'json',
        directory: 'workflows',
      })
      setProjectWorkflowMeta('inst-proj', {
        id: 'wf-studio-source',
        projectId: 'proj-studio',
        latestVersion: 5,
      })
      const item = (await menuFor(workflow)).find(
        ({ label }) => label === 'projects.copy.menuItem',
      )
      assert.exists(item)
      await item.command?.({ originalEvent: new Event('click'), item })

      expect(useDialogStore().showDialog).toHaveBeenCalledWith(
        expect.objectContaining({
          key: 'copy-to-project',
          props: {
            workflowName: 'source',
            mirrorName: 'source',
            sourceWorkflow: { id: 'wf-studio-source', latestVersion: 5 },
          },
        }),
      )
    })

    it('opens the copy dialog for a saved workflow on Cloud', async () => {
      const item = (await menuFor(savedWorkflow())).find(
        ({ label }) => label === 'projects.copy.menuItem',
      )
      assert.exists(item)
      await item.command?.({ originalEvent: new Event('click'), item })

      expect(useDialogStore().showDialog).toHaveBeenCalledWith(
        expect.objectContaining({
          key: 'copy-to-project',
          props: { workflowName: 'source', mirrorName: 'source' },
        }),
      )
    })

    it.for([
      { case: 'off Cloud', cloud: false, state: {} },
      { case: 'for a new workflow', cloud: true, state: { isTemporary: true } },
      {
        case: 'while it has unsaved edits',
        cloud: true,
        state: { isModified: true },
      },
    ])('is not offered $case', async ({ cloud, state }) => {
      distribution.isCloud = cloud
      const labels = (await menuFor(savedWorkflow(state))).map(
        ({ label }) => label,
      )

      expect(labels).not.toContain('projects.copy.menuItem')
    })
  })

  describe('open workflow error handling', () => {
    afterEach(() => {
      clearProjectWorkflowMeta()
      setSelectedProjectId(undefined)
    })

    it('lets openWorkflow errors propagate for non-project workflows', async () => {
      const workflow = createMockWorkflow('workflows/local.json', 'inst-local')
      Object.assign(useWorkflowStore(), { workflows: [workflow] })
      const failure = new Error('userdata read failed')
      vi.mocked(useWorkflowService().openWorkflow).mockRejectedValueOnce(
        failure,
      )

      renderComponent()
      await userEvent.type(screen.getByRole('combobox'), 'local')
      await nextTick()

      const leafNode = getSearchRoot()?.children?.find(
        (child) => child.data === workflow,
      )
      assert.exists(leafNode)
      await expect(
        leafNode.handleClick?.(new MouseEvent('click')),
      ).rejects.toThrow('userdata read failed')
      expect(useToast().toasts).toHaveLength(0)
    })

    it('catches and toasts openWorkflow errors with server code for project workflows', async () => {
      const workflow = createMockWorkflow(
        'workflows/remote.json',
        'inst-remote',
      )
      setProjectWorkflowMeta('inst-remote', {
        id: 'wf-1',
        projectId: 'proj-studio',
        latestVersion: 1,
      })
      Object.assign(useWorkflowStore(), { workflows: [workflow] })
      vi.mocked(useWorkflowService().openWorkflow).mockRejectedValueOnce(
        new WorkspaceApiError('Not found', 404, 'not_found'),
      )

      renderComponent()
      await userEvent.type(screen.getByRole('combobox'), 'remote')
      await nextTick()

      const leafNode = getSearchRoot()?.children?.find(
        (child) => child.data === workflow,
      )
      assert.exists(leafNode)
      await leafNode.handleClick?.(new MouseEvent('click'))
      expect(useToast().toasts).toEqual([
        expect.objectContaining({
          description: 'Not found (not_found)',
        }),
      ])
    })

    it('swallows AbortError when opening a project workflow', async () => {
      const workflow = createMockWorkflow(
        'workflows/aborted.json',
        'inst-aborted',
      )
      setProjectWorkflowMeta('inst-aborted', {
        id: 'wf-2',
        projectId: 'proj-studio',
        latestVersion: 1,
      })
      Object.assign(useWorkflowStore(), { workflows: [workflow] })
      vi.mocked(useWorkflowService().openWorkflow).mockRejectedValueOnce(
        new DOMException('The selected project changed', 'AbortError'),
      )

      renderComponent()
      await userEvent.type(screen.getByRole('combobox'), 'aborted')
      await nextTick()

      const leafNode = getSearchRoot()?.children?.find(
        (child) => child.data === workflow,
      )
      assert.exists(leafNode)
      await leafNode.handleClick?.(new MouseEvent('click'))
      expect(useToast().toasts).toHaveLength(0)
    })

    it('passes a project-matching isCurrent guard when opening a project workflow', async () => {
      setSelectedProjectId('proj-studio')
      const workflow = createMockWorkflow('workflows/guarded.json', 'inst-g')
      setProjectWorkflowMeta('inst-g', {
        id: 'wf-g',
        projectId: 'proj-studio',
        latestVersion: 1,
      })
      Object.assign(useWorkflowStore(), { workflows: [workflow] })
      vi.mocked(useWorkflowService().openWorkflow).mockResolvedValueOnce(true)

      renderComponent()
      await userEvent.type(screen.getByRole('combobox'), 'guarded')
      await nextTick()

      const leafNode = getSearchRoot()?.children?.find(
        (child) => child.data === workflow,
      )
      assert.exists(leafNode)
      await leafNode.handleClick?.(new MouseEvent('click'))

      const openOptions = vi.mocked(useWorkflowService().openWorkflow).mock
        .calls[0]?.[1]
      assert.exists(openOptions?.isCurrent)
      expect(openOptions.isCurrent()).toBe(true)
      setSelectedProjectId('proj-brand')
      expect(openOptions.isCurrent()).toBe(false)
    })

    it('allows activating a retained project-A Open tab while in project B and cancels only on a later switch', async () => {
      setSelectedProjectId('proj-brand')
      const workflow = createMockWorkflow(
        'workflows/retained.json',
        'inst-retained',
      )
      setProjectWorkflowMeta('inst-retained', {
        id: 'wf-studio',
        projectId: 'proj-studio',
        latestVersion: 1,
      })
      Object.assign(useWorkflowStore(), { openWorkflows: [workflow] })
      vi.mocked(useWorkflowService().openWorkflow).mockResolvedValueOnce(true)

      renderComponent()
      await nextTick()

      const leafNode = getOpenRoot()?.children?.find(
        (child) => child.data === workflow,
      )
      assert.exists(leafNode)
      await leafNode.handleClick?.(new MouseEvent('click'))

      const openOptions = vi.mocked(useWorkflowService().openWorkflow).mock
        .calls[0]?.[1]
      assert.exists(openOptions?.isCurrent)
      expect(openOptions.isCurrent()).toBe(true)
      setSelectedProjectId('proj-other')
      expect(openOptions.isCurrent()).toBe(false)
    })

    it('allows opening a retained project-A workflow from search results while in project B and cancels only on a later switch', async () => {
      setSelectedProjectId('proj-brand')
      const workflow = createMockWorkflow(
        'workflows/retained-search.json',
        'inst-retained-search',
      )
      setProjectWorkflowMeta('inst-retained-search', {
        id: 'wf-studio-search',
        projectId: 'proj-studio',
        latestVersion: 1,
      })
      Object.assign(useWorkflowStore(), {
        workflows: [workflow],
        openWorkflows: [workflow],
      })
      vi.mocked(useWorkflowService().openWorkflow).mockResolvedValueOnce(true)

      renderComponent()
      await userEvent.type(screen.getByRole('combobox'), 'retained-search')
      await nextTick()

      const leafNode = getSearchRoot()?.children?.find(
        (child) => child.data === workflow,
      )
      assert.exists(leafNode)
      await leafNode.handleClick?.(new MouseEvent('click'))

      const openOptions = vi.mocked(useWorkflowService().openWorkflow).mock
        .calls[0]?.[1]
      assert.exists(openOptions?.isCurrent)
      expect(openOptions.isCurrent()).toBe(true)
      setSelectedProjectId('proj-other')
      expect(openOptions.isCurrent()).toBe(false)
    })
  })
})
