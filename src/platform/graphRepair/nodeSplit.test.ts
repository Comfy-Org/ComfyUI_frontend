import type { NodeProperty } from '@comfyorg/graph-model/nodeProperty'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { ref } from 'vue'

import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { inputLink, outputLinks } from '@/lib/litegraph/src/node/slotLinks'

import { applyGraphRewrite } from './graphRewrite'
import type { NodeSplitRule } from './nodeSplit'
import { planNodeSplit } from './nodeSplit'

vi.mock(import('@comfyorg/telemetry/reportError'))

function defineType(
  type: string,
  spec: {
    widgets?: string[]
    inputs?: [string, string][]
    outputs: [string, string][]
    properties?: Record<string, NodeProperty>
  },
) {
  LiteGraph.registerNodeType(
    type,
    class extends LGraphNode {
      constructor() {
        super(type)
        Object.assign(this.properties, structuredClone(spec.properties ?? {}))
        for (const name of spec.widgets ?? [])
          this.addWidget('text', name, '', () => {})
        for (const [name, slotType] of spec.inputs ?? [])
          this.addInput(name, slotType)
        for (const [name, slotType] of spec.outputs)
          this.addOutput(name, slotType)
      }
    },
  )
}

beforeEach(() => {
  defineType('OldLoader', {
    widgets: ['model_file', 'image', 'width'],
    outputs: [
      ['image', 'IMAGE'],
      ['mask', 'MASK'],
      ['mesh_path', 'STRING'],
      ['camera_info', 'CAMERA'],
      ['model_3d', 'FILE_3D'],
    ],
  })
  defineType('NewLoader', {
    widgets: ['model_file', 'viewport_state', 'width', 'target_default'],
    properties: { targetDefault: 'kept' },
    outputs: [
      ['model_3d', 'FILE_3D'],
      ['camera_info', 'CAMERA'],
      ['width', 'INT'],
    ],
  })
  defineType('Renderer', {
    inputs: [
      ['model', 'FILE_3D'],
      ['camera', 'CAMERA'],
      ['width', 'INT'],
    ],
    outputs: [
      ['picture', 'IMAGE'],
      ['matte', 'MASK'],
    ],
  })
})

const rule: NodeSplitRule = {
  type: 'OldLoader',
  nodes: {
    loader: {
      type: 'NewLoader',
      copyWidgets: {
        model_file: 'model_file',
        viewport_state: 'image',
        width: 'width',
      },
      copyProperties: ['Camera Config'],
    },
    render: { type: 'Renderer' },
  },
  connect: [
    [
      ['loader', 'model_3d'],
      ['render', 'model'],
    ],
    [
      ['loader', 'camera_info'],
      ['render', 'camera'],
    ],
    [
      ['loader', 'width'],
      ['render', 'width'],
    ],
  ],
  outputs: {
    image: ['render', 'picture'],
    mask: ['render', 'matte'],
    camera_info: ['loader', 'camera_info'],
    model_3d: ['loader', 'model_3d'],
  },
}

function oldLoader(graph: LGraph) {
  const node = LiteGraph.createNode('OldLoader')
  assert.exists(node)
  node.pos = [100, 200]
  node.size = [300, 400]
  graph.add(node)
  node.widgets![0].value = 'chair.glb'
  node.widgets![1].value = 'viewport.png'
  node.widgets![2].value = '512'
  node.properties['Camera Config'] = { fov: 35 }
  node.properties['Scene Config'] = { grid: true }
  return node
}

function sink(graph: LGraph, type: string) {
  const node = new LGraphNode(`${type} sink`)
  node.addInput('in', type)
  graph.add(node)
  return node
}

function origin(graph: LGraph, node: LGraphNode, slot = 0) {
  const link = inputLink(graph, node.id, slot)
  assert.exists(link)
  const source = graph.getNodeById(link.origin_id)
  return { type: source?.type, output: source?.outputs[link.origin_slot].name }
}

