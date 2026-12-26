import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { render } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'
import { defineComponent } from 'vue'
import { createI18n } from 'vue-i18n'

import type { Positionable } from '@/lib/litegraph/src/litegraph'
import { LGraphEventMode, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { useNodeMenuOptions } from '@/renderer/extensions/graphContextMenu/useNodeMenuOptions'

vi.mock(import('@/scripts/app'))

vi.mock<unknown>(
  import('@/renderer/extensions/graphContextMenu/useNodeCustomization'),
  () => ({
    useNodeCustomization: () => ({
      shapeOptions: [],
      applyShape: vi.fn(),
      applyColor: vi.fn(),
      colorOptions: [],
    }),
  }),
)

vi.mock(
  import('@/renderer/extensions/graphContextMenu/useSelectedNodeActions'),
  () => ({
    useSelectedNodeActions: () => ({
      fitSelectedNodeHeights: vi.fn(),
      toggleNodeCollapse: vi.fn(),
      toggleNodeSlotCompaction: vi.fn(),
      toggleNodePin: vi.fn(),
      toggleNodeBypass: vi.fn(),
      runBranch: vi.fn(),
    }),
  }),
)

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: {} },
  missingWarn: false,
  fallbackWarn: false,
})

const nodeWithMode = (mode: LGraphEventMode, id = 1): LGraphNode => {
  const node = new LGraphNode('Test')
  node.id = toNodeId(id)
  node.mode = mode
  return node
}

const selectNodes = (selected: LGraphNode[]) => {
  const canvasStore = useCanvasStore()
  vi.spyOn(canvasStore, 'canvas', 'get').mockReturnValue({
    selectedItems: new Set<Positionable>(selected),
  } as ReturnType<typeof canvasStore.getCanvas>)
}

const getBypassLabel = (selected: LGraphNode[]): string => {
  selectNodes(selected)

  let label = ''
  const Wrapper = defineComponent({
    setup() {
      const { getBypassOption } = useNodeMenuOptions()
      label = getBypassOption(() => {}).label ?? ''
      return () => null
    },
  })
  render(Wrapper, { global: { plugins: [i18n] } })
  return label
}

describe('useNodeMenuOptions.getBypassOption', () => {
  it('labels as "Bypass" when no node is bypassed', () => {
    expect(getBypassLabel([nodeWithMode(LGraphEventMode.ALWAYS, 1)])).toBe(
      'contextMenu.Bypass',
    )
  })

  it('labels as "Remove Bypass" when every selected node is bypassed', () => {
    expect(
      getBypassLabel([
        nodeWithMode(LGraphEventMode.BYPASS, 1),
        nodeWithMode(LGraphEventMode.BYPASS, 2),
      ]),
    ).toBe('contextMenu.Remove Bypass')
  })

  it('labels as "Bypass" on mixed selection so it matches the toggle action', () => {
    expect(
      getBypassLabel([
        nodeWithMode(LGraphEventMode.BYPASS, 1),
        nodeWithMode(LGraphEventMode.ALWAYS, 2),
      ]),
    ).toBe('contextMenu.Bypass')
  })
})

describe('useNodeMenuOptions slot compaction entry', () => {
  const node = (
    overrides: { type?: string; compactSlots?: boolean } = {},
  ): LGraphNode => {
    const created = nodeWithMode(LGraphEventMode.ALWAYS)
    if (overrides.type) created.type = overrides.type
    if (overrides.compactSlots) created.flags.compactSlots = true
    return created
  }

  const compactionLabel = (
    selected: LGraphNode[],
    vueNodes = true,
  ): string | undefined => {
    const settings = useSettingStore().settingValues
    settings['Comfy.Node.SlotCompaction'] = true
    settings['Comfy.VueNodes.Enabled'] = vueNodes
    selectNodes(selected)
    let label: string | undefined
    const Wrapper = defineComponent({
      setup() {
        const { getNodeVisualOptions } = useNodeMenuOptions()
        label = getNodeVisualOptions(
          { collapsed: false, pinned: false },
          () => {},
        ).find((option) => option.id === 'compactSlots')?.label
        return () => null
      },
    })
    render(Wrapper, { global: { plugins: [i18n] } })
    return label
  }

  it.for([
    {
      name: 'an uncompacted node',
      selected: () => [node()],
      expected: 'contextMenu.Compact Slots',
    },
    {
      name: 'a compacted node',
      selected: () => [node({ compactSlots: true })],
      expected: 'contextMenu.Expand Slots',
    },
    {
      name: 'a mixed selection',
      selected: () => [node({ compactSlots: true }), node()],
      expected: 'contextMenu.Compact Slots',
    },
    { name: 'an empty selection', selected: () => [], expected: undefined },
    {
      name: 'a compacted node selected with a Reroute',
      selected: () => [node({ compactSlots: true }), node({ type: 'Reroute' })],
      expected: 'contextMenu.Expand Slots',
    },
    {
      name: 'a selection of only Reroutes',
      selected: () => [node({ type: 'Reroute' })],
      expected: undefined,
    },
  ])('offers $expected for $name', ({ selected, expected }) => {
    expect(compactionLabel(selected())).toBe(expected)
  })

  it('is hidden when Vue nodes are off', () => {
    expect(compactionLabel([node()], false)).toBeUndefined()
  })
})

describe('useNodeMenuOptions.getNodeVisualOptions', () => {
  it.for([
    { name: 'offers', collapsed: false, pinned: false, offered: true },
    { name: 'hides', collapsed: true, pinned: false, offered: false },
    { name: 'hides', collapsed: false, pinned: true, offered: false },
  ])(
    '$name Fit Height when collapsed is $collapsed and pinned is $pinned',
    ({ collapsed, pinned, offered }) => {
      let ids: (string | undefined)[] = []
      const Wrapper = defineComponent({
        setup() {
          ids = useNodeMenuOptions()
            .getNodeVisualOptions({ collapsed, pinned }, () => {})
            .map((option) => option.id)
          return () => null
        },
      })
      render(Wrapper, { global: { plugins: [i18n] } })

      expect(ids.includes('fitHeight')).toBe(offered)
    },
  )
})
