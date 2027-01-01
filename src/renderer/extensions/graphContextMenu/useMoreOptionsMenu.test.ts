import { createNodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import { render } from '@testing-library/vue'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { computed, defineComponent, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import type {
  NodeSelectionState,
  useSelectionState,
} from '@/composables/graph/useSelectionState'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { useNodeOutputDetailsStore } from '@/platform/assets/stores/nodeOutputDetailsStore'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useMoreOptionsMenu } from '@/renderer/extensions/graphContextMenu/useMoreOptionsMenu'
import { useNodeOutputStore } from '@/stores/nodeOutputStore'

vi.mock(import('@/platform/workspace/api/projectsApi'))
vi.mock(import('@/composables/useFeatureFlags'))

type SelectedItem = ReturnType<
  typeof useSelectionState
>['selectedItems']['value'][number]

const selectedItemsRef = ref<SelectedItem[]>([])
const selectionFlags = ref<NodeSelectionState>({
  collapsed: false,
  pinned: false,
})

function createSelectionStateMock(): ReturnType<typeof useSelectionState> {
  const selectedItems = computed(() => selectedItemsRef.value)
  const selectedNodes = computed(() =>
    selectedItems.value.filter(
      (item): item is LGraphNode => item instanceof LGraphNode,
    ),
  )
  return {
    selectedItems,
    selectedNodes,
    nodeDef: computed(() => null),
    canOpenNodeInfo: computed(() => false),
    openNodeInfo: () => false,
    hasAny3DNodeSelected: computed(() => false),
    hasAnySelection: computed(() => selectedItems.value.length > 0),
    hasGroupedNodesSelection: computed(() => false),
    hasSingleSelection: computed(() => selectedItems.value.length === 1),
    hasMultipleSelection: computed(() => selectedItems.value.length > 1),
    isSingleNode: computed(() => selectedNodes.value.length === 1),
    isSingleSubgraph: computed(() => false),
    isSingleImageNode: computed(() => false),
    hasSubgraphs: computed(() => false),
    hasImageNode: computed(() => false),
    hasOutputNodesSelected: computed(() => selectedNodes.value.length > 0),
    selectedNodesStates: computed(() => selectionFlags.value),
    computeSelectionFlags: () => selectionFlags.value,
  }
}

vi.mock(import('@/composables/graph/useSelectionState'), () => ({
  useSelectionState: createSelectionStateMock,
}))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: {} },
  missingWarn: false,
  fallbackWarn: false,
})

function mountMoreOptionsMenu() {
  let result!: ReturnType<typeof useMoreOptionsMenu>
  const Harness = defineComponent({
    setup() {
      result = useMoreOptionsMenu()
      return () => null
    },
  })
  render(Harness, { global: { plugins: [i18n] } })
  return result
}

beforeEach(() => {
  setSelectedProjectId(undefined)
  selectedItemsRef.value = [new LGraphNode('Output')]
  selectionFlags.value = { collapsed: false, pinned: false }
})

describe('useMoreOptionsMenu duplicate option', () => {
  function node(clonable?: boolean) {
    const created = new LGraphNode('Node')
    if (clonable !== undefined) created.clonable = clonable
    return created
  }

  it.for([
    ['a clonable node', [node()], true],
    ['a non-clonable node', [node(false)], false],
    ['only non-clonable nodes', [node(false), node(false)], false],
    ['a mix of clonable and non-clonable nodes', [node(false), node()], true],
  ] as const)(
    'decides whether to offer Duplicate for %s',
    ([, items, expected]) => {
      selectedItemsRef.value = [...items]

      const { menuOptions } = mountMoreOptionsMenu()
      const hasDuplicate = menuOptions.value.some(
        (option) => 'id' in option && option.id === 'duplicate',
      )

      expect(hasDuplicate).toBe(expected)
    },
  )
})

describe('useMoreOptionsMenu project permissions', () => {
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
    'gates Run Branch option by project.queue permission for %s',
    async ([, response, projectId, expected]) => {
      if (response) {
        vi.mocked(projectsApi.list).mockResolvedValueOnce(response)
        const store = useProjectsStore()
        await store.load()
        store.select(projectId)
      }

      const { menuOptions } = mountMoreOptionsMenu()
      const hasRunBranch = menuOptions.value.some(
        (option) => 'id' in option && option.id === 'runBranch',
      )

      expect(hasRunBranch).toBe(expected)
    },
  )
})

describe('useMoreOptionsMenu "How it was made" option', () => {
  class OutputNode extends LGraphNode {
    static override nodeData = { output_node: true }
  }
  class PlainNode extends LGraphNode {
    static override nodeData = { output_node: false }
  }

  function selectWithOutput(
    nodes: LGraphNode[],
    { flag = true, vueNodes = true, id = 'asset-1' } = {},
  ) {
    LiteGraph.vueNodesMode = vueNodes
    onTestFinished(() => {
      LiteGraph.vueNodesMode = false
    })
    Object.assign(useFeatureFlags().flags, { lineagePanelEnabled: flag })
    for (const node of nodes) {
      useNodeOutputStore().setOutputsByLocatorId(
        createNodeLocatorId(null, node.id),
        { images: [{ filename: 'a.png', type: 'output', id }] },
      )
    }
    selectedItemsRef.value = nodes
    return mountMoreOptionsMenu().menuOptions.value.find(
      (option) => option.id === 'howItWasMade',
    )
  }

  it.for([
    ['Vue nodes', true],
    ['canvas-drawn nodes', false],
  ] as const)('opens the output from the menu of %s', ([, vueNodes]) => {
    const open = vi
      .spyOn(useNodeOutputDetailsStore(), 'open')
      .mockResolvedValue()

    const option = selectWithOutput([new OutputNode('Save')], { vueNodes })
    option?.action?.()

    expect(open).toHaveBeenCalledExactlyOnceWith('asset-1')
  })

  it.for([
    ['the flag is off', () => [new OutputNode('Save')], { flag: false }],
    ['the output has no asset', () => [new OutputNode('Save')], { id: '' }],
    ['the node is not an output node', () => [new PlainNode('Load')], {}],
    [
      'several nodes are selected',
      () => [new OutputNode('Save'), new OutputNode('Save')],
      {},
    ],
  ] as const)('is absent when %s', ([, nodes, options]) => {
    expect(selectWithOutput(nodes(), options)).toBeUndefined()
  })
})
