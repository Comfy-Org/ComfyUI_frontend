import { assert, beforeEach, describe, expect, it, vi } from 'vitest'

import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { inputLink } from '@/lib/litegraph/src/node/slotLinks'

import { applyGraphRewrite } from './graphRewrite'
import { load3dSplit } from './load3dSplit'
import { planNodeSplit } from './nodeSplit'

vi.mock(import('@comfyorg/telemetry/reportError'))

function defineType(
  type: string,
  widgets: string[],
  inputs: string[],
  outputs: string[],
) {
  LiteGraph.registerNodeType(
    type,
    class extends LGraphNode {
      constructor() {
        super(type)
        for (const name of widgets) this.addWidget('text', name, '', () => {})
        for (const name of inputs) this.addInput(name, name.toUpperCase())
        for (const name of outputs) this.addOutput(name, name.toUpperCase())
      }
    },
  )
}

beforeEach(() => {
  defineType(
    'Load3D',
    ['model_file', 'image', 'width', 'height'],
    [],
    [
      'image',
      'mask',
      'mesh_path',
      'normal',
      'camera_info',
      'recording_video',
      'model_3d',
      'model_3d_info',
    ],
  )
  defineType(
    'Load3DAdvanced',
    ['model_file', 'viewport_state', 'width', 'height'],
    [],
    ['model_3d', 'model_3d_info', 'camera_info', 'width', 'height'],
  )
  defineType(
    'Render3D',
    [],
    ['model_3d', 'model_3d_info', 'camera_info', 'light_info', 'bg_image'],
    ['image', 'mask', 'normal', 'depth'],
  )
})

function sink(graph: LGraph, type: string) {
  const node = new LGraphNode(`${type} sink`)
  node.addInput('in', type)
  graph.add(node)
  return node
}

function origin(graph: LGraph, node: LGraphNode) {
  const link = inputLink(graph, node.id, 0)
  assert.exists(link)
  const source = graph.getNodeById(link.origin_id)
  return `${source?.type}.${source?.outputs[link.origin_slot].name}`
}

describe('retiring Load 3D', () => {
  it('moves its pictures to Render 3D and its scene data to Load 3D (Advanced)', () => {
    const graph = new LGraph()
    const old = LiteGraph.createNode('Load3D')
    assert.exists(old)
    graph.add(old)
    old.widgets![0].value = 'chair.glb'
    old.properties['Camera Config'] = { fov: 35 }
    const sinks = ['image', 'normal', 'camera_info'].map((output) => {
      const target = sink(graph, output.toUpperCase())
      old.connect(output, target, 0)
      return target
    })

    const [rewrite] = planNodeSplit(graph, [old], load3dSplit).rewrites
    assert.exists(rewrite)
    expect(applyGraphRewrite(graph, rewrite)).toBe(true)

    expect(sinks.map((target) => origin(graph, target))).toEqual([
      'Render3D.image',
      'Render3D.normal',
      'Load3DAdvanced.camera_info',
    ])
    const loader = graph.nodes.find((node) => node.type === 'Load3DAdvanced')
    assert.exists(loader)
    expect(loader.widgets![0].value).toBe('chair.glb')
    expect(loader.properties['Camera Config']).toEqual({ fov: 35 })
  })

  it('leaves a Load 3D whose mesh path is used unchanged', () => {
    const graph = new LGraph()
    const old = LiteGraph.createNode('Load3D')
    assert.exists(old)
    graph.add(old)
    old.connect('mesh_path', sink(graph, 'MESH_PATH'), 0)

    expect(planNodeSplit(graph, [old], load3dSplit).skipped).toEqual([
      { node: old, reason: 'unmappedLink' },
    ])
  })
})
