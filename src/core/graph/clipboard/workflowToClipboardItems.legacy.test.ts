import { fromAny } from '@total-typescript/shoehorn'
import { assert, describe, expect, it } from 'vitest'

import {
  SUBGRAPH_INPUT_ID,
  SUBGRAPH_OUTPUT_ID
} from '@/lib/litegraph/src/constants'
import type {
  ExportedSubgraph,
  ISerialisedGraph
} from '@comfyorg/graph-model/serialisation'
import { createUuidv4 } from '@/utils/uuid'

import { workflowToClipboardItems } from './workflowToClipboardItems'

describe('workflowToClipboardItems with legacy saved workflows', () => {
  it('accepts legacy null slot_index and null optional node fields', () => {
    const legacyNode = (id: number) => ({
      id,
      type: 'Test',
      pos: [0, 0],
      size: [140, 80],
      flags: {},
      order: 0,
      mode: 0,
      properties: {},
      widgets_values: null,
      color: null,
      inputs: [{ name: 'model', type: 'MODEL', link: null, slot_index: null }],
      outputs: [
        { name: 'MODEL', type: 'MODEL', links: null, slot_index: null },
        { name: 'CLIP', type: 'CLIP', links: [], slot_index: 1 }
      ]
    })
    const child = fromAny<ExportedSubgraph, unknown>({
      id: createUuidv4(),
      revision: 0,
      version: 1,
      state: {
        lastGroupId: 0,
        lastNodeId: 0,
        lastLinkId: 0,
        lastRerouteId: 0
      },
      name: 'Legacy subgraph',
      inputNode: { id: SUBGRAPH_INPUT_ID, bounding: [0, 0, 75, 100] },
      outputNode: { id: SUBGRAPH_OUTPUT_ID, bounding: [0, 0, 75, 100] },
      groups: [],
      nodes: [legacyNode(3)],
      inputs: [
        {
          id: createUuidv4(),
          name: 'model',
          type: 'MODEL',
          slot_index: null
        }
      ]
    })
    const workflow = fromAny<ISerialisedGraph, unknown>({
      id: createUuidv4(),
      version: 0.4,
      nodes: [legacyNode(1), legacyNode(2)],
      groups: [],
      links: [],
      definitions: { subgraphs: [child] }
    })
    const before = structuredClone(workflow)

    const items = workflowToClipboardItems(workflow)
    assert(items)

    const node = items.nodes?.[0]
    expect(node?.outputs?.map((output) => output.slot_index)).toEqual([
      undefined,
      1
    ])
    expect(node?.inputs?.[0]).not.toHaveProperty('slot_index')
    expect(node).not.toHaveProperty('color')
    expect(items.subgraphs?.[0]?.nodes?.[0]?.outputs?.[0]).not.toHaveProperty(
      'slot_index'
    )
    expect(items.subgraphs?.[0]?.inputs?.[0]).not.toHaveProperty('slot_index')
    expect(workflow).toEqual(before)
  })
})
