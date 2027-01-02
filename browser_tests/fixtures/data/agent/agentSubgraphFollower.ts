import type {
  Op,
  WidgetCatalog,
  WorkflowJSON,
} from '@comfyorg/comfy-multi-player'
import type { ComfyNode } from '@comfyorg/graph-model/workflowSchema'
import { zComfyWorkflow } from '@comfyorg/graph-model/workflowSchema'
import type { ComfyNodeDef } from '@comfyorg/object-info-parser'
import subgraphWorkflow from '@e2e/assets/subgraphs/agent-subgraph-with-two-promoted-widgets.json' with { type: 'json' }
import { HostDoc } from '@e2e/fixtures/agentConversationHostDoc'
import type { HostFrame } from '@e2e/fixtures/agentConversationHostDoc'

export const AGENT_SUBGRAPH_WORKFLOW_ID = 'a81718a4-02ae-41e6-ae85-c33b7bb880f6'
export const AGENT_SUBGRAPH_DRIFT_WORKFLOW_ID =
  'b92718a4-02ae-41e6-ae85-c33b7bb880f7'
export const AGENT_SUBGRAPH_HOST_ID = 11
export const AGENT_SUBGRAPH_INTERIOR_TEXT_NODE_ID = 10
export const AGENT_SUBGRAPH_REUSED_HOST_ID = 5_123_456_789_012
export const AGENT_SUBGRAPH_LINK_ID = 21
export const AGENT_SUBGRAPH_CLIP_SOURCE_ID = 20
export const AGENT_SUBGRAPH_INITIAL_TEXT = 'a photo of a pier'
export const AGENT_SUBGRAPH_INITIAL_SEED = 0
export const AGENT_SUBGRAPH_EDITED_SEED = 42
const AGENT_SUBGRAPH_DRIFT_TEXT = 'must not reach the canvas'
const AGENT_SUBGRAPH_DRIFT_SEED = 99
export const AGENT_NESTED_SUBGRAPH_ID = '52e51d98-aaac-44d3-bab1-61eae17b9869'
export const AGENT_OUTER_SUBGRAPH_ID = '1e10c33b-b40d-4af5-bac8-953551c21d0e'
export const AGENT_INNER_HOST_ID = 30

export const agentSubgraphNodeDefs: Record<string, ComfyNodeDef> = {
  AgentClipSource: {
    name: 'AgentClipSource',
    display_name: 'Agent Clip Source',
    description: '',
    category: 'testing',
    python_module: 'testing',
    output_node: false,
    input: { required: {} },
    output: ['CLIP'],
    output_is_list: [false],
    output_name: ['CLIP'],
  },
  AgentLatentSink: {
    name: 'AgentLatentSink',
    display_name: 'Agent Latent Sink',
    description: '',
    category: 'testing',
    python_module: 'testing',
    output_node: true,
    input: { required: { samples: ['LATENT', { forceInput: true }] } },
    output: [],
    output_is_list: [],
    output_name: [],
  },
  AgentLatentSaver: {
    name: 'AgentLatentSaver',
    display_name: 'Agent Latent Saver',
    description: '',
    category: 'testing',
    python_module: 'testing',
    output_node: true,
    input: {
      required: {
        samples: ['LATENT', { forceInput: true }],
        filename_prefix: ['STRING', { default: 'saved' }],
      },
    },
    output: [],
    output_is_list: [],
    output_name: [],
  },
  CLIPTextEncode: {
    name: 'CLIPTextEncode',
    display_name: 'CLIP Text Encode',
    description: '',
    category: 'conditioning',
    python_module: 'nodes',
    output_node: false,
    input: {
      required: {
        clip: ['CLIP', { forceInput: true }],
        text: ['STRING', { default: '', multiline: true }],
      },
    },
    output: ['CONDITIONING'],
    output_is_list: [false],
    output_name: ['CONDITIONING'],
  },
  KSampler: {
    name: 'KSampler',
    display_name: 'KSampler',
    description: '',
    category: 'sampling',
    python_module: 'nodes',
    output_node: false,
    input: {
      required: {
        model: ['MODEL', { forceInput: true }],
        positive: ['CONDITIONING', { forceInput: true }],
        negative: ['CONDITIONING', { forceInput: true }],
        latent_image: ['LATENT', { forceInput: true }],
        seed: [
          'INT',
          { default: 0, min: 0, max: 2147483647, control_after_generate: true },
        ],
        steps: ['INT', { default: 20, min: 1, max: 10000 }],
        cfg: ['FLOAT', { default: 8, min: 0, max: 100 }],
        sampler_name: [['euler'], { default: 'euler' }],
        scheduler: [['simple'], { default: 'simple' }],
        denoise: ['FLOAT', { default: 1, min: 0, max: 1 }],
      },
    },
    output: ['LATENT'],
    output_is_list: [false],
    output_name: ['LATENT'],
  },
}

