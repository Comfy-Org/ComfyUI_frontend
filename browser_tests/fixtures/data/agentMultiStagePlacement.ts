import type {
  Op,
  WidgetCatalog,
  WorkflowJSON
} from '@comfyorg/comfy-multi-player'

/**
 * A multi-stage Agent build for PM-965: several linked clusters arrive over
 * successive turns, each planned by the Agent from nominal node sizes on a
 * fixed stride. Partner nodes render far taller than their nominal size, so
 * the planned spots of later clusters fall inside earlier rendered bodies.
 */

export const WORKFLOW_ID = 'c4f8e0d2-0000-4000-8000-000000000050'
export const TURN_IDS = {
  message_id: 'c4f8e0d2-0000-4000-8000-000000000051',
  thread_id: 'c4f8e0d2-0000-4000-8000-000000000052',
  workflow_id: WORKFLOW_ID
}

export const SOURCE = 1
export const USER_NOTE = 2
export const FAR_USER_NOTE = 3

export const catalog: WidgetCatalog = {
  types: {
    EmptyImage: { widget_order: ['width', 'height', 'batch_size', 'color'] },
    MarkdownNote: { widget_order: ['text'] },
    ImageScale: {
      widget_order: ['upscale_method', 'width', 'height', 'crop']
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
        'prompt_upsampling'
      ]
    }
  }
}

export const seed: WorkflowJSON = {
  nodes: [
    {
      id: SOURCE,
      type: 'EmptyImage',
      pos: [0, 200],
      size: [280, 160],
      outputs: [{ name: 'IMAGE', type: 'IMAGE', links: [] }],
      widgets_values: [512, 512, 1, 0]
    },
    {
      id: USER_NOTE,
      type: 'MarkdownNote',
      pos: [0, -200],
      size: [300, 180],
      widgets_values: ['User note']
    },
    {
      id: FAR_USER_NOTE,
      type: 'MarkdownNote',
      pos: [8000, 200],
      size: [300, 180],
      widgets_values: ['Unrelated user note']
    }
  ],
  links: []
}

interface PlannedNode {
  id: number
  type: keyof typeof catalog.types
  /** Where the Agent planned the node, from its nominal size. */
  pos: [number, number]
  size: [number, number]
  input: string
  from: number
  widgets: unknown[]
}

export interface Turn {
  label: string
  nodes: PlannedNode[]
}

const flux = (
  id: number,
  pos: [number, number],
  from: number
): PlannedNode => ({
  id,
  type: 'FluxKontextProImageNode',
  pos,
  size: [400, 200],
  input: 'input_image',
  from,
  widgets: ['restyle as a watercolour', '16:9', 3, 50, 1234, 'fixed', false]
})

const preview = (
  id: number,
  pos: [number, number],
  from: number
): PlannedNode => ({
  id,
  type: 'PreviewImage',
  pos,
  size: [260, 100],
  input: 'images',
  from,
  widgets: []
})

/**
 * Turns planned on the nominal Partner body height plus a small gutter. A
 * Partner node renders taller than nominal once its widgets mount, so turn 3
 * is planned clear of turn 2's nominal body but inside its rendered one, and
 * turn 5 stacks two Partner nodes inside one batch the same way.
 */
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
        widgets: ['nearest-exact', 512, 512, 'disabled']
      },
      {
        id: 11,
        type: 'SaveImage',
        pos: [800, 200],
        size: [260, 100],
        input: 'images',
        from: 10,
        widgets: ['ComfyUI']
      }
    ]
  },
  {
    label: 'turn 2: Partner restyle',
    nodes: [flux(20, [400, 420], SOURCE), preview(21, [900, 420], 20)]
  },
  {
    label: 'turn 3: second Partner restyle',
    nodes: [flux(30, [400, 660], SOURCE), preview(31, [900, 660], 30)]
  },
  {
    label: 'turn 4: Partner restyle of the resized image',
    nodes: [flux(40, [1200, 200], 10), preview(41, [1700, 200], 40)]
  },
  {
    label: 'turn 5: two Partner variants stacked in one batch',
    nodes: [
      flux(50, [1200, 500], 10),
      flux(51, [1200, 740], 10),
      preview(52, [1700, 500], 50),
      preview(53, [1700, 740], 51)
    ]
  }
]

const ACTOR = 'agent:e2e:multi-stage'

export function turnOps(turn: Turn) {
  return turn.nodes.flatMap((node) => {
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
            node.type === 'ImageScale' ||
            node.type === 'FluxKontextProImageNode'
              ? [{ name: 'IMAGE', type: 'IMAGE', links: [] }]
              : [],
          widgets_values: node.widgets
        }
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
        link_type: 'IMAGE'
      }
    ] satisfies Op[]
  })
}
