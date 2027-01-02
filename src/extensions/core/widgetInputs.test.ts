import { graphScopeOf } from '@comfyorg/graph-model/graphScopeId'
import { toLinkId } from '@comfyorg/graph-model/linkId'
import { serializeNodeId, toNodeId } from '@comfyorg/graph-model/nodeId'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import { CONFIG, GET_CONFIG } from '@comfyorg/graph-model/widgets'
import type { ComfyNodeDef, InputSpec } from '@comfyorg/object-info-parser'
import { fromPartial } from '@total-typescript/shoehorn'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  LGraph,
  LGraphEventMode,
  LGraphNode,
  LiteGraph,
  LLink,
} from '@/lib/litegraph/src/litegraph'
import type {
  INodeInputSlot,
  INodeOutputSlot,
  ISerialisedNode,
} from '@/lib/litegraph/src/litegraph'
import { LegacyWidget } from '@/lib/litegraph/src/widgets/LegacyWidget'
import { assetService } from '@/platform/assets/services/assetService'
import { app } from '@/scripts/app'
import { useLinkStore } from '@/stores/linkStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import { createTestLink } from '@/utils/__tests__/litegraphTestUtils'

vi.mock(import('@/scripts/app'))

const {
  PrimitiveNode,
  convertToInput,
  getWidgetConfig,
  mergeIfValid,
  setWidgetConfig,
  widgetInputsExtension,
} = await import('./widgetInputs')

beforeEach(() => {
  app.canvas.graph = null
})

const { rerouteNodeExtension } = await import('./rerouteNode')
const { graphToPrompt } = await import('@/utils/executionUtil')

/**
 * Applies the extension's `beforeRegisterNodeDef` to a throwaway node class.
 * `prepare` runs first, so hooks it installs are the ones the extension chains.
 */
async function applyNodeDefHooks(
  prepare?: (nodeType: typeof LGraphNode) => void,
) {
  class TestNodeType extends LGraphNode {
    static override nodeData: LGraphNode['constructor']['nodeData']
  }
  prepare?.(TestNodeType)
  await widgetInputsExtension.beforeRegisterNodeDef?.(
    TestNodeType,
    fromPartial<ComfyNodeDef>({}),
    app,
  )
  return TestNodeType
}

function widgetSlot(
  config: InputSpec,
  name = 'value',
): INodeInputSlot | INodeOutputSlot {
  return fromPartial({
    name,
    widget: { name, [GET_CONFIG]: () => config },
  })
}