const catalog: WidgetCatalog = {
  types: {
    AgentClipSource: { widget_order: [] },
    AgentLatentSink: { widget_order: [] },
    CLIPTextEncode: { widget_order: ['text'] },
    KSampler: {
      widget_order: [
        'seed',
        'control_after_generate',
        'steps',
        'cfg',
        'sampler_name',
        'scheduler',
        'denoise',
      ],
    },
  },
}

const initialOps = [
  {
    op_id: '11111111111111111111111111111111',
    actor: 'agent:e2e',
    base_version: 1,
    stamp: [1, 'agent:e2e'],
    op: 'add_node',
    node_id: AGENT_SUBGRAPH_CLIP_SOURCE_ID,
    class_type: 'AgentClipSource',
    pos: [40, 300],
    node: {
      id: AGENT_SUBGRAPH_CLIP_SOURCE_ID,
      type: 'AgentClipSource',
      pos: [40, 300],
      size: [180, 80],
      inputs: [],
      outputs: [{ name: 'CLIP', type: 'CLIP', links: [] }],
    },
  },
  {
    op_id: '22222222222222222222222222222222',
    actor: 'agent:e2e',
    base_version: 2,
    stamp: [2, 'agent:e2e'],
    op: 'connect',
    link_id: AGENT_SUBGRAPH_LINK_ID,
    from_node: AGENT_SUBGRAPH_CLIP_SOURCE_ID,
    from_slot: 0,
    to_node: AGENT_SUBGRAPH_HOST_ID,
    to_slot: 0,
    link_type: 'CLIP',
  },
] satisfies Op[]

const followUpOp = {
  op_id: '44444444444444444444444444444444',
  actor: 'agent:e2e',
  base_version: 4,
  stamp: [4, 'agent:e2e'],
  op: 'set_widget',
  node_id: AGENT_SUBGRAPH_HOST_ID,
  widget: 'seed',
  value: AGENT_SUBGRAPH_EDITED_SEED,
  old: AGENT_SUBGRAPH_INITIAL_SEED,
  promoted: {
    instance_path: [AGENT_SUBGRAPH_HOST_ID],
    value_index: 1,
    host_widgets_values: [
      AGENT_SUBGRAPH_INITIAL_TEXT,
      AGENT_SUBGRAPH_INITIAL_SEED,
    ],
  },
} satisfies Op

export function agentSubgraphFrames(): {
  initial: HostFrame[]
  followUp: HostFrame
} {
  const host = new HostDoc(
    AGENT_SUBGRAPH_WORKFLOW_ID,
    {
      ...subgraphWorkflow,
      definitions: {
        subgraphs: subgraphWorkflow.definitions.subgraphs.map((definition) => ({
          ...definition,
          definitions: {
            subgraphs: [{ ...definition, id: AGENT_NESTED_SUBGRAPH_ID }],
          },
        })),
      },
    },
    catalog,
  )
  host.apply(initialOps)
  const initial = host.initialSync()
  const followUp = host.apply([followUpOp])
  return { initial, followUp }
}

