import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { render } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { useEnterBuilder } from '@/components/builder/useEnterBuilder'
import { useWorkflowActionsMenu as useWorkflowActionsMenuComposable } from '@/composables/useWorkflowActionsMenu'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import { useWorkflowService } from '@/platform/workflow/core/services/workflowService'
import * as lazyDeployToComfyApiDialog from '@/platform/workflow/deploy/composables/lazyDeployToComfyApiDialog'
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
import { useAppModeStore } from '@/stores/appModeStore'
import { useSubgraphStore } from '@/stores/subgraphStore'
import type { WorkflowMenuAction } from '@/types/workflowMenuItem'

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: {} },
  missingWarn: false,
  fallbackWarn: false,
})

let mockBookmarkStore: ReturnType<typeof useWorkflowBookmarkStore>

let mockWorkflowStore: ReturnType<typeof useWorkflowStore>

let mockCommandStore: ReturnType<typeof useCommandStore>

let mockSubgraphStore: ReturnType<typeof useSubgraphStore>

let mockAppModeStore: ReturnType<typeof useAppModeStore>

vi.mock(import('@/platform/workflow/core/services/workflowService'))

vi.mock(import('@/components/builder/useEnterBuilder'), () => {
  const enterBuilder = vi.fn()
  return { useEnterBuilder: () => ({ enterBuilder }) }
})

vi.mock(
  import('@/platform/workflow/deploy/composables/lazyDeployToComfyApiDialog'),
)

const mockDistributionState = vi.hoisted(() => ({ isCloud: false }))
vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return mockDistributionState.isCloud
  },
}))

function useWorkflowActionsMenu(
  ...args: Parameters<typeof useWorkflowActionsMenuComposable>
) {
  let composable!: ReturnType<typeof useWorkflowActionsMenuComposable>
  const Wrapper = defineComponent({
    setup() {
      composable = useWorkflowActionsMenuComposable(...args)
      return () => null
    },
  })
  render(Wrapper, { global: { plugins: [i18n] } })
  return composable
}

type MenuItems = ReturnType<typeof useWorkflowActionsMenu>['menuItems']['value']

function actionItems(items: MenuItems): WorkflowMenuAction[] {
  return items.filter(
    (i): i is WorkflowMenuAction => !i.separator && i.visible !== false,
  )
}

function menuLabels(items: MenuItems) {
  return actionItems(items).map((i) => i.label)
}

function findItem(items: MenuItems, label: string): WorkflowMenuAction {
  const item = actionItems(items).find((i) => i.label === label)
  if (!item) throw new Error(`Menu item "${label}" not found`)
  return item
}