describe('PrimitiveNode', () => {
  beforeEach(() => {
    LiteGraph.namedValuesRestore = false
  })

  function intFixture() {
    const graph = new LGraph()
    const target = new LGraphNode('Target')
    graph.add(target)
    target.addInput('seed', 'INT')
    target.inputs[0].widget = {
      name: 'seed',
      [GET_CONFIG]: () => ['INT', { control_after_generate: true }],
    }
    target.addWidget('number', 'seed', 111, () => {})

    const primitive = new PrimitiveNode('Primitive')
    graph.add(primitive)
    return { graph, primitive, target }
  }

  function restoreIntPrimitive(
    primitive: InstanceType<typeof PrimitiveNode>,
    target: LGraphNode,
    values: ISerialisedNode['widgets_values'],
    named?: ISerialisedNode['widgets_values_named'],
    options?: Parameters<LGraphNode['configure']>[1],
  ) {
    vi.mocked(app).configuringGraph = true
    primitive.connect(0, target, 0)
    primitive.configure(
      fromPartial({
        widgets_values: values,
        widgets_values_named: named,
        outputs: [{ type: 'INT' }],
      }),
      options,
    )
    vi.mocked(app).configuringGraph = false
    primitive.onAfterGraphConfigured()
  }

  it('keeps its serialized value when the target widget has a stale value', () => {
    const { primitive, target } = intFixture()

    restoreIntPrimitive(primitive, target, [222])

    expect(primitive.widgets?.[0].value).toBe(222)

    primitive.widgets![0].value = 333
    primitive.applyToGraph()
    primitive.disconnectOutput(0)
    primitive.connect(0, target, 0)

    expect(primitive.widgets?.[0].value).toBe(333)
  })

  it('restores a boolean string saved for a BOOLEAN target as a boolean', () => {
    const graph = new LGraph()
    const target = new LGraphNode('Target')
    graph.add(target)
    target.addInput('enabled', 'BOOLEAN')
    target.inputs[0].widget = {
      name: 'enabled',
      [GET_CONFIG]: () => ['BOOLEAN', {}],
    }
    target.addWidget('toggle', 'enabled', true, () => {})
    const primitive = new PrimitiveNode('Primitive')
    graph.add(primitive)
    vi.mocked(app).configuringGraph = true
    primitive.connect(0, target, 0)
    primitive.configure(
      fromPartial({
        widgets_values: ['false'],
        outputs: [{ type: 'BOOLEAN' }],
      }),
    )
    vi.mocked(app).configuringGraph = false

    primitive.onAfterGraphConfigured()

    expect(primitive.widgets?.[0].value).toBe(false)
  })

  it.for([
    { label: 'null', value: null },
    { label: 'undefined', value: undefined },
  ])('restores an explicit $label value', ({ value }) => {
    const graph = new LGraph()
    const target = new LGraphNode('Target')
    graph.add(target)
    target.addInput('value', 'STRING')
    target.inputs[0].widget = {
      name: 'value',
      [GET_CONFIG]: () => ['STRING', {}],
    }
    target.addWidget('text', 'value', 'stale', () => {})
    const primitive = new PrimitiveNode('Primitive')
    graph.add(primitive)
    vi.mocked(app).configuringGraph = true
    primitive.connect(0, target, 0)
    primitive.configure(
      fromPartial({ widgets_values: [value], outputs: [{ type: 'STRING' }] }),
    )
    vi.mocked(app).configuringGraph = false

    primitive.onAfterGraphConfigured()

    expect(primitive.widgets).toHaveLength(1)
    expect(primitive.widgets?.[0].value).toBe(value)
  })

  it.for([
    { global: true, options: undefined },
    { global: false, options: { restoreNamed: true } },
  ])(
    'restores named main and control values with $global and $options',
    ({ global, options }) => {
      LiteGraph.namedValuesRestore = global
      const { primitive, target } = intFixture()

      restoreIntPrimitive(
        primitive,
        target,
        [222, 'randomize'],
        {
          value: 333,
          control_after_generate: 'fixed',
        },
        options,
      )

      expect(primitive.widgets?.[0].value).toBe(333)
      expect(primitive.widgets?.[1].value).toBe('fixed')
    },
  )

  function stringFixture() {
    const graph = new LGraph()
    const addTarget = (title: string) => {
      const node = new LGraphNode(title)
      graph.add(node)
      node.addInput('text', 'STRING')
      node.inputs[0].widget = {
        name: 'text',
        [GET_CONFIG]: () => ['STRING', {}],
      }
      node.addWidget('text', 'text', 'stale', () => {})
      return node
    }
    const target = addTarget('Target')
    const primitive = new PrimitiveNode('Primitive')
    graph.add(primitive)
    primitive.connect(0, target, 0)
    return { addTarget, graph, primitive, target }
  }

  it.for([
    { replace: true, expected: 'seed=42' },
    { replace: false, expected: 'seed=%Source.seed%' },
  ])(
    'applies text replacements only when enabled (replace: $replace)',
    ({ replace, expected }) => {
      const { graph, primitive, target } = stringFixture()
      const source = new LGraphNode('Source')
      graph.add(source)
      source.addWidget('number', 'seed', 42, () => {})
      primitive.properties['Run widget replace on values'] = replace
      primitive.widgets![0].value = 'seed=%Source.seed%'

      primitive.applyToGraph()

      expect(target.widgets?.[0].value).toBe(expected)
    },
  )

  it('also applies its value to the targets of extra links', () => {
    const { addTarget, primitive, target } = stringFixture()
    const pending = addTarget('Pending')
    primitive.widgets![0].value = 'shared'

    primitive.applyToGraph([
      fromPartial<LLink>({ target_id: pending.id, target_slot: 0 }),
    ])

    expect(target.widgets?.[0].value).toBe('shared')
    expect(pending.widgets?.[0].value).toBe('shared')
  })

  it('restores mounted primitive values by name on opt-in', () => {
    const { primitive, target } = intFixture()
    primitive.connect(0, target, 0)

    primitive.configure(
      {
        ...primitive.serialize(),
        widgets_values: [222, 'randomize'],
        widgets_values_named: { value: 333, control_after_generate: 'fixed' },
      },
      { restoreNamed: true },
    )

    expect(primitive.widgets?.map(({ value }) => value)).toEqual([333, 'fixed'])
    expect(LiteGraph.namedValuesRestore).toBe(false)
  })

  it('does not apply a serialized value left over from an unresolved output type', () => {
    const graph = new LGraph()
    const target = new LGraphNode('Loader')
    target.comfyClass = 'CheckpointLoaderSimple'
    graph.add(target)
    target.addInput('ckpt_name', 'COMBO')
    target.inputs[0].widget = {
      name: 'ckpt_name',
      [GET_CONFIG]: () => [['a.safetensors', 'b.safetensors'], {}],
    }
    target.addWidget('combo', 'ckpt_name', 'a.safetensors', () => {}, {
      values: ['a.safetensors', 'b.safetensors'],
    })

    const primitive = new PrimitiveNode('Primitive')
    graph.add(primitive)
    primitive.configure(
      fromPartial({ widgets_values: [222], outputs: [{ type: '*' }] }),
    )

    primitive.connect(0, target, 0)

    expect(primitive.widgets?.[0].value).toBe('a.safetensors')
  })

  it('keeps its serialized value for an asset browser widget', () => {
    vi.spyOn(assetService, 'shouldUseWidgetAssetPicker').mockReturnValue(true)
    const graph = new LGraph()
    const target = new LGraphNode('Target')
    target.comfyClass = 'CheckpointLoaderSimple'
    graph.add(target)
    target.addInput('ckpt_name', 'COMBO')
    target.inputs[0].widget = {
      name: 'ckpt_name',
      [GET_CONFIG]: () => [
        ['target.safetensors', 'serialized.safetensors'],
        {},
      ],
    }
    target.addWidget('combo', 'ckpt_name', 'target.safetensors', () => {}, {
      values: ['target.safetensors', 'serialized.safetensors'],
    })

    const primitive = new PrimitiveNode('Primitive')
    graph.add(primitive)
    vi.mocked(app).configuringGraph = true
    primitive.connect(0, target, 0)
    primitive.configure(
      fromPartial({
        widgets_values: ['serialized.safetensors'],
        outputs: [{ type: 'COMBO' }],
      }),
    )
    vi.mocked(app).configuringGraph = false

    primitive.onAfterGraphConfigured()

    expect(primitive.widgets?.[0]).toMatchObject({
      type: 'asset',
      value: 'serialized.safetensors',
    })
  })

  it('uses the legacy fallback for unsupported widget types', () => {
    const graph = new LGraph()
    const target = new LGraphNode('Target')
    graph.add(target)
    target.addInput('value', 'CUSTOM_WIDGET')
    target.inputs[0].widget = {
      name: 'value',
      [GET_CONFIG]: () => ['CUSTOM_WIDGET', {}],
    }

    const primitive = new PrimitiveNode('Primitive')
    graph.add(primitive)
    primitive.connect(0, target, 0)

    expect(primitive.widgets?.[0]).toBeInstanceOf(LegacyWidget)
    expect(primitive.widgets?.[0].type).toBe('custom_widget')
  })

  it('rejects an array slot type when no widget describes its construction', () => {
    const primitive = new PrimitiveNode('Primitive')
    const target = new LGraphNode('Target')
    target.addInput('seed', ['INT'])

    expect(primitive.onConnectOutput(0, '*', target.inputs[0], target, 0)).toBe(
      false,
    )
  })

  it.for(['AUDIOUPLOAD', 'IMAGEUPLOAD', 'WEBCAM'])(
    'refuses a host-bound %s input',
    (hostBoundType) => {
      const primitive = new PrimitiveNode('Primitive')
      const target = new LGraphNode('Loader')
      target.addInput('upload', hostBoundType)
      target.inputs[0].widget = {
        name: 'upload',
        [GET_CONFIG]: () => [hostBoundType, {}],
      }

      expect(
        primitive.onConnectOutput(0, '*', target.inputs[0], target, 0),
      ).toBe(false)
    },
  )

  it.for(['AUDIOUPLOAD', 'IMAGEUPLOAD', 'WEBCAM'])(
    'disconnects a host-bound %s link restored from a saved workflow',
    (hostBoundType) => {
      const graph = new LGraph()
      const target = new LGraphNode('Loader')
      graph.add(target)
      target.addInput('host_bound', hostBoundType)
      target.inputs[0].widget = {
        name: 'host_bound',
        [GET_CONFIG]: () => [hostBoundType, {}],
      }
      const primitive = new PrimitiveNode('Primitive')
      graph.add(primitive)
      vi.mocked(app).configuringGraph = true
      primitive.outputs[0].type = hostBoundType
      const { id: linkId } = createTestLink(graph, primitive, 0, target, 0)
      primitive.configure(
        fromPartial({
          widgets_values: ['host-bound-value'],
          outputs: [{ type: hostBoundType, links: [linkId] }],
        }),
      )
      vi.mocked(app).configuringGraph = false
      expect(primitive.isOutputConnected(0)).toBe(true)

      expect(() => primitive.onAfterGraphConfigured()).not.toThrow()
      expect(primitive.isOutputConnected(0)).toBe(false)
      expect(target.isInputConnected(0)).toBe(false)
      expect(primitive.widgets ?? []).toHaveLength(0)
      expect(
        useWidgetValueStore().getRestoredWidgetValue(
          graph.rootGraph.id,
          primitive.id,
          { name: 'value', type: 'button', options: {} },
          0,
        ),
      ).toBeUndefined()
    },
  )

  it.for([
    { order: [0, 1], label: 'after' },
    { order: [1, 0], label: 'before' },
  ])(
    'drops a restored host-bound link $label a compatible link',
    ({ order }) => {
      const graph = new LGraph()
      const compatibleTarget = new LGraphNode('Target')
      graph.add(compatibleTarget)
      compatibleTarget.addInput('seed', 'INT')
      compatibleTarget.inputs[0].widget = {
        name: 'seed',
        [GET_CONFIG]: () => ['INT', {}],
      }
      const hostBoundTarget = new LGraphNode('LoadImage')
      graph.add(hostBoundTarget)
      hostBoundTarget.addInput('upload', 'IMAGEUPLOAD')
      hostBoundTarget.inputs[0].widget = {
        name: 'upload',
        [GET_CONFIG]: () => ['IMAGEUPLOAD', { imageInputName: 'image' }],
      }
      const primitive = new PrimitiveNode('Primitive')
      graph.add(primitive)
      vi.mocked(app).configuringGraph = true
      primitive.outputs[0].type = 'INT'
      const targets = [compatibleTarget, hostBoundTarget]
      const links = order.map((index) =>
        createTestLink(graph, primitive, 0, targets[index], 0),
      )
      primitive.configure(
        fromPartial({
          widgets_values: [42],
          outputs: [{ type: 'INT', links: links.map(({ id }) => id) }],
        }),
      )
      vi.mocked(app).configuringGraph = false

      primitive.onAfterGraphConfigured()

      expect(primitive.isOutputConnected(0)).toBe(true)
      expect(compatibleTarget.isInputConnected(0)).toBe(true)
      expect(hostBoundTarget.isInputConnected(0)).toBe(false)
      expect(primitive.widgets?.[0]).toMatchObject({ value: 42 })
    },
  )

  it('restores its serialized value through the reroute lifecycle', async () => {
    await widgetInputsExtension.registerCustomNodes?.(app)
    localStorage.setItem('Comfy.RerouteNode.DefaultVisibility', 'true')
    await rerouteNodeExtension.registerCustomNodes?.(app)
    const frameCallbacks: FrameRequestCallback[] = []
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frameCallbacks.push(callback)
      return frameCallbacks.length
    })

    const graph = new LGraph()
    const reroute = LiteGraph.createNode('Reroute')
    assert.exists(reroute, 'Reroute was not registered')
    graph.add(reroute)
    const target = new LGraphNode('Target')
    graph.add(target)
    target.addInput('seed', 'INT')
    target.inputs[0].widget = {
      name: 'seed',
      [GET_CONFIG]: () => ['INT', { control_after_generate: true }],
    }
    target.addWidget('number', 'seed', 111, () => {})
    const primitive = LiteGraph.createNode('PrimitiveNode')
    assert.instanceOf(
      primitive,
      PrimitiveNode,
      'PrimitiveNode was not registered',
    )
    graph.add(primitive)
    vi.mocked(app).configuringGraph = true
    const primitiveLinkId = toLinkId(1)
    graph._addLink(
      new LLink(
        primitiveLinkId,
        'INT',
        serializeNodeId(primitive.id),
        0,
        serializeNodeId(reroute.id),
        0,
      ),
    )
    graph._addLink(
      new LLink(
        toLinkId(2),
        'INT',
        serializeNodeId(reroute.id),
        0,
        serializeNodeId(target.id),
        0,
      ),
    )
    primitive.configure(
      fromPartial({
        widgets_values: [222],
        outputs: [{ type: 'INT', links: [primitiveLinkId] }],
      }),
    )
    vi.mocked(app).configuringGraph = false

    for (const node of graph.nodes) node.onAfterGraphConfigured?.()
    expect(primitive.widgets).toBeUndefined()

    expect(frameCallbacks).toHaveLength(1)
    frameCallbacks.shift()!(0)

    expect(primitive.widgets?.[0].value).toBe(222)
  })

  it('drops restoration when the store reports an unresolvable link', () => {
    const { graph, primitive, target } = intFixture()
    useLinkStore().registerLink(graphScopeOf(graph), {
      id: toLinkId(999),
      graphId: graphScopeOf(graph).owningGraphId,
      originNodeId: primitive.id,
      originSlot: 0,
      targetNodeId: toNodeId(42),
      targetSlot: 0,
      type: '*',
    })
    const onLastDisconnect = vi.spyOn(primitive, 'onLastDisconnect')
    primitive.configure(
      fromPartial({ widgets_values: [222], outputs: [{ type: 'INT' }] }),
    )

    primitive.onAfterGraphConfigured()

    expect(onLastDisconnect).toHaveBeenCalled()
    expect(primitive.widgets?.length).toBeFalsy()
    primitive.connect(0, target, 0)
    expect(primitive.widgets?.[0].value).toBe(111)
  })

  it('drops an unconsumed serialized value after graph configuration', () => {
    const { primitive, target } = intFixture()
    primitive.configure(
      fromPartial({ widgets_values: [222], outputs: [{ type: 'INT' }] }),
    )

    primitive.onAfterGraphConfigured()
    primitive.connect(0, target, 0)

    expect(primitive.widgets?.[0].value).toBe(111)
  })

  it('clears its serialized value when its output is disconnected', () => {
    const { primitive, target } = intFixture()
    primitive.configure(
      fromPartial({ widgets_values: [222], outputs: [{ type: 'INT' }] }),
    )

    primitive.onLastDisconnect()
    primitive.connect(0, target, 0)

    expect(primitive.widgets?.[0].value).toBe(111)
  })

  it('does not retain restoration configured before graph insertion', () => {
    const { graph, target } = intFixture()
    const primitive = new PrimitiveNode('Primitive')
    primitive.configure(
      fromPartial({ widgets_values: [222], outputs: [{ type: 'INT' }] }),
    )
    graph.add(primitive)

    primitive.connect(0, target, 0)

    expect(primitive.widgets?.[0].value).toBe(111)
  })

  function stringTargetFixture() {
    const graph = new LGraph()
    const source = new LGraphNode('Source')
    graph.add(source)
    source.addWidget('text', 'subject', 'cat', () => {})
    const target = new LGraphNode('Target')
    target.comfyClass = 'Target'
    graph.add(target)
    target.addInput('text', 'STRING')
    const primitive = new PrimitiveNode('Primitive')
    graph.add(primitive)
    return { graph, primitive, target }
  }

  it.for([
    {
      label: 'sends its value',
      mode: LGraphEventMode.ALWAYS,
      replace: false,
      value: 'a photo of %Source.subject%',
      expected: 'a photo of %Source.subject%',
    },
    {
      label: 'applies text replacements to its value',
      mode: LGraphEventMode.ALWAYS,
      replace: true,
      value: 'a photo of %Source.subject%',
      expected: 'a photo of cat',
    },
    {
      label: 'sends nothing while muted',
      mode: LGraphEventMode.NEVER,
      replace: false,
      value: 'a photo of cat',
      expected: undefined,
    },
    {
      label: 'sends nothing while bypassed',
      mode: LGraphEventMode.BYPASS,
      replace: false,
      value: 'a photo of cat',
      expected: undefined,
    },
  ])(
    '$label to a forceInput without a widget',
    async ({ mode, replace, value, expected }) => {
      const { graph, primitive, target } = stringTargetFixture()
      primitive.connect(0, target, 0)
      primitive.mode = mode
      primitive.properties['Run widget replace on values'] = replace
      primitive.widgets![0].value = value

      const { output } = await graphToPrompt(graph)

      expect(output[String(target.id)].inputs.text).toBe(expected)
    },
  )

  it("keeps the target widget's serialized value on a widget input", async () => {
    const { graph, primitive, target } = stringTargetFixture()
    target.inputs[0].widget = {
      name: 'text',
      [GET_CONFIG]: () => ['STRING', {}],
    }
    const widget = target.addWidget('text', 'text', '', () => {})
    widget.serializeValue = () => String(widget.value).toUpperCase()
    primitive.connect(0, target, 0)
    primitive.widgets![0].value = 'a photo of cat'

    const { output } = await graphToPrompt(graph)

    expect(output[String(target.id)].inputs.text).toBe('A PHOTO OF CAT')
  })

  it('sends its value through a bypassed node only to inputs without a widget', async () => {
    const { graph, primitive, target } = stringTargetFixture()
    target.inputs[0].widget = {
      name: 'text',
      [GET_CONFIG]: () => ['STRING', {}],
    }
    const widget = target.addWidget('text', 'text', 'own', () => {})
    widget.serializeValue = () => String(widget.value).toUpperCase()
    const forceInputTarget = new LGraphNode('ForceInputTarget')
    forceInputTarget.comfyClass = 'ForceInputTarget'
    graph.add(forceInputTarget)
    forceInputTarget.addInput('text', 'STRING')
    const bypassed = new LGraphNode('Bypassed')
    graph.add(bypassed)
    bypassed.addInput('text', 'STRING')
    bypassed.addOutput('text', 'STRING')
    bypassed.mode = LGraphEventMode.BYPASS
    primitive.connect(0, bypassed, 0)
    bypassed.connect(0, target, 0)
    bypassed.connect(0, forceInputTarget, 0)
    primitive.widgets![0].value = 'a photo of cat'

    const { output } = await graphToPrompt(graph)

    expect([
      output[String(target.id)].inputs.text,
      output[String(forceInputTarget.id)].inputs.text,
    ]).toEqual(['OWN', 'a photo of cat'])
  })
})

