import type { SerialisableGraph } from '@comfyorg/graph-model/serialisation'

import {
  SUBGRAPH_INPUT_ID,
  SUBGRAPH_OUTPUT_ID,
} from '@/lib/litegraph/src/constants'

/**
 * Workflow where SubgraphA contains a nested SubgraphNode referencing
 * SubgraphB. Both subgraph definitions share internal node IDs [3, 8, 37].
 *
 * The nested SubgraphNode (id 50, inside SubgraphA) has proxyWidgets
 * pointing at SubgraphB's node 8. After deduplication remaps SubgraphB's
 * nodes, the nested proxyWidgets must also be patched.
 *
 * SubgraphA (node 102): widgets reference node 3, link 3→8,
 *   contains nested SubgraphNode(50) → SubgraphB with proxyWidget ['8']
 * SubgraphB (node 103): widgets reference node 8, link 3→37
 */
export const nestedSubgraphProxyWidgets = {
  id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  version: 1,
  revision: 0,
  state: {
    lastNodeId: 100,
    lastLinkId: 10,
    lastGroupId: 0,
    lastRerouteId: 0,
  },
  nodes: [
    {
      id: 102,
      type: '11111111-1111-4111-8111-111111111111',
      pos: [0, 0],
      size: [200, 100],
      flags: {},
      order: 0,
      mode: 0,
      properties: { proxyWidgets: [['3', 'seed']] },
    },
    {
      id: 103,
      type: '22222222-2222-4222-8222-222222222222',
      pos: [300, 0],
      size: [200, 100],
      flags: {},
      order: 1,
      mode: 0,
      properties: { proxyWidgets: [['8', 'prompt']] },
    },
  ],
  definitions: {
    subgraphs: [
      {
        id: '11111111-1111-4111-8111-111111111111',
        version: 1,
        revision: 0,
        state: {
          lastNodeId: 0,
          lastLinkId: 0,
          lastGroupId: 0,
          lastRerouteId: 0,
        },
        name: 'SubgraphA',
        config: {},
        inputNode: { id: SUBGRAPH_INPUT_ID, bounding: [10, 100, 150, 126] },
        outputNode: { id: SUBGRAPH_OUTPUT_ID, bounding: [400, 100, 140, 126] },
        inputs: [],
        outputs: [],
        widgets: [{ id: 3, name: 'seed' }],
        nodes: [
          {
            id: 3,
            type: 'dummy',
            pos: [0, 0],
            size: [100, 50],
            flags: {},
            order: 0,
            mode: 0,
          },
          {
            id: 8,
            type: 'dummy',
            pos: [0, 0],
            size: [100, 50],
            flags: {},
            order: 1,
            mode: 0,
          },
          {
            id: 37,
            type: 'dummy',
            pos: [0, 0],
            size: [100, 50],
            flags: {},
            order: 2,
            mode: 0,
          },
          {
            id: 50,
            type: '22222222-2222-4222-8222-222222222222',
            pos: [200, 0],
            size: [100, 50],
            flags: {},
            order: 3,
            mode: 0,
            properties: { proxyWidgets: [['8', 'prompt']] },
          },
        ],
        links: [
          {
            id: 1,
            origin_id: 3,
            origin_slot: 0,
            target_id: 8,
            target_slot: 0,
            type: 'number',
          },
        ],
        groups: [],
      },
      {
        id: '22222222-2222-4222-8222-222222222222',
        version: 1,
        revision: 0,
        state: {
          lastNodeId: 0,
          lastLinkId: 0,
          lastGroupId: 0,
          lastRerouteId: 0,
        },
        name: 'SubgraphB',
        config: {},
        inputNode: { id: SUBGRAPH_INPUT_ID, bounding: [10, 100, 150, 126] },
        outputNode: { id: SUBGRAPH_OUTPUT_ID, bounding: [400, 100, 140, 126] },
        inputs: [],
        outputs: [],
        widgets: [{ id: 8, name: 'prompt' }],
        nodes: [
          {
            id: 3,
            type: 'dummy',
            pos: [0, 0],
            size: [100, 50],
            flags: {},
            order: 0,
            mode: 0,
          },
          {
            id: 8,
            type: 'dummy',
            pos: [0, 0],
            size: [100, 50],
            flags: {},
            order: 1,
            mode: 0,
          },
          {
            id: 37,
            type: 'dummy',
            pos: [0, 0],
            size: [100, 50],
            flags: {},
            order: 2,
            mode: 0,
          },
        ],
        links: [
          {
            id: 2,
            origin_id: 3,
            origin_slot: 0,
            target_id: 37,
            target_slot: 0,
            type: 'string',
          },
        ],
        groups: [],
      },
    ],
  },
} as const satisfies SerialisableGraph
