import type {
  Op,
  WidgetCatalog,
  WorkflowJSON,
} from '@comfyorg/comfy-multi-player'
import type { PointTuple } from '@comfyorg/shared-frontend-utils/geometry'

export const WORKFLOW_ID = 'c4f8e0d2-0000-4000-8000-000000000050'
export const TURN_IDS = {
  message_id: 'c4f8e0d2-0000-4000-8000-000000000051',
  thread_id: 'c4f8e0d2-0000-4000-8000-000000000052',
  workflow_id: WORKFLOW_ID,
}

export const SOURCE = 1
export const USER_NOTE = 2
export const FAR_USER_NOTE = 3
export const MAX_DRIFT = 400
export const MAX_NEIGHBOR_GAP = 1000

export const catalog: WidgetCatalog = {
  types: {
    EmptyImage: { widget_order: ['width', 'height', 'batch_size', 'color'] },
    MarkdownNote: { widget_order: ['text'] },
    ImageScale: {
      widget_order: ['upscale_method', 'width', 'height', 'crop'],
    },
    SaveImage: { widget_order: ['filename_prefix'] },
    PreviewImage: { widget_order: [] },
    FluxKontextProImageNode: {
      widget_order: [
        'prompt',
        'aspect_ratio',
        'guidance',
        'steps',
        'seed',
        'control_after_generate',
        'prompt_upsampling',
      ],
    },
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
      id: USER_NOTE,
      type: 'MarkdownNote',
      pos: [0, -200],
      size: [300, 180],
      widgets_values: ['User note'],
    },
    {
      id: FAR_USER_NOTE,
      type: 'MarkdownNote',
      pos: [8000, 200],
      size: [300, 180],
      widgets_values: ['Unrelated user note'],
    },
  ],
  links: [],
}

interface PlannedNode {
  id: number
  type: keyof typeof catalog.types
  pos: PointTuple
  size: PointTuple
  input: string
  from: number
  widgets: unknown[]
}

export interface Turn {
  label: string
  nodes: PlannedNode[]
}

type PlannedNodeInput = Pick<PlannedNode, 'id' | 'pos' | 'from'>

function flux({ id, pos, from }: PlannedNodeInput): PlannedNode {
  return {
    id,
    type: 'FluxKontextProImageNode',
    pos,
    size: [400, 200],
    input: 'input_image',
    from,
    widgets: ['restyle as a watercolour', '16:9', 3, 50, 1234, 'fixed', false],
  }
}

function preview({ id, pos, from }: PlannedNodeInput): PlannedNode {
  return {
    id,
    type: 'PreviewImage',
    pos,
    size: [260, 100],
    input: 'images',
    from,
    widgets: [],
  }
}

export const TURNS: Turn[] = [
  {
    label: 'turn 1: resize and save',
    nodes: [
      {
        id: 10,
        type: 'ImageScale',
        pos: [400, 200],
        size: [315, 130],
        input: 'image',
        from: SOURCE,
        widgets: ['nearest-exact', 512, 512, 'disabled'],
      },
      {
        id: 11,
        type: 'SaveImage',
        pos: [800, 200],
        size: [260, 100],
        input: 'images',
        from: 10,
        widgets: ['ComfyUI'],
      },
    ],
  },
  {
    label: 'turn 2: Partner restyle',
    nodes: [
      flux({ id: 20, pos: [400, 420], from: SOURCE }),
      preview({ id: 21, pos: [900, 420], from: 20 }),
    ],
  },
  {
    label: 'turn 3: second Partner restyle',
    nodes: [
      flux({ id: 30, pos: [400, 660], from: SOURCE }),
      preview({ id: 31, pos: [900, 660], from: 30 }),
    ],
  },
  {
    label: 'turn 4: Partner restyle of the resized image',
    nodes: [
      flux({ id: 40, pos: [1200, 200], from: 10 }),
      preview({ id: 41, pos: [1700, 200], from: 40 }),
    ],
  },
  {
    label: 'turn 5: two Partner variants stacked in one batch',
    nodes: [
      flux({ id: 50, pos: [1200, 500], from: 10 }),
      flux({ id: 51, pos: [1200, 740], from: 10 }),
      preview({ id: 52, pos: [1700, 500], from: 50 }),
      preview({ id: 53, pos: [1700, 740], from: 51 }),
    ],
  },
]

const ACTOR = 'agent:e2e:multi-stage'

function nodeOps(node: PlannedNode) {
  const stamp = node.id * 2
  return [
    {
      op_id: String(node.id).padStart(32, '0'),
      actor: ACTOR,
      base_version: stamp,
      stamp: [stamp, ACTOR],
      op: 'add_node',
      node_id: node.id,
      class_type: node.type,
      pos: node.pos,
      node: {
        id: node.id,
        type: node.type,
        pos: node.pos,
        size: node.size,
        inputs: [{ name: node.input, type: 'IMAGE', link: null }],
        outputs:
          node.type === 'ImageScale' || node.type === 'FluxKontextProImageNode'
            ? [{ name: 'IMAGE', type: 'IMAGE', links: [] }]
            : [],
        widgets_values: node.widgets,
      },
    },
    {
      op_id: String(node.id + 1000).padStart(32, '0'),
      actor: ACTOR,
      base_version: stamp + 1,
      stamp: [stamp + 1, ACTOR],
      op: 'connect',
      link_id: node.id,
      from_node: node.from,
      from_slot: 0,
      to_node: node.id,
      to_slot: 0,
      link_type: 'IMAGE',
    },
  ] satisfies Op[]
}

export function turnOps(turn: Turn) {
  return turn.nodes.flatMap(nodeOps)
}