export function agentSubgraphReuseFrames(): {
  initial: HostFrame[]
  reuse: HostFrame
} {
  const workflow = structuredClone(subgraphWorkflow)
  const original = workflow.nodes.find(
    ({ id }) => id === AGENT_SUBGRAPH_HOST_ID,
  )
  if (!original) throw new Error('Agent subgraph host fixture is missing')
  Object.assign(original, {
    widgets_values_form: { order: ['text', 'seed'] },
  })
  const host = new HostDoc(AGENT_SUBGRAPH_WORKFLOW_ID, workflow, catalog)
  const initial = host.initialSync()
  const reused = structuredClone(original)
  reused.id = AGENT_SUBGRAPH_REUSED_HOST_ID
  reused.pos = [720, 300]
  for (const input of reused.inputs) input.link = null
  const reuse = host.apply([
    {
      op: 'add_node',
      node_id: AGENT_SUBGRAPH_REUSED_HOST_ID,
      class_type: reused.type,
      pos: reused.pos,
      node: reused,
    },
  ])
  return { initial, reuse }
}

export function agentSubgraphHideFrames(): {
  initial: HostFrame[]
  hide: HostFrame
  show: HostFrame
} {
  const host = new HostDoc(
    AGENT_SUBGRAPH_WORKFLOW_ID,
    subgraphWorkflow,
    catalog,
  )
  const initial = host.initialSync()
  const hide = host.setDocumentNodeProperties(AGENT_SUBGRAPH_HOST_ID, {
    hiddenInputs: ['seed'],
  })
  const show = host.setDocumentNodeProperties(AGENT_SUBGRAPH_HOST_ID, {})
  return { initial, hide, show }
}

/**
 * Root host 11 of an outer definition whose only node is host 30 of the
 * asset's definition, so deleting host 30 releases the inner definition.
 */
export function agentNestedHostWorkflow() {
  const inner = structuredClone(subgraphWorkflow.definitions.subgraphs[0])
  const innerHost = structuredClone(subgraphWorkflow.nodes[0])
  innerHost.id = AGENT_INNER_HOST_ID
  innerHost.type = inner.id
  innerHost.pos = [640, 420]

  const outer = {
    ...structuredClone(inner),
    id: AGENT_OUTER_SUBGRAPH_ID,
    name: 'Outer Agent Subgraph',
    inputs: [],
    outputs: [],
    widgets: [],
    nodes: [innerHost],
    links: [],
  }
  const outerHost = {
    ...structuredClone(innerHost),
    id: AGENT_SUBGRAPH_HOST_ID,
    type: outer.id,
    pos: [400, 300],
    widgets_values: [],
  }
  return {
    nodes: [outerHost],
    links: [],
    definitions: { subgraphs: [outer, inner] },
  }
}

export function agentOutOfOrderSubgraphFrames(): HostFrame[] {
  const host = new HostDoc(
    AGENT_SUBGRAPH_WORKFLOW_ID,
    agentNestedHostWorkflow(),
    catalog,
  )
  return host.initialSync()
}

export const AGENT_SUBGRAPH_INTERIOR_EDITED_TEXT = 'a lighthouse at dawn'
export const AGENT_SUBGRAPH_INTERIOR_EDITED_STEPS = 33
/** The interior `KSampler`'s `steps`, read from the asset so the two cannot drift. */
export const AGENT_SUBGRAPH_INTERIOR_INITIAL_STEPS = (() => {
  const sampler = subgraphWorkflow.definitions.subgraphs
    .flatMap((definition) => definition.nodes)
    .find((node) => node.type === 'KSampler')
  const value =
    sampler?.widgets_values[
      catalog.types.KSampler.widget_order.indexOf('steps')
    ]
  if (typeof value !== 'number')
    throw new Error('Subgraph fixture has no interior KSampler steps value')
  return value
})()

export function agentSubgraphInteriorFrames(): {
  initial: HostFrame[]
  stepsEdit: HostFrame
  textEdit: HostFrame
} {
  const host = new HostDoc(
    AGENT_SUBGRAPH_WORKFLOW_ID,
    subgraphWorkflow,
    catalog,
  )
  host.apply(initialOps)
  const initial = host.initialSync()
  const stepsEdit = host.apply([
    {
      op: 'set_widget',
      node_id: 11,
      widget: 'steps',
      value: AGENT_SUBGRAPH_INTERIOR_EDITED_STEPS,
      path: ['11', '11'],
      inner_widget: 'steps',
    },
  ])
  const textEdit = host.apply([
    {
      op: 'set_widget',
      node_id: AGENT_SUBGRAPH_INTERIOR_TEXT_NODE_ID,
      widget: 'text',
      value: AGENT_SUBGRAPH_INTERIOR_EDITED_TEXT,
      path: [
        String(AGENT_SUBGRAPH_HOST_ID),
        String(AGENT_SUBGRAPH_INTERIOR_TEXT_NODE_ID),
      ],
      inner_widget: 'text',
    },
  ])
  return { initial, stepsEdit, textEdit }
}

