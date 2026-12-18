import { render } from '@testing-library/vue'
import { defineComponent } from 'vue'
import { createI18n } from 'vue-i18n'
import { describe, expect, it, vi } from 'vitest'

import { useNodeMenuOptions } from '@/renderer/extensions/graphContextMenu/useNodeMenuOptions'
import type { Positionable } from '@/lib/litegraph/src/litegraph'
import { LGraphEventMode, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { toNodeId } from '@comfyorg/graph-model/nodeId'

vi.mock(import('@/scripts/app'))

vi.mock<unknown>(
  import('@/renderer/extensions/graphContextMenu/useNodeCustomization'),
  () => ({
    useNodeCustomization: () => ({
      shapeOptions: [],
      applyShape: vi.fn(),
      applyColor: vi.fn(),
      colorOptions: []
    })
  })
)

vi.mock(
  import('@/renderer/extensions/graphContextMenu/useSelectedNodeActions'),
  () => ({
    useSelectedNodeActions: () => ({
      fitSelectedNodeHeights: vi.fn(),
      toggleNodeCollapse: vi.fn(),
      toggleNodePin: vi.fn(),
      toggleNodeBypass: vi.fn(),
      runBranch: vi.fn()
    })
  })
)

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: { en: {} },
  missingWarn: false,
  fallbackWarn: false
})

const nodeWithMode = (mode: LGraphEventMode, id = 1): LGraphNode => {
  const node = new LGraphNode('Test')
  node.id = toNodeId(id)
  node.mode = mode
  return node
}

const getBypassLabel = (selected: LGraphNode[]): string => {
  const canvasStore = useCanvasStore()
  vi.spyOn(canvasStore, 'canvas', 'get').mockReturnValue({
    selectedItems: new Set<Positionable>(selected)
  } as ReturnType<typeof canvasStore.getCanvas>)

  let label = ''
  const Wrapper = defineComponent({
    setup() {
      const { getBypassOption } = useNodeMenuOptions()
      label = getBypassOption(() => {}).label ?? ''
      return () => null
    }
  })
  render(Wrapper, { global: { plugins: [i18n] } })
  return label
}

describe('useNodeMenuOptions.getBypassOption', () => {
  it('labels as "Bypass" when no node is bypassed', () => {
    expect(getBypassLabel([nodeWithMode(LGraphEventMode.ALWAYS, 1)])).toBe(
      'contextMenu.Bypass'
    )
  })

  it('labels as "Remove Bypass" when every selected node is bypassed', () => {
    expect(
      getBypassLabel([
        nodeWithMode(LGraphEventMode.BYPASS, 1),
        nodeWithMode(LGraphEventMode.BYPASS, 2)
      ])
    ).toBe('contextMenu.Remove Bypass')
  })

  it('labels as "Bypass" on mixed selection so it matches the toggle action', () => {
    expect(
      getBypassLabel([
        nodeWithMode(LGraphEventMode.BYPASS, 1),
        nodeWithMode(LGraphEventMode.ALWAYS, 2)
      ])
    ).toBe('contextMenu.Bypass')
  })
})

describe('useNodeMenuOptions.getNodeVisualOptions', () => {
  it.for([true, false])(
    'respects node collapse and resize permission %s',
    (enabled) => {
      let ids: (string | undefined)[] = []
      const Wrapper = defineComponent({
        setup() {
          ids = useNodeMenuOptions()
            .getNodeVisualOptions(
              { collapsed: false, pinned: false },
              () => {},
              [{ collapsible: enabled, resizable: enabled }]
            )
            .map((option) => option.id)
          return () => null
        }
      })
      render(Wrapper, { global: { plugins: [i18n] } })
      expect(ids.includes('fitHeight')).toBe(enabled)
      expect(ids.includes('collapse')).toBe(enabled)
    }
  )

  it.for([
    { name: 'offers', collapsed: false, pinned: false, offered: true },
    { name: 'hides', collapsed: true, pinned: false, offered: false },
    { name: 'hides', collapsed: false, pinned: true, offered: false }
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
        }
      })
      render(Wrapper, { global: { plugins: [i18n] } })

      expect(ids.includes('fitHeight')).toBe(offered)
    }
  )
})
