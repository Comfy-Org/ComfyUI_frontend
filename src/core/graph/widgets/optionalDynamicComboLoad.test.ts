import { toLinkId } from '@comfyorg/graph-model/linkId'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { SerialisableGraph } from '@comfyorg/graph-model/serialisation'
import type { ComfyNodeDef as ComfyNodeDefV1 } from '@comfyorg/object-info-parser'
import { assert, beforeEach, describe, expect, test } from 'vitest'

import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import { useLitegraphService } from '@/services/litegraphService'

const ALPHA_GEN_TYPE = 'test/OptionalMaskCombo'
const SOURCE_TYPE = 'test/MaskSource'

function maskInputs(count: number) {
  return Object.fromEntries(
    Array.from({ length: count }, (_, i) => [
      [`mask_${i + 1}`, ['MASK', {}]],
      [`frame_${i + 1}`, ['INT', { default: 0, min: 0, max: 3071 }]],
    ]).flat(),
  )
}

/**
 * Shaped after `LtxApiVideoAlphaGen`: an optional dynamic combo whose string
 * choices lay out mask and frame children, after a seed with a control widget.
 */
const alphaGenDef: ComfyNodeDefV1 = {
  name: ALPHA_GEN_TYPE,
  display_name: 'Optional Mask Combo',
  category: 'testing',
  python_module: 'nodes',
  description: '',
  input: {
    required: {
      video: ['VIDEO', {}],
      seed: ['INT', { default: 42, min: 0, control_after_generate: true }],
    },
    optional: {
      mask_count: [
        'COMFY_DYNAMICCOMBO_V3',
        {
          options: [0, 1, 2].map((n) => ({
            key: String(n),
            inputs: { required: maskInputs(n) },
          })),
        },
      ],
    },
  },
  output: ['VIDEO'],
  output_name: ['matte'],
  output_node: false,
}

class MaskSource extends LGraphNode {
  constructor(title?: string) {
    super(title ?? 'Source')
    this.addOutput('VIDEO', 'VIDEO')
    this.addOutput('MASK', 'MASK')
  }
}

/**
 * A node saved on mask_count "1" by a frontend that does not write the
 * unlinked selector socket, so `inputs` lists only the children.
 */
function savedOnOneMask(): SerialisableGraph {
  return {
    id: 'ab000000-0000-4000-8000-0000000a1fa0',
    version: 1,
    revision: 0,
    state: { lastNodeId: 2, lastLinkId: 2, lastGroupId: 0, lastRerouteId: 0 },
    nodes: [
      {
        id: 1,
        type: SOURCE_TYPE,
        pos: [0, 0],
        size: [140, 60],
        flags: {},
        order: 0,
        mode: 0,
        inputs: [],
        outputs: [
          { name: 'VIDEO', type: 'VIDEO', links: [1] },
          { name: 'MASK', type: 'MASK', links: [2] },
        ],
        properties: {},
      },
      {
        id: 2,
        type: ALPHA_GEN_TYPE,
        pos: [300, 0],
        size: [270, 150],
        flags: {},
        order: 1,
        mode: 0,
        inputs: [
          { name: 'video', type: 'VIDEO', link: 1 },
          { name: 'mask_count.mask_1', type: 'MASK', link: 2 },
        ],
        outputs: [{ name: 'matte', type: 'VIDEO', links: [] }],
        properties: {},
        widgets_values: [9876, 'fixed', '1', 7],
      },
    ],
    links: [
      {
        id: toLinkId(1),
        origin_id: 1,
        origin_slot: 0,
        target_id: 2,
        target_slot: 0,
        type: 'VIDEO',
      },
      {
        id: toLinkId(2),
        origin_id: 1,
        origin_slot: 1,
        target_id: 2,
        target_slot: 1,
        type: 'MASK',
      },
    ],
  }
}

function alphaGen(graph: LGraph): LGraphNode {
  const node = graph.getNodeById(toNodeId(2))
  assert.ok(node, 'alpha gen node')
  return node
}

function widgetValues(node: LGraphNode): Record<string, unknown> {
  return Object.fromEntries(
    (node.widgets ?? []).map((widget) => [widget.name, widget.value]),
  )
}

function reopen(graph: LGraph): LGraph {
  const reopened = new LGraph()
  reopened.configure(structuredClone(graph.serialize()))
  return reopened
}

describe('Optional dynamic combo on workflow load', () => {
  beforeEach(async () => {
    LiteGraph.registerNodeType(SOURCE_TYPE, MaskSource)
    await useLitegraphService().registerNodeDef(ALPHA_GEN_TYPE, alphaGenDef)
  })

  test('lays out the selector a saved workflow omits from its inputs', () => {
    const graph = new LGraph()
    graph.configure(savedOnOneMask())
    const node = alphaGen(graph)

    const maskSlot = node.inputs.findIndex(
      (input) => input.name === 'mask_count.mask_1',
    )
    expect({
      widgets: widgetValues(node),
      maskLinkId: node.getInputLink(maskSlot)?.id,
    }).toEqual({
      widgets: {
        seed: 9876,
        control_after_generate: 'fixed',
        mask_count: '1',
        'mask_count.frame_1': 7,
      },
      maskLinkId: toLinkId(2),
    })
  })

  test('keeps 0 -> 1 -> 0 through save and reopen without touching the seed', () => {
    const graph = new LGraph()
    const created = LiteGraph.createNode(ALPHA_GEN_TYPE)
    assert.ok(created, 'created node')
    graph.add(created)
    const selector = created.widgets?.find((w) => w.name === 'mask_count')
    assert.ok(selector, 'mask_count selector widget')
    expect(selector.value).toBe('0')
    const seed = created.widgets?.find((w) => w.name === 'seed')
    assert.ok(seed, 'seed widget')
    seed.value = 1234

    selector.value = '1'
    const afterOne = reopen(graph)
    const one = afterOne.nodes[0]
    expect(widgetValues(one)).toEqual({
      seed: 1234,
      control_after_generate: 'randomize',
      mask_count: '1',
      'mask_count.frame_1': 0,
    })
    expect(one.inputs.map((input) => input.name)).toEqual([
      'video',
      'seed',
      'mask_count',
      'mask_count.mask_1',
      'mask_count.frame_1',
    ])

    const oneSelector = one.widgets?.find((w) => w.name === 'mask_count')
    assert.ok(oneSelector, 'reopened selector')
    oneSelector.value = '0'
    const afterZero = reopen(afterOne).nodes[0]
    expect(widgetValues(afterZero)).toEqual({
      seed: 1234,
      control_after_generate: 'randomize',
      mask_count: '0',
    })
    expect(
      afterZero.inputs.some((input) => input.name.startsWith('mask_count.')),
    ).toBe(false)
  })
})
