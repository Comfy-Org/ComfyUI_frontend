import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import type { ComfyInputsSpec } from '@comfyorg/object-info-parser'
import { describe, expect, it, vi } from 'vitest'

import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useNodeDefStore } from '@/stores/nodeDefStore'

import { PrimitiveComboNode } from './primitiveCombo'

const mockReportError = vi.hoisted(() => vi.fn())

vi.mock(import('@/scripts/app'))
vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: mockReportError,
}))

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
    output_node: false,
  })
  return useNodeDefStore().getNodeDefByName(name)!
}

function seedKSampler() {
  return seedNodeDef('KSampler', {
    required: { sampler_name: [SAMPLERS], scheduler: [SCHEDULERS] },
  })
}

function comboTarget(
  graph: LGraph,
  name: string,
  values: string[],
  type = 'KSampler',
) {
  const target = new LGraphNode(type, type)
  const widget = target.addWidget('combo', name, values[1], () => {}, {
    values,
  })
  target.addInput(name, 'COMBO', { widget: { name: widget.name } })
  graph.add(target)
  return target
}

function primitiveCombo(graph: LGraph, source = '') {
  const node = new PrimitiveComboNode('Combo')
  graph.add(node)
  const saved = node.serialize()
  node.configure({
    ...saved,
    widgets_values: ['', source, 'fixed', ''],
    widgets_values_named: undefined,
  })
  return node
}

function comboValues(widget: IBaseWidget) {
  const { values } = widget.options
  return typeof values === 'function' ? values() : values
}

function widgetValues(node: LGraphNode) {
  return Object.fromEntries(
    node
      .widgets!.filter((w) => w.serialize !== false)
      .map((w) => [w.name, w.value]),
  )
}

