import type { WidgetCatalog, WorkflowJSON } from '@comfyorg/comfy-multi-player'
import type { ComfyNodeDef } from '@comfyorg/object-info-parser'

import type { RecordedGraphOperation } from '@e2e/fixtures/data/agent/recordedGraphOperation'

const SOURCE_TYPE = 'AgentLinkIdSource'
const SINK_TYPE = 'AgentLinkIdSink'
const SUBGRAPH_ID = '6b0f7c52-3f0e-4d4e-9a51-1d2c3b4a5e01'
export const WORKFLOW_ID = '6b0f7c52-3f0e-4d4e-9a51-1d2c3b4a5e10'
export const THREAD_ID = '6b0f7c52-3f0e-4d4e-9a51-1d2c3b4a5e11'
export const MESSAGE_ID = '6b0f7c52-3f0e-4d4e-9a51-1d2c3b4a5e12'

export const REFUSED_SOURCE = 1
export const REFUSED_SINK = 2
export const FREE_SOURCE = 3
export const FREE_SINK = 4
export const SUBGRAPH_HOST = 5
const INTERIOR_SOURCE = 101
export const INTERIOR_SINK = 102
export const MARKER_NODE = 6
export const CATCH_UP_MARKER_NODE = 7
export const OCCUPIED_LINK_ID = 1
export const FREE_LINK_ID = 2

export const SEED_NODES = [
  REFUSED_SOURCE,
  REFUSED_SINK,
  FREE_SOURCE,
  FREE_SINK,
  SUBGRAPH_HOST,
]

export const nodeDefs: Record<string, ComfyNodeDef> = {
  [SOURCE_TYPE]: {
    name: SOURCE_TYPE,
    display_name: 'Agent Link Id Source',
    description: '',
    category: 'testing',
    python_module: 'testing',
    output_node: false,
    output: ['IMAGE'],
    output_is_list: [false],
    output_name: ['IMAGE'],
    input: {},
    input_order: {},
  },
  [SINK_TYPE]: {
    name: SINK_TYPE,
    display_name: 'Agent Link Id Sink',
    description: '',
    category: 'testing',
    python_module: 'testing',
    output_node: true,
    output: [],
    output_is_list: [],
    output_name: [],
    input: { required: { image: ['IMAGE', {}] } },
    input_order: { required: ['image'] },
  },
}

export const catalog: WidgetCatalog = {
  types: {
    [SOURCE_TYPE]: { widget_order: [] },
    [SINK_TYPE]: { widget_order: [] },
  },
}

function sourceNode(id: number, pos: [number, number], links: number[] = []) {
  return {
    id,
    type: SOURCE_TYPE,
    pos,
    size: [240, 60] satisfies [number, number],
    flags: {},
    order: 0,
    mode: 0,
    inputs: [],
    outputs: [{ name: 'IMAGE', type: 'IMAGE', links }],
    properties: {},
    widgets_values: [],
  }
}

function sinkNode(
  id: number,
  pos: [number, number],
  link: number | null = null,
) {
  return {
    id,
    type: SINK_TYPE,
    pos,
    size: [240, 60] satisfies [number, number],
    flags: {},
    order: 1,
    mode: 0,
    inputs: [{ name: 'image', type: 'IMAGE', link }],
    outputs: [],
    properties: {},
    widgets_values: [],
  }
}

export const seed: WorkflowJSON = {
  nodes: [
    sourceNode(REFUSED_SOURCE, [80, 80]),
    sinkNode(REFUSED_SINK, [480, 80]),
    sourceNode(FREE_SOURCE, [80, 280]),
    sinkNode(FREE_SINK, [480, 280]),
    {
      id: SUBGRAPH_HOST,
      type: SUBGRAPH_ID,
      pos: [880, 180],
      size: [240, 80],
      flags: {},
      order: 2,
      mode: 0,
      inputs: [],
      outputs: [],
      properties: {},
      widgets_values: [],
    },
  ],
  links: [],
  groups: [],
  definitions: {
    subgraphs: [
      {
        id: SUBGRAPH_ID,
        version: 1,
        state: {
          lastGroupId: 0,
          lastNodeId: INTERIOR_SINK,
          lastLinkId: OCCUPIED_LINK_ID,
          lastRerouteId: 0,
        },
        revision: 0,
        config: {},
        name: 'Link Id Holder',
        inputNode: { id: -10, bounding: [0, 200, 120, 60] },
        outputNode: { id: -20, bounding: [900, 200, 120, 60] },
        inputs: [],
        outputs: [],
        widgets: [],
        nodes: [
          sourceNode(INTERIOR_SOURCE, [200, 200], [OCCUPIED_LINK_ID]),
          sinkNode(INTERIOR_SINK, [560, 200], OCCUPIED_LINK_ID),
        ],
        groups: [],
        links: [
          {
            id: OCCUPIED_LINK_ID,
            origin_id: INTERIOR_SOURCE,
            origin_slot: 0,
            target_id: INTERIOR_SINK,
            target_slot: 0,
            type: 'IMAGE',
          },
        ],
        extra: {},
      },
    ],
  },
  config: {},
  extra: {},
  version: 0.4,
}

export const connect = (
  linkId: number,
  from: number,
  to: number,
): RecordedGraphOperation => ({
  op: 'connect',
  link_id: linkId,
  from_node: from,
  from_slot: 0,
  to_node: to,
  to_slot: 0,
  link_type: 'IMAGE',
})

export function addDeliveryMarker(
  nodeId = MARKER_NODE,
): RecordedGraphOperation {
  const pos: [number, number] =
    nodeId === CATCH_UP_MARKER_NODE ? [480, 480] : [80, 480]
  return {
    op: 'add_node',
    node_id: nodeId,
    class_type: SOURCE_TYPE,
    pos,
    node: sourceNode(nodeId, pos),
  }
}
