import { render } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, defineComponent, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import type { useSelectionState } from '@/composables/graph/useSelectionState'
import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { setSelectedProjectId } from '@/platform/remote/ingest/selectedProject'
import { listProjectsByRole } from '@/platform/workspace/api/__fixtures__/projects'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import { useMoreOptionsMenu } from '@/renderer/extensions/graphContextMenu/useMoreOptionsMenu'

vi.mock(import('@/platform/workspace/api/projectsApi'))

const selectedNodes = ref<LGraphNode[]>([])
const hasOutputNodesSelected = computed(() => selectedNodes.value.length > 0)

vi.mock(import('@/composables/graph/useSelectionState'), () => ({
  useSelectionState: () =>
    ({
      selectedItems: selectedNodes,
      selectedNodes,
      hasOutputNodesSelected,
      hasSubgraphs: computed(() => false),
      hasImageNode: computed(() => false),
      canOpenNodeInfo: computed(() => false),
      hasMultipleSelection: computed(() => false),
      isSingleNode: computed(() => true),
      hasAnySelection: computed(() => selectedNodes.value.length > 0),
      computeSelectionFlags: () => ({
        hasAny: true,
        hasMultiple: false,
        allPinned: false,
        allBypassed: false,
        allCollapsed: false,
        allMuted: false,
        hasSubgraphs: false,
        hasConvertibleToSubgraph: false
      })
    }) as unknown as ReturnType<typeof useSelectionState>
}))

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: {} },
  missingWarn: false,
  fallbackWarn: false
})

function mountMoreOptionsMenu() {
  let result!: ReturnType<typeof useMoreOptionsMenu>
  const Harness = defineComponent({
    setup() {
      result = useMoreOptionsMenu()
      return () => null
    }
  })
  render(Harness, { global: { plugins: [i18n] } })
  return result
}

beforeEach(() => {
  setSelectedProjectId(undefined)
  selectedNodes.value = [new LGraphNode('Output')]
})

describe('useMoreOptionsMenu project permissions', () => {
  it.for([
    ['viewer in project', listProjectsByRole.viewer, 'proj-studio', false],
    ['editor in project', listProjectsByRole.editor, 'proj-studio', true],
    [
      'project_admin in project',
      listProjectsByRole.projectAdmin,
      'proj-studio',
      true
    ],
    [
      'workspace_admin in project',
      listProjectsByRole.workspaceAdmin,
      'proj-studio',
      true
    ],
    ['owner in project', listProjectsByRole.owner, 'proj-studio', true],
    [
      'viewer in default project',
      listProjectsByRole.viewer,
      'proj-default',
      true
    ],
    ['projects off', null, null, true]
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
        (option) => 'id' in option && option.id === 'runBranch'
      )

      expect(hasRunBranch).toBe(expected)
    }
  )
})
