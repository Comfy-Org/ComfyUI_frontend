import { reportError } from '@comfyorg/telemetry/reportError'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'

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
  },
) {
  LiteGraph.registerNodeType(
    type,
    class extends LGraphNode {
      constructor() {
        super(type)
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
    widgets: ['model_file', 'viewport_state', 'width'],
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
      offset: () => [0, 0],
      widgets: {
        model_file: 'model_file',
        viewport_state: 'image',
        width: 'width',
      },
      properties: ['Camera Config'],
    },
    render: {
      type: 'Renderer',
      offset: (replaced) => [replaced.size[0] + 50, 0],
      widgets: {},
      properties: [],
    },
  },
  connect: [
    {
      origin: { key: 'loader', output: 'model_3d' },
      target: { key: 'render', input: 'model' },
    },
    {
      origin: { key: 'loader', output: 'camera_info' },
      target: { key: 'render', input: 'camera' },
    },
    {
      origin: { key: 'loader', output: 'width' },
      target: { key: 'render', input: 'width' },
    },
  ],
  inputs: {},
  outputs: {
    image: { key: 'render', output: 'picture' },
    mask: { key: 'render', output: 'matte' },
    camera_info: { key: 'loader', output: 'camera_info' },
    model_3d: { key: 'loader', output: 'model_3d' },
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
    })
    expect(loader.properties['Camera Config']).toEqual({ fov: 35 })
    expect(loader.properties).not.toHaveProperty('Scene Config')
    expect([...loader.pos]).toEqual([100, 200])
    expect([...nodeOfType(graph, 'Renderer').pos]).toEqual([450, 200])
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

  it('removes partially connected replacements when a later link is refused', () => {
    const graph = new LGraph()
    const old = oldLoader(graph)
    const imageSink = sink(graph, 'IMAGE')
    old.connect(0, imageSink, 0)
    const originalLink = inputLink(graph, imageSink.id, 0)
    assert.exists(originalLink)
    const mistyped: NodeSplitRule = {
      ...rule,
      connect: [
        {
          origin: { key: 'loader', output: 'model_3d' },
          target: { key: 'render', input: 'model' },
        },
        {
          origin: { key: 'loader', output: 'width' },
          target: { key: 'render', input: 'model' },
        },
      ],
    }

    const [rewrite] = planNodeSplit(graph, [old], mistyped).rewrites
    assert.exists(rewrite)
    const applied = applyGraphRewrite(graph, rewrite)

    expect(applied).toBe(false)
    expect(graph.nodes).toEqual([old, imageSink])
    expect([...graph.links.values()]).toEqual([originalLink])
    expect(inputLink(graph, imageSink.id, 0)).toBe(originalLink)
    expect(reportError).toHaveBeenCalledWith('link refused', {
      surface: 'graph',
      errorType: 'failure_connecting_graph_rewrite_nodes',
    })
    expect(origin(graph, imageSink)).toEqual({
      type: 'OldLoader',
      output: 'image',
    })
  })
})
