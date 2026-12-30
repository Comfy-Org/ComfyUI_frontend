import type {
  ExportedSubgraph,
  ISerialisedGraph,
} from '@comfyorg/graph-model/serialisation'
import { fromAny } from '@total-typescript/shoehorn'
import { assert, describe, expect, it } from 'vitest'

import {
  SUBGRAPH_INPUT_ID,
  SUBGRAPH_OUTPUT_ID,
} from '@/lib/litegraph/src/constants'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import { createUuidv4 } from '@/utils/uuid'

import { workflowToClipboardItems } from './workflowToClipboardItems'

describe('workflowToClipboardItems with legacy saved workflows', () => {
  it('cleans legacy nulls before converting groups without mutating nested source data', () => {
    useNodeDefStore().addNodeDef({
      name: 'Empty',
      display_name: 'Empty',
      category: 'test',
      python_module: 'test',
      description: '',
      input: { required: {} },
      output: [],
      output_name: [],
      output_is_list: [],
      output_node: false,
    })
    const member = {
      id: 1,
      type: 'Empty',
      pos: [0, 0],
      size: [140, 80],
      flags: {},
      order: 0,
      mode: 0,
      properties: {},
      widgets_values: [],
    }
    const ordinary = {
      ...member,
      id: 2,
      color: null,
      inputs: [{ name: 'model', type: 'MODEL', link: null, slot_index: null }],
    }
    const childId = createUuidv4()
    const workflow = fromAny<ISerialisedGraph, unknown>({
      version: 0.4,
      last_node_id: 2,
      last_link_id: 0,
      nodes: [{ ...member, type: 'workflow>Empty' }, ordinary],
      links: [],
      extra: { groupNodes: { Empty: { nodes: [member], links: [] } } },
      definitions: {
        subgraphs: [
          {
            id: childId,
            revision: 0,
            name: 'Existing',
            version: 1,
            state: {
              lastNodeId: 2,
              lastLinkId: 0,
              lastGroupId: 0,
              lastRerouteId: 0,
            },
            nodes: [structuredClone(ordinary)],
            links: [],
            inputNode: { id: SUBGRAPH_INPUT_ID, bounding: [0, 0, 75, 100] },
            outputNode: { id: SUBGRAPH_OUTPUT_ID, bounding: [0, 0, 75, 100] },
          },
        ],
      },
    })
    const before = structuredClone(workflow)

    const items = workflowToClipboardItems(workflow)

    assert.isDefined(items)
    expect(items.nodes?.[0].type).not.toBe('workflow>Empty')
    expect(items.nodes?.[1]).not.toHaveProperty('color')
    expect(items.nodes?.[1].inputs?.[0]).not.toHaveProperty('slot_index')
    const child = items.subgraphs?.find(({ id }) => id === childId)
    assert.isDefined(child)
    expect(child.nodes?.[0]).not.toHaveProperty('color')
    expect(child.nodes?.[0].inputs?.[0]).not.toHaveProperty('slot_index')
    expect(workflow).toEqual(before)
  })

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
        { name: 'CLIP', type: 'CLIP', links: [], slot_index: 1 },
      ],
    })
    const child = fromAny<ExportedSubgraph, unknown>({
      id: createUuidv4(),
      revision: 0,
      version: 1,
      state: {
        lastGroupId: 0,
        lastNodeId: 0,
        lastLinkId: 0,
        lastRerouteId: 0,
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
          slot_index: null,
        },
      ],
    })
    const workflow = fromAny<ISerialisedGraph, unknown>({
      id: createUuidv4(),
      version: 0.4,
      nodes: [legacyNode(1), legacyNode(2)],
      groups: [],
      links: [],
      definitions: { subgraphs: [child] },
    })
    const before = structuredClone(workflow)

    const items = workflowToClipboardItems(workflow)
    assert(items)

    const node = items.nodes?.[0]
    expect(node?.outputs?.map((output) => output.slot_index)).toEqual([
      undefined,
      1,
    ])
    expect(node?.inputs?.[0]).not.toHaveProperty('slot_index')
    expect(node).not.toHaveProperty('color')
    expect(items.subgraphs?.[0]?.nodes?.[0]?.outputs?.[0]).not.toHaveProperty(
      'slot_index',
    )
    expect(items.subgraphs?.[0]?.inputs?.[0]).not.toHaveProperty('slot_index')
    expect(workflow).toEqual(before)
  })

  it('drops legacy links with null id or slots and defaults a null type', () => {
    const node = (id: number) => ({
      id,
      type: 'Test',
      pos: [0, 0],
      size: [140, 80],
      flags: {},
      order: 0,
      mode: 0,
      properties: {},
    })
    const workflow = fromAny<ISerialisedGraph, unknown>({
      id: createUuidv4(),
      version: 0.4,
      nodes: [node(1), node(2)],
      groups: [],
      links: [
        [null, 1, null, 2, null, null],
        [3, null, 0, 2, 0, 'MODEL'],
        [4, 1, null, 2, 0, 'MODEL'],
        [5, 1, 0, null, 0, 'MODEL'],
        [6, 1, 0, 2, null, 'MODEL'],
        [7, 1, 0, 2, 0, null],
        [8, 1, 0, 2, 1, 'MODEL'],
      ],
    })

    const items = workflowToClipboardItems(workflow)

    expect(items.links?.map(({ id, type }) => [id, type])).toEqual([
      [7, '*'],
      [8, 'MODEL'],
    ])
  })
})