describe('PrimitiveCombo', () => {
  it('writes its value into every linked combo widget at queue time', () => {
    seedKSampler()
    const graph = new LGraph()
    const node = primitiveCombo(graph, 'KSampler.scheduler')
    const first = comboTarget(graph, 'scheduler', SCHEDULERS)
    const second = comboTarget(graph, 'scheduler', SCHEDULERS)
    node.connect(0, first, 0)
    node.connect(0, second, 0)
    node.widgets!.find((w) => w.name === 'value')!.value = 'normal'

    node.applyToGraph()

    expect(node.isVirtualNode).toBe(true)
    expect([first, second].map((target) => target.widgets![0].value)).toEqual([
      'normal',
      'normal',
    ])
  })

  it('lists the bound input options from its node definition, linked or not', () => {
    seedKSampler()
    const graph = new LGraph()
    const node = primitiveCombo(graph, 'KSampler.scheduler')
    const target = comboTarget(graph, 'scheduler', ['karras'])
    node.connect(0, target, 0)
    const value = node.widgets!.find((w) => w.name === 'value')!

    expect(value.options.values).toEqual(SCHEDULERS)

    target.disconnectInput(0)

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
      source: 'KSampler.sampler_name',
    })
  })

  it('keeps the saved value and source when the source node is not installed', () => {
    seedKSampler()
    const graph = new LGraph()
    const node = primitiveCombo(graph, 'MissingPack.choice')
    const value = node.widgets!.find((w) => w.name === 'value')!
    value.value = 'kept'
    const picker = node.widgets!.find((w) => w.name === 'source')!

    expect(value.value).toBe('kept')
    expect(value.hidden).toBe(false)
    expect(picker.value).toBe('MissingPack.choice')
    expect(comboValues(picker)).not.toContain('MissingPack.choice')
  })

  it('binds to the source chosen in its options source select', () => {
    seedKSampler()
    seedNodeDef('Upscale', { required: { method: [['bicubic', 'lanczos']] } })
    const graph = new LGraph()
    const node = primitiveCombo(graph)
    const picker = node.widgets!.find((w) => w.name === 'source')!

    expect(comboValues(picker)).toEqual([
      'KSampler.sampler_name',
      'KSampler.scheduler',
      'Upscale.method',
    ])
    expect(picker.options.getOptionLabel?.('KSampler.scheduler')).toBe(
      'KSampler · scheduler',
    )

    picker.callback?.('KSampler.scheduler')

    expect(widgetValues(node)).toMatchObject({
      value: 'normal',
      source: 'KSampler.scheduler',
    })
    expect(picker.value).toBe('KSampler.scheduler')
    expect(node.widgets!.find((w) => w.name === 'value')!.label).toBe(
      'scheduler',
    )
  })

  it.for([
    {
      target: 'the input it is bound to',
      type: 'KSampler',
      name: 'sampler_name',
      values: SAMPLERS,
      linked: true,
    },
    {
      target: 'another node offering every bound option and more',
      type: 'SamplerSelector',
      name: 'sampler',
      values: [...SAMPLERS, 'lms'],
      linked: true,
    },
    {
      target: 'another node missing one bound option',
      type: 'SamplerSelector',
      name: 'sampler',
      values: ['euler', 'heun'],
      linked: false,
    },
    {
      target: 'a combo input with other options',
      type: 'KSampler',
      name: 'scheduler',
      values: SCHEDULERS,
      linked: false,
    },
  ])(
    'links a bound Combo to $target only when it accepts every option',
    ({ type, name, values, linked }) => {
      seedKSampler()
      const graph = new LGraph()
      const node = primitiveCombo(graph, 'KSampler.sampler_name')
      const target = comboTarget(graph, name, values, type)

      expect(node.canConnectTo(target, target.inputs[0], node.outputs[0])).toBe(
        linked,
      )
      expect(node.connect(0, target, 0) !== null).toBe(linked)
    },
  )

  it('refuses a link to a combo input whose options callback throws', () => {
    seedKSampler()
    const graph = new LGraph()
    const node = primitiveCombo(graph, 'KSampler.sampler_name')
    const target = new LGraphNode('BrokenSelector', 'BrokenSelector')
    target.addWidget('combo', 'sampler', 'euler', () => {}, {
      values: () => {
        throw new Error('broken')
      },
    })
    target.addInput('sampler', 'COMBO', { widget: { name: 'sampler' } })
    graph.add(target)

    expect(node.connect(0, target, 0)).toBeNull()
    expect(mockReportError).toHaveBeenCalledWith(expect.any(Error), {
      errorType: 'error_reading_combo_options',
      surface: 'graph',
    })
  })

  it('lists the options of a linked combo that computes them when its source node is not installed', () => {
    const graph = new LGraph()
    const node = primitiveCombo(graph, 'MissingPack.choice')
    const value = node.widgets!.find((w) => w.name === 'value')!
    value.value = 'karras'
    const target = new LGraphNode('Selector', 'Selector')
    target.addWidget('combo', 'scheduler', 'normal', () => {}, {
      values: () => SCHEDULERS,
    })
    target.addInput('scheduler', 'COMBO', { widget: { name: 'scheduler' } })
    graph.add(target)

    node.connect(0, target, 0)

    expect(comboValues(value)).toEqual(SCHEDULERS)
  })

  it.for([
    { source: 'Pack.v2.Selector.choice', label: 'choice' },
    { source: 'Pack', label: undefined },
    { source: '.choice', label: undefined },
    { source: 'Pack.v2.Selector.', label: undefined },
  ])(
    'binds to a saved source $source only when it names a node input',
    ({ source, label }) => {
      seedNodeDef('Pack.v2.Selector', { required: { choice: [['a', 'b']] } })
      const value = primitiveCombo(new LGraph(), source).widgets!.find(
        (w) => w.name === 'value',
      )!

      expect({ label: value.label, hidden: value.hidden }).toEqual({
        label,
        hidden: label === undefined,
      })
    },
  )

  it('links an unbound Combo to any combo input', () => {
    seedKSampler()
    const graph = new LGraph()
    const node = primitiveCombo(graph)
    const target = comboTarget(graph, 'scheduler', SCHEDULERS)

    expect(node.canConnectTo(target, target.inputs[0], node.outputs[0])).toBe(
      true,
    )
    expect(node.connect(0, target, 0)).not.toBeNull()
  })

  it('hides the value and its controls until the node is bound or linked', () => {
    const graph = new LGraph()
    const node = primitiveCombo(graph)

    expect(node.widgets!.filter((w) => w.hidden).map((w) => w.name)).toEqual([
      'value',
      'control_after_generate',
      'options_filter',
      'clear_source',
    ])
  })

  it('clears its source and links so the next link binds it again', () => {
    seedKSampler()
    const graph = new LGraph()
    const node = primitiveCombo(graph)
    const sampler = comboTarget(graph, 'sampler_name', SAMPLERS)
    const scheduler = comboTarget(graph, 'scheduler', SCHEDULERS)
    node.connect(0, sampler, 0)
    const clear = node.widgets!.find((w) => w.name === 'clear_source')!

    expect(clear.hidden).toBe(false)

    clear.callback?.(clear.value)

    expect(sampler.inputs[0].link).toBeNull()
    expect(widgetValues(node)).toMatchObject({ source: '' })
    expect(clear.hidden).toBe(true)

    node.connect(0, scheduler, 0)

    expect(widgetValues(node)).toMatchObject({
      value: 'karras',
      source: 'KSampler.scheduler',
    })
  })

  it('names and labels its control filter options_filter', () => {
    const node = primitiveCombo(new LGraph())

    expect(node.widgets!.find((w) => w.name === 'options_filter')!.label).toBe(
      'options_filter',
    )
  })

  it('keeps a renamed value label when it is linked', () => {
    seedKSampler()
    const graph = new LGraph()
    const node = primitiveCombo(graph, 'KSampler.scheduler')
    const value = node.widgets!.find((w) => w.name === 'value')!
    value.label = 'My Scheduler'

    node.connect(0, comboTarget(graph, 'scheduler', SCHEDULERS), 0)

    expect(value.label).toBe('My Scheduler')
  })

  it('hides its source select while it is bound and linked', () => {
    seedKSampler()
    const graph = new LGraph()
    const node = primitiveCombo(graph, 'KSampler.scheduler')
    const target = comboTarget(graph, 'scheduler', SCHEDULERS)
    const picker = node.widgets!.find((w) => w.name === 'source')!

    expect(picker.hidden).toBe(false)

    node.connect(0, target, 0)

    expect(picker.hidden).toBe(true)

    target.disconnectInput(0)

    expect(picker.hidden).toBe(false)
  })

  it.for([
    { value: 'karras', linked: true },
    { value: 'kept', linked: false },
  ])(
    'links a Combo bound to a node that is not installed only when the target lists its value $value',
    ({ value, linked }) => {
      seedKSampler()
      const graph = new LGraph()
      const node = primitiveCombo(graph, 'MissingPack.choice')
      node.widgets!.find((w) => w.name === 'value')!.value = value
      const target = comboTarget(graph, 'scheduler', SCHEDULERS)
      const source = node.widgets!.find((w) => w.name === 'source')!

      expect(node.connect(0, target, 0) !== null).toBe(linked)
      expect(source.hidden).toBe(false)
      expect(source.value).toBe('MissingPack.choice')
    },
  )
})

describe('PrimitiveCombo source options', () => {
  it('offers only combo inputs whose options are fixed in the node definition', () => {
    seedNodeDef('Mixed', {
      required: {
        sampler_name: [SAMPLERS],
        scheduler: ['COMBO', { options: SCHEDULERS }],
        steps: ['INT', {}],
        image: [['a.png'], { image_upload: true }],
        model: ['COMBO', { remote: { route: '/models' } }],
      },
      optional: { mode: [['fast', 'slow']] },
    })
    const source = primitiveCombo(new LGraph()).widgets!.find(
      (w) => w.name === 'source',
    )!

    expect(comboValues(source)).toEqual([
      'Mixed.mode',
      'Mixed.sampler_name',
      'Mixed.scheduler',
    ])
  })
})