describe('getWidgetConfig', () => {
  it('prefers the merged CONFIG over the slot definition', () => {
    const merged: InputSpec = ['INT', { min: 10, max: 20 }]
    const slot = widgetSlot(['INT', { min: 0, max: 100 }])
    slot.widget![CONFIG] = merged

    expect(getWidgetConfig(slot)).toEqual(merged)
  })

  it('falls back to the slot definition, then to a wildcard', () => {
    const declared: InputSpec = ['FLOAT', { step: 0.1 }]

    expect(getWidgetConfig(widgetSlot(declared))).toEqual(declared)
    expect(
      getWidgetConfig(fromPartial<INodeInputSlot>({ name: 'image' })),
    ).toEqual(['*', {}])
  })
})

describe('mergeIfValid', () => {
  it('narrows a numeric range to the intersection and records it on the slot', () => {
    const spec: InputSpec = ['INT', { min: 0, max: 100 }]
    const output = widgetSlot(spec)

    const { customConfig } = mergeIfValid(
      output,
      ['INT', { min: 50, max: 200 }],
      false,
      undefined,
      spec,
    )

    expect(customConfig).toEqual({ min: 50, max: 100, step: 1 })
    expect(output.widget![CONFIG]).toEqual(['INT', customConfig])
  })

  it('reads config1 from the slot when the caller omits it', () => {
    const output = widgetSlot(['INT', { min: 0, max: 10 }])

    const { customConfig } = mergeIfValid(output, ['INT', { min: 4, max: 10 }])

    expect(customConfig).toEqual({ min: 4, max: 10, step: 1 })
  })

  it('rejects disjoint ranges without touching the slot or recreating', () => {
    const output = widgetSlot(['INT', { min: 0, max: 10 }])
    const recreateWidget = vi.fn()

    const { customConfig } = mergeIfValid(
      output,
      ['INT', { min: 50, max: 60 }],
      false,
      recreateWidget,
    )

    expect(customConfig).toEqual({})
    expect(output.widget![CONFIG]).toBeUndefined()
    expect(recreateWidget).not.toHaveBeenCalled()
  })

  it('recreates the widget on forceUpdate even when the merge fails', () => {
    const output = widgetSlot(['INT', { min: 0, max: 10 }])
    const recreateWidget = vi.fn()

    mergeIfValid(output, ['INT', { min: 50, max: 60 }], true, recreateWidget)

    expect(recreateWidget).toHaveBeenCalled()
    expect(output.widget![CONFIG]).toBeUndefined()
  })

  it('clamps the recreated widget into the merged range and notifies it', () => {
    const widget = fromPartial<IBaseWidget>({
      value: 5,
      options: { min: 10, max: 50 },
      callback: vi.fn(),
    })
    const output = widgetSlot(['INT', { min: 0, max: 50 }])

    mergeIfValid(output, ['INT', { min: 10, max: 50 }], false, () => widget)

    expect(widget.value).toBe(10)
    expect(widget.callback).toHaveBeenCalledWith(10)
  })
})