export function agentSubgraphReorderedInteriorFrames(): {
  initial: HostFrame[]
  stepsEdit: HostFrame
} {
  const workflow = structuredClone(subgraphWorkflow)
  for (const definition of workflow.definitions.subgraphs)
    definition.nodes.reverse()
  const host = new HostDoc(AGENT_SUBGRAPH_WORKFLOW_ID, workflow, catalog)
  host.apply(initialOps)
  const initial = host.initialSync()
  const stepsEdit = host.apply([
    {
      op: 'set_widget',
      node_id: 11,
      widget: 'steps',
      value: AGENT_SUBGRAPH_INTERIOR_EDITED_STEPS,
      path: [String(AGENT_SUBGRAPH_HOST_ID), '11'],
      inner_widget: 'steps',
    },
  ])
  return { initial, stepsEdit }
}

/** Frames whose document re-numbers and reverses the subgraph interiors. */
export function agentSubgraphRenumberedInteriorFrames(): {
  initial: HostFrame[]
  stepsEdit: HostFrame
} {
  const workflow = structuredClone(subgraphWorkflow)
  const renumber = (id: number) => (id === 10 || id === 11 ? id + 100 : id)
  for (const definition of workflow.definitions.subgraphs) {
    for (const node of definition.nodes) node.id = renumber(node.id)
    for (const link of definition.links) {
      link.origin_id = renumber(link.origin_id)
      link.target_id = renumber(link.target_id)
    }
    definition.nodes.reverse()
  }
  const host = new HostDoc(AGENT_SUBGRAPH_WORKFLOW_ID, workflow, catalog)
  host.apply(initialOps)
  const initial = host.initialSync()
  const stepsEdit = host.apply([
    {
      op: 'set_widget',
      node_id: 111,
      widget: 'steps',
      value: AGENT_SUBGRAPH_INTERIOR_EDITED_STEPS,
      path: [String(AGENT_SUBGRAPH_HOST_ID), '111'],
      inner_widget: 'steps',
    },
  ])
  return { initial, stepsEdit }
}

/** A host document seeded from one workflow (the asset by default), with no agent edits. */
export function agentSubgraphHostDoc(
  workflow: WorkflowJSON = subgraphWorkflow,
): HostDoc {
  return new HostDoc(AGENT_SUBGRAPH_WORKFLOW_ID, workflow, catalog)
}

export const AGENT_SUBGRAPH_TWIN_TEXT = 'second prompt'

/**
 * The asset with a second CLIPTextEncode (12) after the sampler, and root
 * nodes 10 and 12, so loading remaps both same-type interiors away from
 * their document ids and only content can tell them apart.
 */
export function agentSubgraphTwinPromptsWorkflow(): typeof subgraphWorkflow {
  const workflow = structuredClone(subgraphWorkflow)
  const definition = workflow.definitions.subgraphs[0]
  const first = definition.nodes.find((node) => node.id === 10)
  const sampler = definition.nodes.find((node) => node.id === 11)
  if (!first || !sampler) throw new Error('Subgraph asset is missing nodes')
  // Unlinked, so the asset's links still name only the first prompt.
  const second = {
    ...structuredClone(first),
    id: 12,
    pos: [first.pos[0], first.pos[1] + 520],
    widgets_values: [AGENT_SUBGRAPH_TWIN_TEXT],
    inputs: first.inputs.map((input) => ({ ...input, link: null })),
    outputs: first.outputs.map((output) => ({ ...output, links: [] })),
  } as unknown as typeof first
  definition.nodes = [sampler, first, second]
  const root = workflow.nodes[0]
  for (const id of [10, 12])
    workflow.nodes.push({
      ...structuredClone(root),
      id,
      type: 'AgentClipSource',
      pos: [40, id * 40],
      inputs: [],
      outputs: [{ name: 'CLIP', type: 'CLIP', links: [] }],
      widgets_values: [],
      properties: {},
    } as unknown as (typeof workflow.nodes)[number])
  workflow.last_node_id = 12
  definition.state.lastNodeId = 12
  return workflow
}

