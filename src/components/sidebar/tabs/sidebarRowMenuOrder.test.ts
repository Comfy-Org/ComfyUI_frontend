import userEvent from '@testing-library/user-event'
import { render, screen, within } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import NodeBookmarkTreeExplorer from '@/components/sidebar/tabs/nodeLibrary/NodeBookmarkTreeExplorer.vue'
import NodeLibrarySidebarTab from '@/components/sidebar/tabs/NodeLibrarySidebarTab.vue'
import { useAppMode } from '@/composables/useAppMode'
import type { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { useSettingStore } from '@/platform/settings/settingStore'
import AppsSidebarTab from '@/platform/workflow/management/components/sidebar/AppsSidebarTab.vue'
import WorkflowsSidebarTab from '@/platform/workflow/management/components/sidebar/WorkflowsSidebarTab.vue'
import { useWorkflowBookmarkStore } from '@/platform/workflow/management/stores/workflowBookmarkStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/workflowStore'
import { nodeOrganizationService } from '@/services/nodeOrganizationService'
import { useNodeBookmarkStore } from '@/stores/nodeBookmarkStore'
import { useSubgraphStore } from '@/stores/subgraphStore'

vi.mock(import('firebase/auth'))
vi.mock(import('@/composables/useAppMode'))
vi.mock(import('@/platform/workflow/management/services/workflowService'))
vi.mock(
  import('@/platform/telemetry/searchQuery/useSearchQueryTracking'),
  () => ({
    useSearchQueryTracking: () => undefined,
  }),
)

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  missingWarn: false,
  messages: { en: {} },
})

function readMenuEntries(menu: HTMLElement): string[] {
  const separators = new Set(within(menu).queryAllByRole('separator'))
  return [...within(menu).queryAllByRole('menuitem'), ...separators]
    .sort((a, b) =>
      a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1,
    )
    .map((el) => (separators.has(el) ? '---' : el.textContent.trim()))
}

async function openRowContextMenu(name: string): Promise<HTMLElement> {
  const user = userEvent.setup({ pointerEventsCheck: 0 })
  await user.pointer({
    keys: '[MouseRight]',
    target: screen.getByRole('treeitem', { name }),
  })
  return screen.findByRole('menu')
}

function createWorkflow(path: string, suffix: string): ComfyWorkflow {
  return fromPartial<ComfyWorkflow>({
    path,
    key: path.replace('workflows/', ''),
    filename: path.replace('workflows/', '').replace(`.${suffix}`, ''),
    isModified: false,
    isPersisted: true,
    isTemporary: false,
    suffix,
    directory: 'workflows',
  })
}

describe('Shared sidebar row menu order', () => {
  beforeEach(() => {
    useAppMode().isAppMode = computed(() => false)
    useSettingStore().settingValues['Comfy.Workflow.WorkflowTabsPosition'] =
      'Topbar'
    useSettingStore().settingValues['Comfy.NodeLibrary.Bookmarks.V2'] = []
    vi.mocked(useWorkflowStore().syncWorkflows).mockResolvedValue(undefined)
    vi.mocked(useWorkflowBookmarkStore().loadBookmarks).mockResolvedValue(
      undefined,
    )
    Object.assign(useWorkflowStore(), {
      workflows: [],
      persistedWorkflows: [],
      bookmarkedWorkflows: [],
      openWorkflows: [],
    })
  })

  it('places Delete last after a separator in the workflows sidebar', async () => {
    const workflow = createWorkflow('workflows/sample.json', 'json')
    Object.assign(useWorkflowStore(), {
      workflows: [workflow],
      persistedWorkflows: [workflow],
    })

    render(WorkflowsSidebarTab, {
      global: { plugins: [i18n] },
    })
    await nextTick()

    const menu = await openRowContextMenu('sample')

    expect(readMenuEntries(menu)).toEqual([
      'g.rename',
      'g.insert',
      'g.duplicate',
      '---',
      'g.delete',
    ])
  })

  it('places Delete last after a separator in the apps sidebar', async () => {
    useAppMode().isAppMode = computed(() => true)
    const appWorkflow = createWorkflow('workflows/my-app.app.json', 'app.json')
    Object.assign(useWorkflowStore(), {
      workflows: [appWorkflow],
      persistedWorkflows: [appWorkflow],
    })

    render(AppsSidebarTab, {
      global: { plugins: [i18n] },
    })
    await nextTick()

    const menu = await openRowContextMenu('my-app')

    expect(readMenuEntries(menu)).toEqual([
      'g.rename',
      'g.duplicate',
      '---',
      'g.delete',
    ])
  })

  it('places Delete last after a separator in node library bookmark folders', async () => {
    const folderDef = fromPartial<ComfyNodeDefImpl>({
      name: 'MyFolder',
      category: '',
      nodePath: 'MyFolder/',
      isDummyFolder: true,
      display_name: 'MyFolder',
    })
    Object.assign(useNodeBookmarkStore(), {
      bookmarksCustomization: {},
      bookmarkedRoot: {
        key: 'root',
        label: 'Root',
        leaf: false,
        children: [
          {
            key: 'MyFolder/',
            label: 'MyFolder',
            leaf: false,
            data: folderDef,
            children: [],
          },
        ],
      },
    })

    render(NodeBookmarkTreeExplorer, {
      props: { filteredNodeDefs: [], openNodeHelp: vi.fn() },
      global: { plugins: [i18n] },
    })
    await nextTick()

    const menu = await openRowContextMenu('MyFolder')

    expect(readMenuEntries(menu)).toEqual([
      'g.newFolder',
      'g.rename',
      'g.customize',
      '---',
      'g.delete',
    ])
  })

  it('shows Delete without a leading separator on user blueprints in the node library', async () => {
    const blueprint = fromPartial<ComfyNodeDefImpl>({
      name: 'SubgraphBlueprint.Mine',
      display_name: 'Mine',
    })
    vi.mocked(useSubgraphStore().isUserBlueprint).mockImplementation(
      (name) => name === blueprint.name,
    )
    vi.spyOn(nodeOrganizationService, 'organizeNodes').mockReturnValue({
      key: 'root',
      label: 'Root',
      children: [
        {
          key: 'blueprint',
          label: 'Mine',
          leaf: true,
          data: blueprint,
        },
      ],
    })
    Object.assign(useNodeBookmarkStore(), {
      bookmarksCustomization: {},
      bookmarkedRoot: { key: 'root', label: 'Root', leaf: false, children: [] },
    })

    render(NodeLibrarySidebarTab, {
      global: { plugins: [i18n] },
    })
    await nextTick()

    const menu = await openRowContextMenu('Mine')

    expect(readMenuEntries(menu)).toEqual(['g.delete'])
  })
})
