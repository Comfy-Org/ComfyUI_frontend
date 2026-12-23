import type {
  Op,
  WidgetCatalog,
  WorkflowJSON,
} from '@comfyorg/comfy-multi-player'

export const WORKFLOW_ID = 'c4f8e0d2-0000-4000-8000-000000000040'
export const TURN_IDS = {
  message_id: 'c4f8e0d2-0000-4000-8000-000000000041',
  thread_id: 'c4f8e0d2-0000-4000-8000-000000000042',
  workflow_id: WORKFLOW_ID,
}
export const SOURCE = 1
export const CONTROL = 4
export const COLLIDING = 5

export const catalog: WidgetCatalog = {
  types: {
    EmptyImage: { widget_order: ['width', 'height', 'batch_size', 'color'] },
    SaveImage: { widget_order: ['filename_prefix'] },
    MarkdownNote: { widget_order: ['text'] },
  },
}

export const seed: WorkflowJSON = {
  nodes: [
    {
      id: SOURCE,
      type: 'EmptyImage',
      pos: [0, 200],
      size: [280, 160],
      outputs: [{ name: 'IMAGE', type: 'IMAGE', links: [] }],
      widgets_values: [512, 512, 1, 0],
    },
    {
      id: 2,
      type: 'MarkdownNote',
      pos: [400, 200],
      size: [300, 180],
      widgets_values: ['User note'],
    },
    {
      id: 3,
      type: 'MarkdownNote',
      pos: [8000, 200],
      size: [300, 180],
      widgets_values: ['Unrelated user note'],
    },
  ],
  links: [],
}

export function addConnectedOutput(id: number, pos: [number, number]) {
  const actor = 'agent:e2e:placement'
  return [
    {
      op_id: String(id).padStart(32, '0'),
      actor,
      base_version: id * 2,
      stamp: [id * 2, actor],
      op: 'add_node',
      node_id: id,
      class_type: 'SaveImage',
      pos,
      node: {
        id,
        type: 'SaveImage',
        pos,
        size: [260, 100],
        inputs: [{ name: 'images', type: 'IMAGE', link: null }],
        widgets_values: ['ComfyUI'],
      },
    },
    {
      op_id: String(id + 10).padStart(32, '0'),
      actor,
      base_version: id * 2 + 1,
      stamp: [id * 2 + 1, actor],
      op: 'connect',
      link_id: id,
      from_node: SOURCE,
      from_slot: 0,
      to_node: id,
      to_slot: 0,
      link_type: 'IMAGE',
    },
  ] satisfies Op[]
}
