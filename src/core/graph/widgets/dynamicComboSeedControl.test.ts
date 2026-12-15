import { describe, expect, test } from 'vitest'

import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useLitegraphService } from '@/services/litegraphService'
import type { InputSpec } from '@comfyorg/object-info-parser'
import { transformInputSpecV1ToV2 } from '@comfyorg/object-info-parser/migration'

function seedComboNode(withTopLevelSeed = false) {
  const graph = new LGraph()
  const node = new LGraphNode('SeedInDynamicCombo')
  node.widgets = []
  graph.add(node)
  if (withTopLevelSeed)
    useLitegraphService().addNodeInput(
      node,
      transformInputSpecV1ToV2(['INT', { control_after_generate: true }], {
        name: 'seed',
        isOptional: false
      })
    )
  const seed: InputSpec = ['INT', { control_after_generate: true }]
  const spec = [
    'COMFY_DYNAMICCOMBO_V3',
    {
      options: [
        { key: 'a', inputs: { required: { prompt: ['STRING', {}], seed } } },
        { key: 'b', inputs: { required: { seed } } }
      ]
    }
  ] as InputSpec
  useLitegraphService().addNodeInput(
    node,
    transformInputSpecV1ToV2(spec, { name: 'model', isOptional: false })
  )
  return node as LGraphNode & {
    widgets: NonNullable<LGraphNode['widgets']>
  }
}

function names(node: LGraphNode) {
  return node.widgets?.map((w) => w.name) ?? []
}
function control(node: LGraphNode) {
  return node.widgets?.find((w) => w.name === 'control_after_generate')
}

describe('seed control inside a dynamic combo', () => {
  test('switching options keeps exactly one control_after_generate', () => {
    const node = seedComboNode()

    node.widgets[0].value = 'a'
    node.widgets[0].value = 'b'
    node.widgets[0].value = 'a'

    expect(names(node)).toEqual([
      'model',
      'model.prompt',
      'model.seed',
      'control_after_generate'
    ])
  })

  test('re-selecting the same option does not grow a second control', () => {
    const node = seedComboNode()

    node.widgets[0].value = 'a'
    node.widgets[0].value = 'a'

    expect(
      names(node).filter((name) => name.startsWith('control_after_generate'))
    ).toEqual(['control_after_generate'])
  })

  test('keeps the edited control mode across an option round-trip', () => {
    const node = seedComboNode()
    node.widgets[0].value = 'a'
    control(node)!.value = 'fixed'

    node.widgets[0].value = 'b'
    node.widgets[0].value = 'a'

    expect(control(node)?.value).toBe('fixed')
  })

  test('restores the combo seed control onto its own control, not another seed control', () => {
    const node = seedComboNode(true)
    const combo = node.widgets.find((w) => w.name === 'model')
    if (!combo) throw new Error('combo missing')
    combo.value = 'a'
    const controls = () =>
      node.widgets.filter((w) => w.name.startsWith('control_after_generate'))
    const [topLevel, comboControl] = controls()
    topLevel.value = 'increment'
    comboControl.value = 'fixed'

    combo.value = 'b'
    combo.value = 'a'

    expect(controls().map((w) => w.value)).toEqual(['increment', 'fixed'])
  })
})
