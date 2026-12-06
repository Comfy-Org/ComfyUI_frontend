import { describe, expect, it, vi } from 'vitest'

import type { ComfyInputsSpec } from '@comfyorg/object-info-parser'

import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useNodeDefStore } from '@/stores/nodeDefStore'

import {
  bindableComboInputs,
  onPrimitiveComboCreated,
  parseComboSource
} from './primitiveCombo'

vi.mock(import('@/scripts/app'))

const SAMPLERS = ['euler', 'heun', 'dpmpp_2m']
const SCHEDULERS = ['normal', 'karras']

function seedNodeDef(name: string, input: ComfyInputsSpec) {
  useNodeDefStore().addNodeDef({
    name,
    display_name: name,
    category: 'test',
    python_module: 'nodes',
    description: '',
    input,
    output: [],
    output_is_list: [],
    output_name: [],
    output_node: false
  })
  return useNodeDefStore().getNodeDefByName(name)!
}

function seedKSampler() {
  return seedNodeDef('KSampler', {
    required: { sampler_name: [SAMPLERS], scheduler: [SCHEDULERS] }
  })
}

function comboTarget(graph: LGraph, name: string, values: string[]) {
  const target = new LGraphNode('KSampler', 'KSampler')
  const widget = target.addWidget('combo', name, values[1], () => {}, {
    values
  })
  target.addInput(name, 'COMBO', { widget: { name: widget.name } })
  graph.add(target)
  return target
}

function primitiveCombo(graph: LGraph, source = '') {
  const node = new LGraphNode('Combo', 'PrimitiveCombo')
  node.addWidget('combo', 'value', '', () => {}, { values: [] })
  node.addWidget('text', 'source', source, () => {})
  node.addOutput('COMBO', 'COMBO')
  onPrimitiveComboCreated.call(node)
  graph.add(node)
  return node
}

function widgetValues(node: LGraphNode) {
  return Object.fromEntries(
    node
      .widgets!.filter((w) => w.serialize !== false)
      .map((w) => [w.name, w.value])
  )
}

describe(parseComboSource, () => {
  it.for([
    ['KSampler.scheduler', { nodeClass: 'KSampler', inputName: 'scheduler' }],
    [
      'Pack.v2.Selector.choice',
      { nodeClass: 'Pack.v2.Selector', inputName: 'choice' }
    ],
    ['', undefined],
    ['KSampler', undefined],
    ['.scheduler', undefined],
    ['KSampler.', undefined]
  ] as const)('parses %j', ([source, expected]) => {
    expect(parseComboSource(source)).toEqual(expected)
  })
})

describe('PrimitiveCombo', () => {
  it('lists the bound input options from its node definition, linked or not', () => {
    seedKSampler()
    const graph = new LGraph()
    const node = primitiveCombo(graph, 'KSampler.scheduler')
    const target = comboTarget(graph, 'scheduler', ['karras'])
    node.connect(0, target, 0)
    const value = node.widgets!.find((w) => w.name === 'value')!

    expect(value.options.values).toEqual(SCHEDULERS)

    target.disconnectInput(0)
    value.options.values = []

    expect(value.options.values).toEqual(SCHEDULERS)
  })

  it('binds to the first combo input it is linked to and starts from that value', () => {
    seedKSampler()
    const graph = new LGraph()
    const node = primitiveCombo(graph)
    const first = comboTarget(graph, 'sampler_name', SAMPLERS)
    const second = comboTarget(graph, 'scheduler', SCHEDULERS)

    node.connect(0, first, 0)
    node.connect(0, second, 0)

    expect(widgetValues(node)).toMatchObject({
      value: 'heun',
      source: 'KSampler.sampler_name'
    })
  })

  it('keeps the saved value and shows a warning when the source node is not installed', () => {
    const graph = new LGraph()
    const node = primitiveCombo(graph, 'MissingPack.choice')
    const value = node.widgets!.find((w) => w.name === 'value')!
    value.value = 'kept'

    expect(value.value).toBe('kept')
    expect(value.hidden).toBe(false)
    expect(node.widgets!.find((w) => w.name === 'choose_source')?.label).toBe(
      'MissingPack.choice is not installed'
    )
  })

  it('hides the value until the node is bound or linked', () => {
    const graph = new LGraph()
    const node = primitiveCombo(graph)

    expect(node.widgets!.find((w) => w.name === 'value')?.hidden).toBe(true)
  })
})

describe(bindableComboInputs, () => {
  it('offers only combo inputs whose options are fixed in the node definition', () => {
    const nodeDef = seedNodeDef('Mixed', {
      required: {
        sampler_name: [SAMPLERS],
        scheduler: ['COMBO', { options: SCHEDULERS }],
        steps: ['INT', {}],
        image: [['a.png'], { image_upload: true }],
        model: ['COMBO', { remote: { route: '/models' } }]
      },
      optional: { mode: [['fast', 'slow']] }
    })

    expect(bindableComboInputs(nodeDef)).toEqual([
      'sampler_name',
      'scheduler',
      'mode'
    ])
  })
})
