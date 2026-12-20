import type { WidgetCatalog, WorkflowJSON } from '@comfyorg/comfy-multi-player'

import type { RenderShape } from '@comfyorg/graph-model/globalEnums'

import type { RecordedGraphOperation } from '@e2e/fixtures/data/agent/recordedGraphOperation'

const LOAD_IMAGE_TYPE = 'LoadImage'

export const catalog: WidgetCatalog = {
  types: { [LOAD_IMAGE_TYPE]: { widget_order: ['image', 'upload'] } },
}

export const emptySeed: WorkflowJSON = { nodes: [], links: [] }

export const AGENT_NODE_IDS = [
  7_010_001, 7_010_002, 7_010_003, 7_010_004, 7_010_005,
] as const

export interface AgentNodeAppearance {
  color?: string
  bgcolor?: string
  shape?: RenderShape
}

export function addLoadImageNode(
  nodeId: number,
  index: number,
  appearance: AgentNodeAppearance = {},
): RecordedGraphOperation {
  const pos = [120 + index * 260, 140]
  return {
    op: 'add_node',
    pos,
    node: {
      id: nodeId,
      pos,
      mode: 0,
      size: [220, 300],
      type: LOAD_IMAGE_TYPE,
      flags: {},
      order: index,
      inputs: [],
      outputs: [],
      properties: {},
      widgets_values: [`agent-${index + 1}.png`, 'image'],
      ...appearance,
    },
    node_id: nodeId,
    class_type: LOAD_IMAGE_TYPE,
  }
}

export function addFiveLoadImageNodes(): RecordedGraphOperation[] {
  return AGENT_NODE_IDS.map((id, index) => addLoadImageNode(id, index))
}

export function deleteNode(nodeId: number): RecordedGraphOperation {
  return { op: 'delete_node', node_id: nodeId, removed_links: [] }
}

export function setNodeTitle(
  nodeId: number,
  title: string,
): RecordedGraphOperation {
  return { op: 'set_node_field', node_id: nodeId, field: 'title', value: title }
}

export const APPEARANCE_PIN = {
  nodeId: AGENT_NODE_IDS[0],
  renamedTitle: 'Reference Image',
  issue: {
    type: 'issue',
    description:
      'https://linear.app/comfyorg/issue/FE-3494/crdt-sync-local-node-colourshapeproperties-edits-are-not-written-back',
  },
} as const