describe('convertToInput', () => {
  it('warns and resolves the input slot hosting the widget', () => {
    const node = new LGraphNode('Target')
    node.addInput('seed', 'INT')
    node.addInput('steps', 'INT')
    node.inputs[1].widget = { name: 'steps' }

    expect(convertToInput(node, fromPartial({ name: 'steps' }))?.name).toBe(
      'steps',
    )
    expect(convertToInput(node, fromPartial({ name: 'seed' }))).toBeUndefined()
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining('remove call to convertToInput'),
    )
  })
})

describe('setWidgetConfig', () => {
  beforeEach(async () => {
    await widgetInputsExtension.registerCustomNodes?.(app)
  })

  /** A primitive feeding a widget-backed input, as reroute/paste leave it. */
  function connectedPrimitive() {
    const graph = new LGraph()
    const target = new LGraphNode('Target')
    graph.add(target)
    target.addInput('value', 'INT')
    target.inputs[0].widget = { name: 'value' }

    const primitive = LiteGraph.createNode('PrimitiveNode')
    if (!(primitive instanceof PrimitiveNode)) throw new Error('not registered')
    graph.add(primitive)
    primitive.connect(0, target, 0)

    return { graph, primitive, slot: target.inputs[0] }
  }

  it('ignores slots that have no widget', () => {
    const slot = fromPartial<INodeInputSlot>({ name: 'image', type: 'IMAGE' })

    setWidgetConfig(slot, ['INT', {}])

    expect(slot.widget).toBeUndefined()
  })

  it('publishes the config through GET_CONFIG, and drops the widget without one', () => {
    const config: InputSpec = ['INT', { min: 0 }]
    const slot = fromPartial<INodeInputSlot>({ widget: { name: 'value' } })

    setWidgetConfig(slot, config)
    expect(slot.widget![GET_CONFIG]!()).toEqual(config)

    setWidgetConfig(slot)
    expect(slot.widget).toBeUndefined()
  })

  it('rebuilds the upstream primitive when a config arrives', () => {
    const { primitive, slot } = connectedPrimitive()
    const recreateWidget = vi.spyOn(primitive, 'recreateWidget')

    setWidgetConfig(slot, ['INT', { min: 0, max: 10 }])

    expect(recreateWidget).toHaveBeenCalled()
  })

  it('disconnects and resets the upstream primitive when the config is dropped', () => {
    const { graph, primitive, slot } = connectedPrimitive()
    primitive.outputs[0].type = 'INT'

    setWidgetConfig(slot, undefined)

    expect(primitive.isOutputConnected(0)).toBe(false)
    expect(primitive.outputs[0].type).toBe('*')
    expect(graph.getNodeById(primitive.id)).toBe(primitive)
  })

  it('leaves the upstream primitive connected while the graph is configuring', () => {
    const { primitive, slot } = connectedPrimitive()
    vi.mocked(app).configuringGraph = true

    setWidgetConfig(slot, undefined)

    expect(primitive.isOutputConnected(0)).toBe(true)
  })

  it('does not duplicate widgets when pruning a forbidden link re-enters widget creation', () => {
    const graph = new LGraph()
    const compatibleTarget = new LGraphNode('TargetA')
    graph.add(compatibleTarget)
    compatibleTarget.addInput('value', 'INT')
    compatibleTarget.inputs[0].widget = {
      name: 'value',
      [GET_CONFIG]: () => ['INT', { min: 0, max: 10 }],
    }

    const toBeHostBoundTarget = new LGraphNode('TargetB')
    graph.add(toBeHostBoundTarget)
    toBeHostBoundTarget.addInput('value', 'INT')
    toBeHostBoundTarget.inputs[0].widget = {
      name: 'value',
      [GET_CONFIG]: () => ['INT', { min: 0, max: 20 }],
    }

    const primitive = LiteGraph.createNode('PrimitiveNode')
    assert.instanceOf(primitive, PrimitiveNode, 'not registered')
    graph.add(primitive)
    primitive.connect(0, compatibleTarget, 0)
    primitive.connect(0, toBeHostBoundTarget, 0)

    setWidgetConfig(toBeHostBoundTarget.inputs[0], ['AUDIOUPLOAD', {}])

    expect(toBeHostBoundTarget.isInputConnected(0)).toBe(false)
    expect(compatibleTarget.isInputConnected(0)).toBe(true)
    expect(primitive.widgets).toHaveLength(2)
  })
})