describe('useWorkflowActionsMenu', () => {
  beforeEach(() => {
    mockBookmarkStore = useWorkflowBookmarkStore()
    mockWorkflowStore = useWorkflowStore()
    mockCommandStore = useCommandStore()
    mockSubgraphStore = useSubgraphStore()
    mockAppModeStore = useAppModeStore()
    vi.mocked(mockCommandStore.execute).mockResolvedValue(undefined)
    vi.mocked(mockBookmarkStore.toggleBookmarked).mockResolvedValue(true)
    vi.mocked(mockBookmarkStore.isBookmarked).mockReturnValue(false)
    vi.mocked(mockSubgraphStore.isSubgraphBlueprint).mockReturnValue(false)
    vi.mocked(
      lazyDeployToComfyApiDialog.openDeployToComfyApiDialog,
    ).mockResolvedValue(undefined)
    mockDistributionState.isCloud = false
    mockAppModeStore.selectedInputs.length = 0
    mockAppModeStore.selectedOutputs.length = 0
    mockWorkflowStore.activeWorkflow = fromPartial<
      NonNullable<typeof mockWorkflowStore.activeWorkflow>
    >({
      path: 'test.json',
      isPersisted: true,
    })
  })

  it('shows root-level items by default', () => {
    const { menuItems } = useWorkflowActionsMenu(vi.fn(), { isRoot: true })
    const labels = menuLabels(menuItems.value)

    expect(labels).toContain('g.rename')
    expect(labels).toContain('breadcrumbsMenu.duplicate')
    expect(labels).toContain('menuLabels.Save')
    expect(labels).toContain('menuLabels.Save As')
    expect(labels).toContain('menuLabels.Export')
    expect(labels).toContain('menuLabels.Export (API)')
    expect(labels).toContain('breadcrumbsMenu.clearWorkflow')
    expect(labels).toContain('breadcrumbsMenu.deleteWorkflow')
  })

  it('hides root-only items when isRoot is false', () => {
    const { menuItems } = useWorkflowActionsMenu(vi.fn(), { isRoot: false })
    const labels = menuLabels(menuItems.value)

    expect(labels).toContain('g.rename')
    expect(labels).toContain('breadcrumbsMenu.clearWorkflow')
    expect(labels).not.toContain('breadcrumbsMenu.duplicate')
    expect(labels).not.toContain('menuLabels.Save')
    expect(labels).not.toContain('menuLabels.Save As')
  })

  it('hides delete item when includeDelete is false', () => {
    const { menuItems } = useWorkflowActionsMenu(vi.fn(), {
      isRoot: true,
      includeDelete: false,
    })
    const labels = menuLabels(menuItems.value)

    expect(labels).not.toContain('breadcrumbsMenu.deleteWorkflow')
  })

  it('shows app mode items at root', () => {
    const { menuItems } = useWorkflowActionsMenu(vi.fn(), { isRoot: true })
    const labels = menuLabels(menuItems.value)

    expect(labels).toContain('breadcrumbsMenu.enterAppMode')
  })

  it('hides app mode items when not root', () => {
    const { menuItems } = useWorkflowActionsMenu(vi.fn(), { isRoot: false })
    const labels = menuLabels(menuItems.value)

    expect(labels).not.toContain('breadcrumbsMenu.enterAppMode')
  })

  it('shows "go to workflow mode" when in linear mode', () => {
    mockWorkflowStore.activeWorkflow = fromPartial<
      NonNullable<typeof mockWorkflowStore.activeWorkflow>
    >({
      path: 'test.json',
      isPersisted: true,
      activeMode: 'app',
    })

    const { menuItems } = useWorkflowActionsMenu(vi.fn(), { isRoot: true })
    const labels = menuLabels(menuItems.value)

    expect(labels).toContain('breadcrumbsMenu.exitAppMode')
    expect(labels).not.toContain('breadcrumbsMenu.enterAppMode')
  })

  it('shows bookmark label based on bookmark state', () => {
    vi.mocked(mockBookmarkStore.isBookmarked).mockReturnValue(true)

    const { menuItems } = useWorkflowActionsMenu(vi.fn(), { isRoot: true })
    const labels = menuLabels(menuItems.value)

    expect(labels).toContain('tabMenu.removeFromBookmarks')
    expect(labels).not.toContain('tabMenu.addToBookmarks')
  })

  it('adds badge to app mode items', () => {
    const { menuItems } = useWorkflowActionsMenu(vi.fn(), { isRoot: true })
    const appModeItem = findItem(
      menuItems.value,
      'breadcrumbsMenu.enterAppMode',
    )

    expect(appModeItem.badge).toBeDefined()
  })

  it('calls startRename when rename command is invoked', async () => {
    const startRename = vi.fn()
    const { menuItems } = useWorkflowActionsMenu(startRename, {
      isRoot: true,
    })

    await findItem(menuItems.value, 'g.rename').command?.()

    expect(startRename).toHaveBeenCalled()
  })

  it('uses provided workflow ref instead of activeWorkflow', () => {
    const customWorkflow = ref({
      path: 'custom.json',
      isPersisted: true,
      isTemporary: false,
    } as ComfyWorkflow)

    vi.mocked(mockBookmarkStore.isBookmarked).mockReturnValue(false)

    const { menuItems } = useWorkflowActionsMenu(vi.fn(), {
      isRoot: true,
      workflow: customWorkflow,
    })

    expect(menuItems.value.length).toBeGreaterThan(0)
    expect(mockBookmarkStore.isBookmarked).toHaveBeenCalledWith('custom.json')
  })

  it('shows publish item for blueprints', () => {
    vi.mocked(mockSubgraphStore.isSubgraphBlueprint).mockReturnValue(true)

    const { menuItems } = useWorkflowActionsMenu(vi.fn(), { isRoot: true })
    const labels = menuLabels(menuItems.value)

    expect(labels).toContain('subgraphStore.publish')
    expect(labels).toContain('breadcrumbsMenu.deleteBlueprint')
    expect(labels).not.toContain('breadcrumbsMenu.duplicate')
  })

  it('duplicate command calls workflowService.duplicateWorkflow', async () => {
    const { menuItems } = useWorkflowActionsMenu(vi.fn(), { isRoot: true })
    await findItem(menuItems.value, 'breadcrumbsMenu.duplicate').command?.()

    expect(useWorkflowService().duplicateWorkflow).toHaveBeenCalledWith(
      mockWorkflowStore.activeWorkflow,
      { initiator: 'user' },
    )
  })

  it('save command executes Comfy.SaveWorkflow', async () => {
    const { menuItems } = useWorkflowActionsMenu(vi.fn(), { isRoot: true })
    await findItem(menuItems.value, 'menuLabels.Save').command?.()

    expect(mockCommandStore.execute).toHaveBeenCalledWith('Comfy.SaveWorkflow')
  })

  it('delete command calls workflowService.deleteWorkflow', async () => {
    const { menuItems } = useWorkflowActionsMenu(vi.fn(), { isRoot: true })
    await findItem(
      menuItems.value,
      'breadcrumbsMenu.deleteWorkflow',
    ).command?.()

    expect(useWorkflowService().deleteWorkflow).toHaveBeenCalledWith(
      mockWorkflowStore.activeWorkflow,
    )
  })

  it('bookmark toggle calls bookmarkStore.toggleBookmarked', async () => {
    const { menuItems } = useWorkflowActionsMenu(vi.fn(), { isRoot: true })
    await findItem(menuItems.value, 'tabMenu.addToBookmarks').command?.()

    expect(mockBookmarkStore.toggleBookmarked).toHaveBeenCalledWith('test.json')
  })

  it('enter builder mode calls enterBuilder', async () => {
    const { menuItems } = useWorkflowActionsMenu(vi.fn(), { isRoot: true })
    await findItem(
      menuItems.value,
      'breadcrumbsMenu.enterBuilderMode',
    ).command?.()

    expect(useEnterBuilder().enterBuilder).toHaveBeenCalled()
  })

  it('shows "Edit app" when workflow has linear data', async () => {
    mockWorkflowStore.activeWorkflow = fromPartial<
      NonNullable<typeof mockWorkflowStore.activeWorkflow>
    >({
      path: 'test.json',
      isPersisted: true,
    })
    mockAppModeStore.selectedInputs.push([1, 'widget'])
    mockAppModeStore.selectedOutputs.push(toNodeId(2))

    const { menuItems } = useWorkflowActionsMenu(vi.fn(), { isRoot: true })
    const item = findItem(menuItems.value, 'breadcrumbsMenu.editBuilderMode')

    expect(item).toBeDefined()
    expect(item.badge).toBe('g.experimental')
  })

  it('app mode toggle executes Comfy.ToggleLinear', async () => {
    const { menuItems } = useWorkflowActionsMenu(vi.fn(), { isRoot: true })
    await findItem(menuItems.value, 'breadcrumbsMenu.enterAppMode').command?.()

    expect(mockCommandStore.execute).toHaveBeenCalledWith(
      'Comfy.ToggleLinear',
      { metadata: { source: 'breadcrumb_menu' } },
    )
  })

  it('rename is disabled for unpersisted root workflows', () => {
    mockWorkflowStore.activeWorkflow = fromPartial<
      NonNullable<typeof mockWorkflowStore.activeWorkflow>
    >({
      path: 'test.json',
      isPersisted: false,
    })

    const { menuItems } = useWorkflowActionsMenu(vi.fn(), { isRoot: true })
    const rename = findItem(menuItems.value, 'g.rename')

    expect(rename.disabled).toBe(true)
  })

  it('bookmark is disabled for temporary workflows', () => {
    mockWorkflowStore.activeWorkflow = fromPartial<
      NonNullable<typeof mockWorkflowStore.activeWorkflow>
    >({
      path: 'test.json',
      isPersisted: true,
      isTemporary: true,
    })

    const { menuItems } = useWorkflowActionsMenu(vi.fn(), { isRoot: true })
    const bookmark = findItem(menuItems.value, 'tabMenu.addToBookmarks')

    expect(bookmark.disabled).toBe(true)
  })

  it('offers Deploy to Comfy API as a new root-level item', () => {
    const { menuItems } = useWorkflowActionsMenu(vi.fn(), { isRoot: true })
    const deploy = findItem(menuItems.value, 'deployToComfyApi.buttonLabel')

    expect(deploy.badge).toBe('g.new')

    const nested = useWorkflowActionsMenu(vi.fn(), { isRoot: false })
    expect(menuLabels(nested.menuItems.value)).not.toContain(
      'deployToComfyApi.buttonLabel',
    )
  })

  it('does not offer Deploy to Comfy API on Cloud', () => {
    mockDistributionState.isCloud = true

    const { menuItems } = useWorkflowActionsMenu(vi.fn(), { isRoot: true })

    expect(menuLabels(menuItems.value)).not.toContain(
      'deployToComfyApi.buttonLabel',
    )
  })

  it('deploy command opens the Deploy to Comfy API dialog', async () => {
    const { menuItems } = useWorkflowActionsMenu(vi.fn(), { isRoot: true })
    const deploy = findItem(menuItems.value, 'deployToComfyApi.buttonLabel')

    await deploy.command?.()

    expect(
      lazyDeployToComfyApiDialog.openDeployToComfyApiDialog,
    ).toHaveBeenCalledOnce()
  })

  it('does not deploy a workflow that fails to activate', async () => {
    const customWorkflow = ref(
      fromPartial<ComfyWorkflow>({ path: 'other.json', isPersisted: true }),
    )
    vi.mocked(useWorkflowService().openWorkflow).mockResolvedValueOnce(false)
    const { menuItems } = useWorkflowActionsMenu(vi.fn(), {
      isRoot: true,
      workflow: customWorkflow,
    })

    await findItem(menuItems.value, 'deployToComfyApi.buttonLabel').command?.()

    expect(
      lazyDeployToComfyApiDialog.openDeployToComfyApiDialog,
    ).not.toHaveBeenCalled()
  })

  it.for([
    'g.rename',
    'menuLabels.Save',
    'menuLabels.Save As',
    'menuLabels.Export',
    'menuLabels.Export (API)',
    'menuLabels.Export (Workflow Image)',
    'breadcrumbsMenu.enterAppMode',
    'breadcrumbsMenu.enterBuilderMode',
    'breadcrumbsMenu.clearWorkflow',
  ])(
    'does not run %s when the target workflow fails to activate',
    async (label) => {
      const customWorkflow = ref(
        fromPartial<ComfyWorkflow>({ path: 'other.json', isPersisted: true }),
      )
      vi.mocked(useWorkflowService().openWorkflow).mockResolvedValueOnce(false)
      const startRename = vi.fn()
      const { menuItems } = useWorkflowActionsMenu(startRename, {
        isRoot: true,
        workflow: customWorkflow,
      })

      await findItem(menuItems.value, label).command?.()

      expect(mockCommandStore.execute).not.toHaveBeenCalled()
      expect(startRename).not.toHaveBeenCalled()
      expect(useEnterBuilder().enterBuilder).not.toHaveBeenCalled()
    },
  )

  it('switches to custom workflow before executing rename', async () => {
    const customWorkflow = ref({
      path: 'other.json',
      isPersisted: true,
    } as ComfyWorkflow)
    const startRename = vi.fn()

    const { menuItems } = useWorkflowActionsMenu(startRename, {
      isRoot: true,
      workflow: customWorkflow,
    })
    await findItem(menuItems.value, 'g.rename').command?.()

    expect(useWorkflowService().openWorkflow).toHaveBeenCalledWith(
      customWorkflow.value,
      { initiator: 'user' },
    )
    expect(startRename).toHaveBeenCalled()
  })

  it('switches to the right-clicked workflow before opening the deploy dialog', async () => {
    const customWorkflow = ref(
      fromPartial<ComfyWorkflow>({ path: 'other.json', isPersisted: true }),
    )

    const { menuItems } = useWorkflowActionsMenu(vi.fn(), {
      isRoot: true,
      workflow: customWorkflow,
    })
    const activation: { finish?: () => void } = {}
    vi.mocked(useWorkflowService().openWorkflow).mockReturnValueOnce(
      new Promise<boolean>((resolve) => {
        activation.finish = () => resolve(true)
      }),
    )

    const deploying = findItem(
      menuItems.value,
      'deployToComfyApi.buttonLabel',
    ).command?.()

    expect(useWorkflowService().openWorkflow).toHaveBeenCalledWith(
      customWorkflow.value,
      { initiator: 'user' },
    )
    expect(
      lazyDeployToComfyApiDialog.openDeployToComfyApiDialog,
    ).not.toHaveBeenCalled()
    expect(activation.finish).toBeTypeOf('function')
    activation.finish?.()
    await deploying
    expect(
      lazyDeployToComfyApiDialog.openDeployToComfyApiDialog,
    ).toHaveBeenCalledOnce()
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
    'gates workflow write menu items by project.workflow permission for %s',
    async ([, response, projectId, expected]) => {
      try {
        if (response) {
          vi.spyOn(projectsApi, 'list').mockResolvedValueOnce(response)
          const store = useProjectsStore()
          await store.load()
          store.select(projectId)
          if (projectId === 'proj-studio' && mockWorkflowStore.activeWorkflow) {
            setProjectWorkflowMeta(
              mockWorkflowStore.activeWorkflow.instanceId,
              {
                id: 'wf-studio',
                projectId: 'proj-studio',
                latestVersion: 1,
              },
            )
          }
        }
        const { menuItems } = useWorkflowActionsMenu(vi.fn(), { isRoot: true })
        const visibleIds = menuItems.value
          .filter((item) => !('separator' in item) && item.visible !== false)
          .map((item) => ('id' in item ? item.id : undefined))

        for (const id of ['rename', 'duplicate', 'save', 'save-as', 'delete']) {
          expect(visibleIds.includes(id)).toBe(expected)
        }
        expect(visibleIds).toContain('export')
      } finally {
        clearProjectWorkflowMeta()
        setSelectedProjectId(undefined)
      }
    },
  )

  it.for([
    [
      'unmodified saved workflow from writable project with read-only selected',
      'proj-writable',
      'proj-readonly',
      false,
      ['rename', 'save', 'delete', 'duplicate'],
      ['save-as'],
    ],
    [
      'modified workflow from writable project with read-only selected',
      'proj-writable',
      'proj-readonly',
      true,
      ['rename', 'save', 'delete'],
      ['duplicate', 'save-as'],
    ],
    [
      'unmodified saved workflow from read-only project with writable selected',
      'proj-readonly',
      'proj-writable',
      false,
      ['save-as'],
      ['rename', 'save', 'delete', 'duplicate'],
    ],
  ] as const)(
    'gates retained-workflow actions for %s',
    async ([
      ,
      sourceProjectId,
      selectedProjectId,
      isModified,
      expectedVisible,
      expectedHidden,
    ]) => {
      try {
        const writableProject = {
          ...listProjectsByRole.editor.projects[1],
          id: 'proj-writable',
          name: 'Writable',
        }
        const readOnlyProject = {
          ...listProjectsByRole.viewer.projects[1],
          id: 'proj-readonly',
          name: 'ReadOnly',
        }
        vi.spyOn(projectsApi, 'list').mockResolvedValueOnce({
          ...listProjectsByRole.editor,
          projects: [
            listProjectsByRole.editor.projects[0],
            writableProject,
            readOnlyProject,
          ],
        })
        const store = useProjectsStore()
        await store.load()
        store.select(selectedProjectId)

        mockWorkflowStore.activeWorkflow = fromPartial<
          NonNullable<typeof mockWorkflowStore.activeWorkflow>
        >({
          instanceId: 'wf-retained',
          path: 'retained.json',
          isPersisted: true,
          isTemporary: false,
          isModified,
        })
        setProjectWorkflowMeta('wf-retained', {
          id: 'wf-remote',
          projectId: sourceProjectId,
          latestVersion: 1,
        })

        const { menuItems } = useWorkflowActionsMenu(vi.fn(), { isRoot: true })
        const visibleIds = menuItems.value
          .filter((item) => !('separator' in item) && item.visible !== false)
          .map((item) => ('id' in item ? item.id : undefined))

        for (const id of expectedVisible) {
          expect(visibleIds).toContain(id)
        }
        for (const id of expectedHidden) {
          expect(visibleIds).not.toContain(id)
        }
      } finally {
        clearProjectWorkflowMeta()
        setSelectedProjectId(undefined)
      }
    },
  )

  it.for([
    ['hides', 'a named project', 'proj-studio', false],
    ['offers', 'the default project', 'proj-default', true],
    ['offers', 'Projects unavailable', null, true],
  ] as const)('%s Share on Cloud in %s', async ([, , projectId, expected]) => {
    try {
      mockDistributionState.isCloud = true
      if (projectId) {
        vi.spyOn(projectsApi, 'list').mockResolvedValueOnce(
          listProjectsByRole.owner,
        )
        const store = useProjectsStore()
        await store.load()
        store.select(projectId)
      }
      const { menuItems } = useWorkflowActionsMenu(vi.fn(), { isRoot: true })
      const visibleIds = menuItems.value
        .filter((item) => !('separator' in item) && item.visible !== false)
        .map((item) => ('id' in item ? item.id : undefined))

      expect(visibleIds.includes('share')).toBe(expected)
    } finally {
      setSelectedProjectId(undefined)
    }
  })

  it.for([
    ['viewer (read)', listProjectsByRole.viewer, false],
    ['runner (read)', listProjectsByRole.runner, false],
    ['builder (write)', listProjectsByRole.builder, true],
    ['editor (write)', listProjectsByRole.editor, true],
    ['project admin (write)', listProjectsByRole.projectAdmin, true],
  ] as const)(
    'gates Delete on another member workflow in a non-default project for %s',
    async ([, response, expected]) => {
      try {
        vi.spyOn(projectsApi, 'list').mockResolvedValueOnce(response)
        const store = useProjectsStore()
        await store.load()
        store.select('proj-studio')
        if (mockWorkflowStore.activeWorkflow) {
          setProjectWorkflowMeta(mockWorkflowStore.activeWorkflow.instanceId, {
            id: 'wf-other',
            projectId: 'proj-studio',
            delete_restorable: true,
            latestVersion: 1,
          })
        }
        const { menuItems } = useWorkflowActionsMenu(vi.fn(), { isRoot: true })
        const visibleIds = menuItems.value
          .filter((item) => !('separator' in item) && item.visible !== false)
          .map((item) => ('id' in item ? item.id : undefined))
        expect(visibleIds.includes('delete')).toBe(expected)
      } finally {
        clearProjectWorkflowMeta()
        setSelectedProjectId(undefined)
      }
    },
  )
})
