import type { InputSpec } from '@comfyorg/object-info-parser'
import type Load3d from '@comfyorg/viewport3d/load3d/Load3d'
import type { RecordingManager } from '@comfyorg/viewport3d/load3d/RecordingManager'
import { fromPartial } from '@total-typescript/shoehorn'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'

import { ComfyNodeDefImpl } from '@/core/graph/nodeDef/ComfyNodeDefImpl'
import { useLoad3dService } from '@/extensions/core/load3d/services/load3dService'
import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { inputLink } from '@/lib/litegraph/src/node/slotLinks'

import { applyGraphRewrite } from './graphRewrite'
import { load3dMeshSplit, load3dSplit } from './load3dSplit'
import { planNodeSplit } from './nodeSplit'

vi.mock(import('@comfyorg/telemetry/reportError'))

function defineType(
  type: string,
  widgets: string[],
  inputs: string[],
  outputs: string[],
  sizeRange?: { min: number; max: number },
) {
  const size: InputSpec = ['INT', { default: 1024, step: 8, ...sizeRange }]
  LiteGraph.registerNodeType(
    type,
    class extends LGraphNode {
      static override nodeData = sizeRange
        ? new ComfyNodeDefImpl({
            name: type,
            display_name: type,
            description: '',
            category: '3d',
            python_module: 'comfy_extras.nodes_3d',
            input: { required: { width: size, height: size } },
            output: outputs.map((name) => name.toUpperCase()),
            output_is_list: outputs.map(() => false),
            output_name: outputs,
            output_node: false,
          })
        : undefined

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
  defineType('Get3DComponents', [], ['model_3d'], ['mesh'])
  defineType(
    'RenderMesh',
    ['mode', 'width', 'height'],
    ['mesh', 'model_3d_info', 'camera_info'],
    ['image', 'mask'],
    { min: 64, max: 4096 },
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
  it.for([
    { name: 'active recording', active: true, retained: false },
    { name: 'completed recording', active: false, retained: true },
  ])(
    'keeps the viewer with a $name until its recording is cleared',
    ({ active, retained }) => {
      const graph = new LGraph()
      const old = LiteGraph.createNode('Load3D')
      assert.exists(old)
      graph.add(old)
      old.widgets![2].value = 512
      old.widgets![3].value = 768
      const target = sink(graph, 'IMAGE')
      old.connect('image', target, 0)
      const hasRecording = vi.fn(() => retained)
      const recording = fromPartial<RecordingManager>({ hasRecording })
      const isRecording = vi.fn(() => active)
      vi.spyOn(useLoad3dService(), 'getLoad3d').mockReturnValue(
        fromPartial<Load3d>({
          isRecording,
          getRecordingManager: () => recording,
        }),
      )

      expect(planNodeSplit(graph, [old], load3dSplit)).toEqual({
        rewrites: [],
        skipped: [{ node: old, reason: 'retainedData' }],
      })
      expect(planNodeSplit(graph, [old], load3dMeshSplit)).toEqual({
        rewrites: [],
        skipped: [{ node: old, reason: 'retainedData' }],
      })
      expect(graph.nodes).toEqual([old, target])
      expect(origin(graph, target)).toBe('Load3D.image')

      isRecording.mockReturnValue(false)
      hasRecording.mockReturnValue(false)
      expect(planNodeSplit(graph, [old], load3dSplit).rewrites).toHaveLength(1)
      expect(
        planNodeSplit(graph, [old], load3dMeshSplit).rewrites,
      ).toHaveLength(1)
    },
  )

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

  it.for(['chair.fbx', 'scene.usdz', 'folder/CHAIR.FBX [input]'])(
    'keeps %s when Get 3D Components cannot read it',
    (filename) => {
      const graph = new LGraph()
      const old = LiteGraph.createNode('Load3D')
      assert.exists(old)
      graph.add(old)
      old.widgets![0].value = filename
      old.widgets![2].value = 512
      old.widgets![3].value = 768

      expect(planNodeSplit(graph, [old], load3dMeshSplit)).toEqual({
        rewrites: [],
        skipped: [{ node: old, reason: 'unsupportedFormat' }],
      })
      expect(graph.nodes).toEqual([old])
      expect(planNodeSplit(graph, [old], load3dSplit).rewrites).toHaveLength(1)
    },
  )

  it.for([
    '',
    'none',
    'chair.glb',
    'chair.gltf',
    'chair.obj',
    'chair.stl',
    'folder/CHAIR.GLB [output]',
  ])(
    'can feed %s through Get 3D Components into Render Mesh at the same size',
    (filename) => {
      const graph = new LGraph()
      const old = LiteGraph.createNode('Load3D')
      assert.exists(old)
      graph.add(old)
      old.widgets![0].value = filename
      old.widgets![2].value = 512
      old.widgets![3].value = 768
      const imageSink = sink(graph, 'IMAGE')
      old.connect('image', imageSink, 0)

      const [rewrite] = planNodeSplit(graph, [old], load3dMeshSplit).rewrites
      assert.exists(rewrite)
      expect(applyGraphRewrite(graph, rewrite)).toBe(true)

      const render = graph.nodes.find((node) => node.type === 'RenderMesh')
      assert.exists(render)
      expect(origin(graph, imageSink)).toBe('RenderMesh.image')
      expect(
        render.inputs.map((_, slot) => {
          const link = inputLink(graph, render.id, slot)
          const source = link && graph.getNodeById(link.origin_id)
          return (
            link && `${source?.type}.${source?.outputs[link.origin_slot].name}`
          )
        }),
      ).toEqual([
        'Get3DComponents.mesh',
        'Load3DAdvanced.model_3d_info',
        'Load3DAdvanced.camera_info',
      ])
      expect(
        Object.fromEntries(render.widgets!.map((w) => [w.name, w.value])),
      ).toMatchObject({ width: 512, height: 768 })
    },
  )

  it('leaves a Load 3D whose normal is used unchanged when converting to Render Mesh', () => {
    const graph = new LGraph()
    const old = LiteGraph.createNode('Load3D')
    assert.exists(old)
    graph.add(old)
    old.connect('normal', sink(graph, 'NORMAL'), 0)

    expect(planNodeSplit(graph, [old], load3dMeshSplit).skipped).toEqual([
      { node: old, reason: 'unmappedLink' },
    ])
    expect(planNodeSplit(graph, [old], load3dSplit).rewrites).toHaveLength(1)
  })

  it.for([32, 4104])(
    'leaves a Load 3D with width %i outside Render Mesh limits unchanged',
    (width) => {
      const graph = new LGraph()
      const old = LiteGraph.createNode('Load3D')
      assert.exists(old)
      graph.add(old)
      old.widgets![2].value = width
      old.widgets![3].value = 768

      expect(planNodeSplit(graph, [old], load3dMeshSplit).skipped).toEqual([
        { node: old, reason: 'outOfRange' },
      ])
      expect(planNodeSplit(graph, [old], load3dSplit).rewrites).toHaveLength(1)
    },
  )
})