export const AGENT_SUBGRAPH_SINK_IDS = [13, 14] as const

/**
 * The asset with widgetless interior sinks 13 and 14 below the sampler, and
 * root nodes with the same ids, so loading remaps both away from their
 * document ids and only type and position can identify them.
 */
export function agentSubgraphWidgetlessSinksWorkflow(): typeof subgraphWorkflow {
  const workflow = structuredClone(subgraphWorkflow)
  const definition = workflow.definitions.subgraphs[0]
  const sampler = definition.nodes.find((node) => node.id === 11)
  if (!sampler) throw new Error('Subgraph asset is missing the sampler')
  for (const [index, id] of AGENT_SUBGRAPH_SINK_IDS.entries()) {
    definition.nodes.push({
      id,
      type: 'AgentLatentSink',
      pos: [sampler.pos[0] + 420, sampler.pos[1] + index * 220],
      size: [220, 60],
      flags: {},
      order: definition.nodes.length,
      mode: 0,
      inputs: [{ name: 'samples', type: 'LATENT', link: null }],
      outputs: [],
      properties: {},
      widgets_values: [],
    } as unknown as (typeof definition.nodes)[number])
    workflow.nodes.push({
      ...structuredClone(workflow.nodes[0]),
      id,
      type: 'AgentClipSource',
      pos: [40, id * 40],
      inputs: [],
      outputs: [{ name: 'CLIP', type: 'CLIP', links: [] }],
      widgets_values: [],
      properties: {},
    } as unknown as (typeof workflow.nodes)[number])
  }
  workflow.last_node_id = 14
  definition.state.lastNodeId = 14
  return workflow
}

export function agentSubgraphHostDocFor(
  workflow: WorkflowJSON,
  {
    widgetCatalog = catalog,
    lineageSeq,
  }: { widgetCatalog?: WidgetCatalog; lineageSeq?: number } = {},
): HostDoc {
  return new HostDoc(
    AGENT_SUBGRAPH_WORKFLOW_ID,
    workflow,
    widgetCatalog,
    lineageSeq,
  )
}

/**
 * No catalog entries, so the document keeps every node's widget values as an
 * opaque positional array, as for an uncatalogued custom node.
 */
export const AGENT_EMPTY_WIDGET_CATALOG: WidgetCatalog = { types: {} }

export const AGENT_SUBGRAPH_SAVER_PREFIXES = ['upper prefix', 'lower prefix']

/**
 * The widgetless-sinks asset with each sink replaced by a saver that has one
 * saved control, `filename_prefix`, stored only as positional
 * `widgets_values` (no `widgets_values_named`).
 */
export function agentSubgraphPositionalSaversWorkflow(): typeof subgraphWorkflow {
  const workflow = agentSubgraphWidgetlessSinksWorkflow()
  const definition = workflow.definitions.subgraphs[0]
  for (const [index, id] of AGENT_SUBGRAPH_SINK_IDS.entries()) {
    const node = definition.nodes.find((n) => n.id === id)
    if (!node) throw new Error(`Missing interior ${id}`)
    Object.assign(node, {
      type: 'AgentLatentSaver',
      widgets_values: [AGENT_SUBGRAPH_SAVER_PREFIXES[index]],
    })
  }
  for (const node of [...workflow.nodes, ...definition.nodes])
    if ('widgets_values_named' in node) delete node.widgets_values_named
  return workflow
}

/**
 * The asset with one unlinked `AgentClipSource` root node beside the host,
 * checked against the workflow schema the app loads.
 */