describe('Comfy.WidgetInputs node-def hooks', () => {
  describe('onGraphConfigured', () => {
    it('resolves GET_CONFIG from the node definition, chaining the original hook', async () => {
      const original = vi.fn()
      const TestNodeType = await applyNodeDefHooks((nodeType) => {
        nodeType.prototype.onGraphConfigured = original
      })
      TestNodeType.nodeData = fromPartial({
        input: { optional: { seed: ['INT', { min: 0, max: 8 }] } },
      })

      const node = new TestNodeType('Test')
      node.addInput('seed', 'INT')
      node.inputs[0].widget = { name: 'seed' }
      node.addWidget('number', 'seed', 0, () => {})

      node.onGraphConfigured?.()

      expect(original).toHaveBeenCalled()
      expect(node.inputs[0].widget[GET_CONFIG]!()).toEqual([
        'INT',
        { min: 0, max: 8 },
      ])
    })

    it('keeps a connected blank socket when its empty widget marker has no widget', async () => {
      const TestNodeType = await applyNodeDefHooks()
      const node = new TestNodeType('Test')
      node.addInput('', '*', { widget: { name: '' } })
      const graph = new LGraph()
      const source = new LGraphNode('Source')
      source.addOutput('value', 'INT')
      graph.add(source)
      graph.add(node)
      const link = source.connect(0, node, 0)
      assert.exists(link)

      node.onGraphConfigured?.()

      expect(node.inputs).toHaveLength(1)
      expect(node.getInputLink(0)?.id).toBe(link.id)
      expect(node.inputs[0].widget).toBeUndefined()
    })

    it('removes widget inputs that no longer have a backing widget', async () => {
      const TestNodeType = await applyNodeDefHooks()
      const node = new TestNodeType('Test')
      node.addInput('orphan', 'INT')
      node.inputs[0].widget = { name: 'orphan' }

      node.onGraphConfigured?.()

      expect(node.inputs).toHaveLength(0)
    })
  })

  describe('onConfigure', () => {
    it('restores GET_CONFIG on pasted nodes', async () => {
      const TestNodeType = await applyNodeDefHooks()
      TestNodeType.nodeData = fromPartial({
        input: { required: { steps: ['INT', { max: 50 }] } },
      })
      const node = new TestNodeType('Test')
      node.addInput('steps', 'INT')
      node.inputs[0].widget = { name: 'steps' }

      node.onConfigure?.(fromPartial({}))

      expect(node.inputs[0].widget[GET_CONFIG]!()).toEqual(['INT', { max: 50 }])
    })

    it('defers to onGraphConfigured while a whole graph is loading', async () => {
      const TestNodeType = await applyNodeDefHooks()
      vi.mocked(app).configuringGraph = true
      const node = new TestNodeType('Test')
      node.addInput('steps', 'INT')
      node.inputs[0].widget = { name: 'steps' }

      node.onConfigure?.(fromPartial({}))

      expect(node.inputs[0].widget[GET_CONFIG]).toBeUndefined()
    })
  })

  describe('onInputDblClick', () => {
    beforeEach(async () => {
      await widgetInputsExtension.registerCustomNodes?.(app)
    })

    async function targetIn(graph: LGraph) {
      const TestNodeType = await applyNodeDefHooks()
      const node = new TestNodeType('Test')
      graph.add(node)
      node.pos = [400, 400]
      app.canvas.graph = graph
      return node
    }

    it('ignores inputs that are neither widget-backed nor widget-typed', async () => {
      const graph = new LGraph()
      const node = await targetIn(graph)
      node.addInput('image', 'IMAGE')

      node.onInputDblClick?.(0, fromPartial({}))

      expect(graph.nodes).toHaveLength(1)
    })

    it.for(['AUDIOUPLOAD', 'IMAGEUPLOAD', 'WEBCAM'])(
      'does not attach a primitive to a host-bound %s input',
      async (hostBoundType) => {
        const graph = new LGraph()
        const node = await targetIn(graph)
        node.addInput('host_bound', hostBoundType)
        node.inputs[0].widget = {
          name: 'host_bound',
          [GET_CONFIG]: () => [hostBoundType, {}],
        }

        expect(() => node.onInputDblClick?.(0, fromPartial({}))).not.toThrow()
        expect(graph.nodes).toHaveLength(1)
      },
    )

    it('attaches a titled primitive to a widget input', async () => {
      const graph = new LGraph()
      const node = await targetIn(graph)
      node.addInput('seed', 'INT')
      node.inputs[0].widget = { name: 'seed', [GET_CONFIG]: () => ['INT', {}] }

      node.onInputDblClick?.(0, fromPartial({}))

      const primitive = graph.nodes.find((n) => n instanceof PrimitiveNode)
      expect(primitive).toBeDefined()
      expect(primitive!.title).toBe('seed')
      expect(primitive!.isOutputConnected(0)).toBe(true)
      expect(primitive!.pos[0]).toBeLessThan(node.pos[0])
    })

    it('steps the primitive down past a node already occupying the slot', async () => {
      const graph = new LGraph()
      const node = await targetIn(graph)
      node.addInput('seed', 'INT')
      node.inputs[0].widget = { name: 'seed', [GET_CONFIG]: () => ['INT', {}] }

      const blocker = new LGraphNode('Blocker')
      graph.add(blocker)
      blocker.pos = [0, 400]
      blocker.size = [400, 20]
      blocker.updateArea()

      node.onInputDblClick?.(0, fromPartial({}))

      const primitive = graph.nodes.find((n) => n instanceof PrimitiveNode)
      expect(primitive!.pos[1]).toBeGreaterThan(node.pos[1])
    })
  })
})
