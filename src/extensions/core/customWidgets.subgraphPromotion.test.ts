import type { ComfyNodeDef } from '@comfyorg/object-info-parser'
import { assert, beforeAll, beforeEach, describe, expect, it } from 'vitest'

import { promoteValueWidgetViaSubgraphInput } from '@/core/graph/subgraph/promotionUtils'
import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import {
  createTestSubgraph,
  createTestSubgraphNode,
  resetSubgraphFixtureState,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { app } from '@/scripts/app'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import { graphToPrompt } from '@/utils/executionUtil'

import { customWidgetsExtension } from './customWidgets'

const TEST_CUSTOM_COMBO_TYPE = 'test/CustomComboSubgraphPromotion'
const TEST_CUSTOM_COMBO_UNCONVERTED_TYPE =
  'test/CustomComboUnconvertedSubgraphPromotion'

class TestCustomComboNode extends LGraphNode {
  static override title = 'CustomCombo'

  constructor() {
    super('CustomCombo')
    this.comfyClass = 'CustomCombo'
    this.serialize_widgets = true
    this.addOutput('STRING', 'STRING')
    this.addOutput('INDEX', 'INT')

    const input = this.addInput('choice', 'COMBO')
    this.addWidget('combo', 'choice', '', () => {}, {
      values: [] as string[],
    })
    input.widget = { name: 'choice' }
  }
}

class TestCustomComboNodeWithoutInput extends LGraphNode {
  static override title = 'CustomCombo'

  constructor() {
    super('CustomCombo')
    this.comfyClass = 'CustomCombo'
    this.serialize_widgets = true
    this.addOutput('STRING', 'STRING')
    this.addOutput('INDEX', 'INT')

    this.addWidget('combo', 'choice', '', () => {}, {
      values: [] as string[],
    })
  }
}

function findWidget(node: LGraphNode, name: string) {
  return node.widgets?.find((widget) => widget.name === name)
}

describe('CustomCombo index widget after subgraph promotion', () => {
  beforeAll(async () => {
    await customWidgetsExtension.beforeRegisterNodeDef?.(
      TestCustomComboNode,
      { name: 'CustomCombo' } as ComfyNodeDef,
      app,
    )
    await customWidgetsExtension.beforeRegisterNodeDef?.(
      TestCustomComboNodeWithoutInput,
      { name: 'CustomCombo' } as ComfyNodeDef,
      app,
    )
  })

  beforeEach(() => {
    LiteGraph.registerNodeType(TEST_CUSTOM_COMBO_TYPE, TestCustomComboNode)
    LiteGraph.registerNodeType(
      TEST_CUSTOM_COMBO_UNCONVERTED_TYPE,
      TestCustomComboNodeWithoutInput,
    )
    resetSubgraphFixtureState()
  })

  it('resolves INDEX from the promoted host choice, not the frozen interior value', async () => {
    const rootGraph = new LGraph()
    type AppWithRootGraph = { rootGraphInternal?: LGraph }
    const appWithRootGraph = app as unknown as AppWithRootGraph
    const previousRootGraph = appWithRootGraph.rootGraphInternal
    appWithRootGraph.rootGraphInternal = rootGraph

    try {
      const subgraph = createTestSubgraph({ rootGraph })
      const comboNode = LiteGraph.createNode(TEST_CUSTOM_COMBO_TYPE)!
      subgraph.add(comboNode)

      findWidget(comboNode, 'option1')!.value = 'one'
      findWidget(comboNode, 'option2')!.value = 'two'
      findWidget(comboNode, 'option3')!.value = 'three'
      findWidget(comboNode, 'option4')!.value = 'four'
      findWidget(comboNode, 'choice')!.value = 'one'

      const host = createTestSubgraphNode(subgraph)
      host.comfyClass = 'Subgraph'
      host.graph?.add(host)

      const choiceWidget = findWidget(comboNode, 'choice')!
      const result = promoteValueWidgetViaSubgraphInput(
        host,
        comboNode,
        choiceWidget,
      )
      expect(result.ok).toBe(true)

      const hostInput = host.inputs.find(
        (input) => input._subgraphSlot?.name === 'choice',
      )
      assert.exists(hostInput?.widgetId, 'Missing promoted host input')

      useWidgetValueStore().setValue(hostInput.widgetId, 'four')

      const { output } = await graphToPrompt(rootGraph)
      const promptInputs = output[`${host.id}:${comboNode.id}`].inputs

      expect(promptInputs.index, 'four is index 3 of the options').toBe(3)
    } finally {
      appWithRootGraph.rootGraphInternal = previousRootGraph
    }
  })

  it('resolves INDEX from the interior widget when choice was never promoted', async () => {
    const rootGraph = new LGraph()
    type AppWithRootGraph = { rootGraphInternal?: LGraph }
    const appWithRootGraph = app as unknown as AppWithRootGraph
    const previousRootGraph = appWithRootGraph.rootGraphInternal
    appWithRootGraph.rootGraphInternal = rootGraph

    try {
      const comboNode = LiteGraph.createNode(
        TEST_CUSTOM_COMBO_UNCONVERTED_TYPE,
      )!
      rootGraph.add(comboNode)

      findWidget(comboNode, 'option1')!.value = 'one'
      findWidget(comboNode, 'option2')!.value = 'two'
      findWidget(comboNode, 'option3')!.value = 'three'
      findWidget(comboNode, 'choice')!.value = 'two'

      const { output } = await graphToPrompt(rootGraph)
      const promptInputs = output[comboNode.id].inputs

      expect(promptInputs.index, 'two is index 1 of the options').toBe(1)
    } finally {
      appWithRootGraph.rootGraphInternal = previousRootGraph
    }
  })
})