export function agentSubgraphWorkflowWithSource() {
  const source: ComfyNode = {
    id: AGENT_SUBGRAPH_CLIP_SOURCE_ID,
    type: 'AgentClipSource',
    title: 'Clip Source',
    pos: [40, 40],
    size: [210, 168],
    flags: {},
    order: 1,
    mode: 0,
    inputs: [],
    outputs: [{ name: 'CLIP', type: 'CLIP', links: [] }],
    properties: {},
    widgets_values: [],
  }
  const workflow = structuredClone(subgraphWorkflow)
  const next = {
    ...workflow,
    last_node_id: AGENT_SUBGRAPH_CLIP_SOURCE_ID,
    nodes: [...workflow.nodes, source],
  }
  zComfyWorkflow.parse(next)
  return next
}

export function agentSubgraphWidgetDriftFrames(): HostFrame[] {
  const workflow = structuredClone(subgraphWorkflow)
  const host = workflow.nodes.find((node) => node.id === AGENT_SUBGRAPH_HOST_ID)
  if (!host) throw new Error('Subgraph host fixture is missing')
  host.widgets_values = [
    AGENT_SUBGRAPH_DRIFT_TEXT,
    AGENT_SUBGRAPH_DRIFT_SEED,
    'extra opaque value',
  ]
  return new HostDoc(
    AGENT_SUBGRAPH_DRIFT_WORKFLOW_ID,
    workflow,
    catalog,
  ).initialSync()
}

export const AGENT_SUBGRAPH_DOC_ONLY_TEXT = 'placed by document name'
export const AGENT_SUBGRAPH_DOC_ONLY_SEED = 77

export function agentSubgraphDocOnlyInputFrames(): {
  initial: HostFrame[]
  valuesEdit: HostFrame
} {
  const workflow = structuredClone(subgraphWorkflow)
  const definition = workflow.definitions.subgraphs[0]
  const seedInput = definition.inputs.find((input) => input.name === 'seed')
  if (!seedInput) throw new Error('Subgraph definition fixture is missing seed')
  definition.inputs.splice(1, 0, {
    ...seedInput,
    id: 'c3e1d0a4-6f2b-4b8e-9a51-0d6f3b7e2a19',
    name: 'noise_seed',
    linkIds: [],
  })
  const hostDoc = new HostDoc(
    AGENT_SUBGRAPH_DRIFT_WORKFLOW_ID,
    workflow,
    catalog,
  )
  const initial = hostDoc.initialSync()
  const valuesEdit = hostDoc.replaceOpaqueWidgetValues(AGENT_SUBGRAPH_HOST_ID, [
    AGENT_SUBGRAPH_DOC_ONLY_TEXT,
    7,
    AGENT_SUBGRAPH_DOC_ONLY_SEED,
  ])
  return { initial, valuesEdit }
}

export const AGENT_STALE_ROOT_SOURCE_ID = 40

/**
 * A document saved before the user moved the prompt node into the subgraph:
 * the interior prompt node still sits at root, next to a root node the canvas
 * does not have yet.
 */
export function agentStaleRootFrames(): HostFrame[] {
  const definition = subgraphWorkflow.definitions.subgraphs[0]
  const interior = definition.nodes.find(
    ({ id }) => id === AGENT_SUBGRAPH_INTERIOR_TEXT_NODE_ID,
  )
  if (!interior) throw new Error('Agent subgraph prompt fixture is missing')
  const prompt = {
    ...structuredClone(interior),
    inputs: interior.inputs.map((input) => ({ ...input, link: null })),
  }
  const source = {
    id: AGENT_STALE_ROOT_SOURCE_ID,
    type: 'AgentClipSource',
    pos: [40, 300],
    size: [180, 80],
    flags: {},
    order: 0,
    mode: 0,
    inputs: [],
    outputs: [{ name: 'CLIP', type: 'CLIP', links: null }],
    properties: {},
  }
  const host = new HostDoc(
    AGENT_SUBGRAPH_WORKFLOW_ID,
    {
      ...subgraphWorkflow,
      nodes: [prompt, source],
      links: [],
      definitions: { subgraphs: [] },
    },
    catalog,
  )
  return host.initialSync()
}

/** Returns writerless stored frames before the subscribe acknowledgement. */
export function agentStaleRootFramesBeforeAck(): HostFrame[] {
  const [subscribed, stored] = agentStaleRootFrames()
  const { actor: _actor, ...data } = stored.data
  return [{ ...stored, data }, subscribed]
}