function nodeOfType(graph: LGraph, type: string) {
  const node = graph.nodes.find((node) => node.type === type)
  assert.exists(node)
  return node
}

const copiedValueLocations = [
  {
    name: 'property',
    set(node: LGraphNode, value: object) {
      node.properties['Camera Config'] = value
    },
    read(node: LGraphNode) {
      return node.properties['Camera Config']
    },
  },
  {
    name: 'widget',
    set(node: LGraphNode, value: object) {
      node.widgets![1].value = value
    },
    read(node: LGraphNode) {
      return node.widgets?.find((w) => w.name === 'viewport_state')?.value
    },
  },
]

describe('splitting one node into several linked nodes', () => {
  it('moves each consumer to the named output of the node that replaces it', () => {
    const graph = new LGraph()
    const old = oldLoader(graph)
    const imageSink = sink(graph, 'IMAGE')
    const maskSink = sink(graph, 'MASK')
    const cameraSink = sink(graph, 'CAMERA')
    old.connect(0, imageSink, 0)
    old.connect(1, maskSink, 0)
    old.connect(3, cameraSink, 0)

    const [rewrite] = planNodeSplit(graph, [old], rule).rewrites
    assert.exists(rewrite)
    expect(applyGraphRewrite(graph, rewrite)).toBe(true)

    expect(graph.nodes.map((node) => node.type)).not.toContain('OldLoader')
    expect(
      [imageSink, maskSink, cameraSink].map((n) => origin(graph, n)),
    ).toEqual([
      { type: 'Renderer', output: 'picture' },
      { type: 'Renderer', output: 'matte' },
      { type: 'NewLoader', output: 'camera_info' },
    ])
  })

  it('links the new nodes to each other', () => {
    const graph = new LGraph()
    const old = oldLoader(graph)

    const [rewrite] = planNodeSplit(graph, [old], rule).rewrites
    assert.exists(rewrite)
    applyGraphRewrite(graph, rewrite)

    const render = nodeOfType(graph, 'Renderer')
    expect(render.inputs.map((_, slot) => origin(graph, render, slot))).toEqual(
      [
        { type: 'NewLoader', output: 'model_3d' },
        { type: 'NewLoader', output: 'camera_info' },
        { type: 'NewLoader', output: 'width' },
      ],
    )
  })

  it('carries widget values under their new names, the chosen properties, and the position', () => {
    const graph = new LGraph()
    const old = oldLoader(graph)

    const [rewrite] = planNodeSplit(graph, [old], rule).rewrites
    assert.exists(rewrite)
    applyGraphRewrite(graph, rewrite)

    const loader = nodeOfType(graph, 'NewLoader')
    expect(
      Object.fromEntries(loader.widgets!.map((w) => [w.name, w.value])),
    ).toEqual({
      model_file: 'chair.glb',
      viewport_state: 'viewport.png',
      width: '512',
      target_default: '',
    })
    expect(loader.properties['Camera Config']).toEqual({ fov: 35 })
    expect(loader.properties.targetDefault).toBe('kept')
    expect(loader.properties).not.toHaveProperty('Scene Config')
    expect([...loader.pos]).toEqual([100, 200])
    const render = nodeOfType(graph, 'Renderer')
    expect(render.pos[0]).toBeGreaterThan(loader.pos[0] + loader.size[0])
    expect(render.pos[1]).toBe(200)
  })

  it('places replacement nodes clear of an existing consumer without moving it', () => {
    const graph = new LGraph()
    const old = oldLoader(graph)
    const consumer = sink(graph, 'IMAGE')
    consumer.pos = [410, 200]
    old.connect(0, consumer, 0)

    const [rewrite] = planNodeSplit(graph, [old], rule).rewrites
    assert.exists(rewrite)
    expect(applyGraphRewrite(graph, rewrite)).toBe(true)

    const render = nodeOfType(graph, 'Renderer')
    expect(render.pos[0]).toBeGreaterThan(consumer.pos[0] + consumer.size[0])
    expect([...consumer.pos]).toEqual([410, 200])
    expect(origin(graph, consumer)).toEqual({
      type: 'Renderer',
      output: 'picture',
    })
  })

  it.for(copiedValueLocations)(
    'snapshots a nested reactive $name without retaining source objects',
    ({ set, read }) => {
      const graph = new LGraph()
      const old = oldLoader(graph)
      const state = ref({ position: { x: 1, y: 2, z: 3 } })
      set(old, { state: state.value })

      const [rewrite] = planNodeSplit(graph, [old], rule).rewrites
      assert.exists(rewrite)
      state.value.position.x = 99
      expect(applyGraphRewrite(graph, rewrite)).toBe(true)

      const loader = nodeOfType(graph, 'NewLoader')
      expect(read(loader)).toEqual({
        state: { position: { x: 1, y: 2, z: 3 } },
      })
    },
  )

  it.for(copiedValueLocations)(
    'skips an uncloneable $name and continues planning other nodes',
    ({ set }) => {
      const graph = new LGraph()
      const old = oldLoader(graph)
      const next = oldLoader(graph)
      set(old, { callback: () => {} })

      const plan = planNodeSplit(graph, [old, next], rule)

      expect(plan.skipped).toEqual([{ node: old, reason: 'failed' }])
      expect(plan.rewrites.map((rewrite) => rewrite.remove)).toEqual([[next]])
      expect(graph.nodes).toEqual([old, next])
    },
  )

  it('copies selected mutable values without retaining the source objects', () => {
    const graph = new LGraph()
    const old = oldLoader(graph)
    const camera = { fov: 35 }
    const viewport = { path: 'viewport.png' }
    old.properties['Camera Config'] = camera
    old.widgets![1].value = viewport

    const [rewrite] = planNodeSplit(graph, [old], rule).rewrites
    assert.exists(rewrite)
    camera.fov = 90
    viewport.path = 'changed.png'
    expect(applyGraphRewrite(graph, rewrite)).toBe(true)

    const loader = nodeOfType(graph, 'NewLoader')
    expect(loader.properties['Camera Config']).toEqual({ fov: 35 })
    expect(
      loader.widgets?.find((w) => w.name === 'viewport_state')?.value,
    ).toEqual({ path: 'viewport.png' })
  })

  it.for([
    { name: 'identity list', copyWidgets: ['missing'] },
    { name: 'renamed widget', copyWidgets: { model_file: 'missing' } },
  ])(
    'refuses a missing requested source widget in a $name',
    ({ copyWidgets }) => {
      const graph = new LGraph()
      const old = oldLoader(graph)
      const missingWidget: NodeSplitRule = {
        ...rule,
        nodes: { ...rule.nodes, loader: { type: 'NewLoader', copyWidgets } },
      }

      expect(planNodeSplit(graph, [old], missingWidget)).toEqual({
        rewrites: [],
        skipped: [{ node: old, reason: 'missingWidget' }],
      })
      expect(graph.nodes).toEqual([old])
    },
  )

  it.for<{ name: string; template: Partial<NodeSplitRule> }>([
    { name: 'input', template: { inputs: { unused: ['missing', 'width'] } } },
    {
      name: 'output',
      template: { outputs: { image: ['missing', 'picture'] } },
    },
    {
      name: 'connection source',
      template: {
        connect: [
          [
            ['missing', 'width'],
            ['render', 'width'],
          ],
        ],
      },
    },
    {
      name: 'connection target',
      template: {
        connect: [
          [
            ['loader', 'width'],
            ['missing', 'width'],
          ],
        ],
      },
    },
  ])(
    'refuses an unresolved $name node key without changing the graph',
    ({ template }) => {
      const graph = new LGraph()
      const old = oldLoader(graph)

      expect(planNodeSplit(graph, [old], { ...rule, ...template })).toEqual({
        rewrites: [],
        skipped: [{ node: old, reason: 'invalidTemplate' }],
      })
      expect(graph.nodes).toEqual([old])
    },
  )

  it('moves a renamed input and explicitly consumes another input', () => {
    const graph = new LGraph()
    const old = oldLoader(graph)
    old.addInput('old_width', 'INT')
    old.addInput('discarded', 'INT')
    const source = new LGraphNode('width source')
    source.addOutput('width', 'INT')
    graph.add(source)
    source.connect(0, old, 0)
    source.connect(0, old, 1)
    const withInputs: NodeSplitRule = {
      ...rule,
      connect: [
        [
          ['loader', 'model_3d'],
          ['render', 'model'],
        ],
      ],
      inputs: { old_width: ['render', 'width'], discarded: null },
    }

    const [rewrite] = planNodeSplit(graph, [old], withInputs).rewrites
    assert.exists(rewrite)
    expect(applyGraphRewrite(graph, rewrite)).toBe(true)

    const render = nodeOfType(graph, 'Renderer')
    expect(inputLink(graph, render.id, 2)?.origin_id).toBe(source.id)
    expect(outputLinks(graph, source.id, 0)).toHaveLength(1)
  })

  it('refuses an incoming link without an input mapping', () => {
    const graph = new LGraph()
    const old = oldLoader(graph)
    old.addInput('old_width', 'INT')
    const source = new LGraphNode('width source')
    source.addOutput('width', 'INT')
    graph.add(source)
    source.connect(0, old, 0)

    expect(planNodeSplit(graph, [old], rule)).toEqual({
      rewrites: [],
      skipped: [{ node: old, reason: 'unmappedLink' }],
    })
    expect(inputLink(graph, old.id, 0)?.origin_id).toBe(source.id)
  })

  it('leaves a node whose used output has no replacement unchanged, and reports it', () => {
    const graph = new LGraph()
    const old = oldLoader(graph)
    const pathSink = sink(graph, 'STRING')
    old.connect(2, pathSink, 0)

    const plan = planNodeSplit(graph, [old], rule)

    expect(plan.rewrites).toEqual([])
    expect(plan.skipped).toEqual([{ node: old, reason: 'unmappedLink' }])
    expect(outputLinks(graph, old.id, 2)).toHaveLength(1)
  })

  it('plans nothing while a replacement node type is not registered', () => {
    const graph = new LGraph()
    const old = oldLoader(graph)
    LiteGraph.unregisterNodeType('Renderer')

    expect(planNodeSplit(graph, [old], rule)).toEqual({
      rewrites: [],
      skipped: [],
    })
  })

  it('leaves the graph unchanged when a later link between the new nodes is refused', () => {
    const graph = new LGraph()
    const old = oldLoader(graph)
    const imageSink = sink(graph, 'IMAGE')
    old.connect(0, imageSink, 0)
    const originalLink = inputLink(graph, imageSink.id, 0)
    assert.exists(originalLink)
    const mistyped: NodeSplitRule = {
      ...rule,
      connect: [
        [
          ['loader', 'model_3d'],
          ['render', 'model'],
        ],
        [
          ['loader', 'width'],
          ['render', 'model'],
        ],
      ],
    }

    const [rewrite] = planNodeSplit(graph, [old], mistyped).rewrites
    assert.exists(rewrite)
    const applied = applyGraphRewrite(graph, rewrite)

    expect(applied).toBe(false)
    expect(graph.nodes).toEqual([old, imageSink])
    expect([...graph.links.values()]).toEqual([originalLink])
    expect(inputLink(graph, imageSink.id, 0)).toBe(originalLink)
    expect(origin(graph, imageSink)).toEqual({
      type: 'OldLoader',
      output: 'image',
    })
  })
})
