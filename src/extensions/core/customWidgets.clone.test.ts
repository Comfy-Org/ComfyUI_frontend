import type { ComfyNodeDef } from '@comfyorg/object-info-parser'
import { fromAny } from '@total-typescript/shoehorn'
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { app } from '@/scripts/app'

import { customWidgetsExtension } from './customWidgets'

const TEST_CUSTOM_COMBO_TYPE = 'test/CustomComboCopyPaste'

class TestCustomComboNode extends LGraphNode {
  static override title = 'CustomCombo'

  constructor() {
    super('CustomCombo')
    this.serialize_widgets = true
    this.addOutput('value', '*')
    this.addWidget('combo', 'value', '', () => {}, {
      values: [] as string[],
    })
  }
}

function findWidget(node: LGraphNode, name: string) {
  return node.widgets?.find((widget) => widget.name === name)
}

describe('CustomCombo copy/paste', () => {
  beforeAll(async () => {
    await customWidgetsExtension.beforeRegisterNodeDef?.(
      TestCustomComboNode,
      { name: 'CustomCombo' } as ComfyNodeDef,
      app,
    )
  })

  beforeEach(() => {
    LiteGraph.registerNodeType(TEST_CUSTOM_COMBO_TYPE, TestCustomComboNode)
  })

  it('preserves combo options and selected value through clone and paste', () => {
    const graph = new LGraph()
    type AppWithRootGraph = { rootGraphInternal?: LGraph }
    const appWithRootGraph = fromAny<AppWithRootGraph, unknown>(app)
    const previousRootGraph = appWithRootGraph.rootGraphInternal
    appWithRootGraph.rootGraphInternal = graph

    try {
      const original = LiteGraph.createNode(TEST_CUSTOM_COMBO_TYPE)!
      graph.add(original)

      findWidget(original, 'option1')!.value = 'alpha'
      findWidget(original, 'option2')!.value = 'beta'
      findWidget(original, 'option3')!.value = 'gamma'
      findWidget(original, 'value')!.value = 'beta'

      const clonedSerialized = original.clone()?.serialize()

      expect(clonedSerialized).toBeDefined()

      const pasted = LiteGraph.createNode(TEST_CUSTOM_COMBO_TYPE)!
      pasted.configure(clonedSerialized!)
      graph.add(pasted)

      expect(findWidget(pasted, 'value')!.value).toBe('beta')
      expect(findWidget(pasted, 'option1')!.value).toBe('alpha')
      expect(findWidget(pasted, 'option2')!.value).toBe('beta')
      expect(findWidget(pasted, 'option3')!.value).toBe('gamma')
      expect(findWidget(pasted, 'value')!.options.values).toEqual([
        'alpha',
        'beta',
        'gamma',
      ])
    } finally {
      appWithRootGraph.rootGraphInternal = previousRootGraph
    }
  })
})
