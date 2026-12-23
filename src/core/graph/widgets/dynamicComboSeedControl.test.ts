import type { InputSpec } from '@comfyorg/object-info-parser'
import { transformInputSpecV1ToV2 } from '@comfyorg/object-info-parser/migration'
import { assert, describe, expect, test } from 'vitest'

import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useLitegraphService } from '@/services/litegraphService'

function optionalSeedCombo(): InputSpec {
  return [
    'COMFY_DYNAMICCOMBO_V3',
    {
      options: [
        { key: 'empty', inputs: { required: { prompt: ['STRING', {}] } } },
        {
          key: 'seeded',
          inputs: {
            required: { seed: ['INT', { control_after_generate: true }] },
          },
        },
      ],
    },
  ]
}

function widget(node: LGraphNode, name: string) {
  const found = node.widgets?.find((w) => w.name === name)
  if (!found) throw new Error('Missing widget ' + name)
  return found
}

function linkedControl(node: LGraphNode, name: string) {
  const linked = widget(node, name).linkedWidgets?.[0]
  if (!linked) throw new Error('Missing control for ' + name)
  return linked
}

function seedComboNode() {
  const graph = new LGraph()
  const widgets: NonNullable<LGraphNode['widgets']> = []
  const node = Object.assign(new LGraphNode('SeedInDynamicCombo'), { widgets })
  graph.add(node)
  const seed: InputSpec = ['INT', { control_after_generate: true }]
  const spec: InputSpec = [
    'COMFY_DYNAMICCOMBO_V3',
    {
      options: [
        { key: 'a', inputs: { required: { prompt: ['STRING', {}], seed } } },
        { key: 'nested', inputs: { required: { inner: optionalSeedCombo() } } },
        { key: 'b', inputs: { required: { seed } } },
        { key: 'empty', inputs: { required: { prompt: ['STRING', {}] } } },
      ],
    },
  ]
  useLitegraphService().addNodeInput(
    node,
    transformInputSpecV1ToV2(spec, { name: 'model', isOptional: false }),
  )
  return node
}

type Widget = NonNullable<LGraphNode['widgets']>[number]

function widgetName(widget: Widget) {
  return widget.name
}

function isControlName(name: string) {
  return name.startsWith('control_after_generate')
}

function isBaseControlWidget(widget: Widget) {
  return widget.name === 'control_after_generate'
}

function names(node: LGraphNode) {
  return node.widgets?.map(widgetName) ?? []
}

function control(node: LGraphNode) {
  return node.widgets?.find(isBaseControlWidget)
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
      'control_after_generate',
    ])
  })

  test('re-selecting the same option does not grow a second control', () => {
    const node = seedComboNode()

    node.widgets[0].value = 'a'
    node.widgets[0].value = 'a'

    expect(names(node).filter(isControlName)).toEqual([
      'control_after_generate',
    ])
  })

  test('keeps the edited control mode across an option round-trip', () => {
    const node = seedComboNode()
    node.widgets[0].value = 'a'
    const editedControl = control(node)
    assert.exists(editedControl)
    editedControl.value = 'fixed'

    node.widgets[0].value = 'b'
    node.widgets[0].value = 'a'

    expect(control(node)?.value).toBe('fixed')
  })

  test('restores modes by owner when another combo takes the freed control name', () => {
    const node = seedComboNode()
    const first = node.widgets[0]
    first.value = 'a'
    const original = linkedControl(node, 'model.seed')
    original.value = 'fixed'
    first.value = 'empty'

    useLitegraphService().addNodeInput(
      node,
      transformInputSpecV1ToV2(optionalSeedCombo(), {
        name: 'other',
        isOptional: false,
      }),
    )
    widget(node, 'other').value = 'seeded'
    expect(linkedControl(node, 'other.seed').name).toBe(original.name)
    linkedControl(node, 'other.seed').value = 'increment'
    first.value = 'a'

    expect(linkedControl(node, 'model.seed').value).toBe('fixed')
    expect(linkedControl(node, 'other.seed').value).toBe('increment')
  })

  test('restores the control created when a nested combo returns to a non-default option', () => {
    const node = seedComboNode()
    const outer = node.widgets[0]
    outer.value = 'nested'
    widget(node, 'model.inner').value = 'seeded'
    linkedControl(node, 'model.inner.seed').value = 'fixed'

    outer.value = 'empty'
    outer.value = 'nested'

    expect(linkedControl(node, 'model.inner.seed').value).toBe('fixed')
  })
})