export const AGENT_TRANSFER_LINK_ID = 21
const AGENT_TRANSFER_PLAIN_NODE_ID = 31
export const AGENT_TRANSFER_EDITED_TEXT = 'a harbour at dusk'

/** Moves a plain node or the last nested instance to the root with its ID and link. */
export function agentNestedTransferFrames(kind: 'subgraph' | 'plain'): {
  initial: HostFrame[]
  transfer: HostFrame
  edit: HostFrame
  movedId: number
  definitionId: string
} {
  const inner = structuredClone(subgraphWorkflow.definitions.subgraphs[0])
  const movedId =
    kind === 'subgraph' ? AGENT_INNER_HOST_ID : AGENT_TRANSFER_PLAIN_NODE_ID
  const interiorText = inner.nodes.find(({ type }) => type === 'CLIPTextEncode')
  if (!interiorText) throw new Error('Agent subgraph prompt fixture is missing')

  const innerHost = structuredClone(subgraphWorkflow.nodes[0])
  innerHost.id = movedId
  innerHost.type = inner.id
  innerHost.pos = [640, 420]
  const plain = {
    ...structuredClone(interiorText),
    id: movedId,
    pos: [640, 420],
    inputs: interiorText.inputs.map((input) => ({ ...input, link: null })),
  }
  const movable = kind === 'subgraph' ? innerHost : plain

  const outer = {
    ...structuredClone(inner),
    id: AGENT_OUTER_SUBGRAPH_ID,
    name: 'Outer Agent Subgraph',
    inputs: [],
    outputs: [],
    widgets: [],
    nodes: [movable],
    links: [],
  }
  const outerHost = {
    ...structuredClone(innerHost),
    id: AGENT_SUBGRAPH_HOST_ID,
    type: outer.id,
    pos: [400, 300],
    widgets_values: [],
  }
  const source = {
    id: AGENT_SUBGRAPH_CLIP_SOURCE_ID,
    type: 'AgentClipSource',
    pos: [40, 300],
    size: [180, 80],
    flags: {},
    order: 0,
    mode: 0,
    inputs: [],
    outputs: [{ name: 'CLIP', type: 'CLIP', links: [AGENT_TRANSFER_LINK_ID] }],
    properties: {},
  }
  const clipSlot = movable.inputs.findIndex(({ name }) => name === 'clip')
  const linked = {
    ...structuredClone(movable),
    inputs: movable.inputs.map((input, index) => ({
      ...input,
      link: index === clipSlot ? AGENT_TRANSFER_LINK_ID : null,
    })),
  }
  const link: [number, number, number, number, number, string] = [
    AGENT_TRANSFER_LINK_ID,
    AGENT_SUBGRAPH_CLIP_SOURCE_ID,
    0,
    movedId,
    clipSlot,
    'CLIP',
  ]
  const definitions = kind === 'subgraph' ? [outer, inner] : [outer]
  const host = new HostDoc(
    AGENT_SUBGRAPH_WORKFLOW_ID,
    {
      nodes: [outerHost, source],
      links: [],
      definitions: { subgraphs: definitions },
    },
    catalog,
  )
  const initial = host.initialSync()
  const transfer = host.transferInteriorNodeToRoot(
    outer.id,
    movedId,
    {
      nodes: [linked, { ...source }],
      links: [link],
      definitions: { subgraphs: kind === 'subgraph' ? [inner] : [] },
    },
    link,
  )
  const edit = host.apply([
    {
      op: 'set_widget',
      node_id:
        kind === 'subgraph' ? AGENT_SUBGRAPH_INTERIOR_TEXT_NODE_ID : movedId,
      widget: 'text',
      value: AGENT_TRANSFER_EDITED_TEXT,
      ...(kind === 'subgraph'
        ? {
            path: [
              String(movedId),
              String(AGENT_SUBGRAPH_INTERIOR_TEXT_NODE_ID),
            ],
            inner_widget: 'text',
          }
        : {}),
    },
  ])
  return { initial, transfer, edit, movedId, definitionId: inner.id }
}
