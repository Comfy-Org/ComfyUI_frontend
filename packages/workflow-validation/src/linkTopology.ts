export type WorkflowLinkTuple = readonly [
  id: number,
  originId: string | number,
  originSlot: number,
  targetId: string | number,
  targetSlot: number,
  type?: unknown,
]

export interface WorkflowLinkObject {
  id: number
  origin_id: string | number
  origin_slot: number
  target_id: string | number
  target_slot: number
}

export type WorkflowLink = WorkflowLinkTuple | WorkflowLinkObject

export interface WorkflowNode {
  id: string | number
  inputs?: readonly { link?: number | null }[]
  outputs?: readonly { links?: readonly number[] | null }[]
}

export interface WorkflowGraph {
  id?: string
  name?: string
  nodes?: readonly WorkflowNode[]
  /** Subgraph input slots; the virtual input node (-10) exposes these as outputs. */
  inputs?: readonly unknown[]
  /** Subgraph output slots; the virtual output node (-20) exposes these as inputs. */
  outputs?: readonly unknown[]
  links?: readonly (WorkflowLink | null)[]
  definitions?: {
    subgraphs?: readonly WorkflowGraph[]
  }
}

export interface LinkContext {
  graphPath: readonly string[]
  linkId: number
  originId: string | number
  originSlot: number
  targetId: string | number
  targetSlot: number
}

export type TopologyError =
  | { kind: 'missing-origin-node'; link: LinkContext }
  | { kind: 'missing-target-node'; link: LinkContext }
  | { kind: 'origin-slot-out-of-bounds'; link: LinkContext; slotCount: number }
  | { kind: 'target-slot-out-of-bounds'; link: LinkContext; slotCount: number }
  | { kind: 'origin-link-not-listed'; link: LinkContext }
  | {
      kind: 'target-link-mismatch'
      link: LinkContext
      actualLink: number | null
    }

function graphLabel(graph: WorkflowGraph, index: number): string {
  const id = graph.id ?? `subgraph[${index}]`
  return graph.name ? `${graph.name} (${id})` : id
}

function toLinkContext(
  link: WorkflowLink,
  graphPath: readonly string[],
): LinkContext {
  if (isLinkTuple(link)) {
    return {
      graphPath,
      linkId: link[0],
      originId: link[1],
      originSlot: link[2],
      targetId: link[3],
      targetSlot: link[4],
    }
  }
  return {
    graphPath,
    linkId: link.id,
    originId: link.origin_id,
    originSlot: link.origin_slot,
    targetId: link.target_id,
    targetSlot: link.target_slot,
  }
}

function isLinkTuple(link: WorkflowLink): link is WorkflowLinkTuple {
  return Array.isArray(link)
}

const VIRTUAL_INPUT_NODE_ID = '-10'
const VIRTUAL_OUTPUT_NODE_ID = '-20'

interface ValidateGraphOptions {
  graph: WorkflowGraph
  graphPath: readonly string[]
  errors: TopologyError[]
  isSubgraph: boolean
}

interface Endpoint {
  node: WorkflowNode | undefined
  virtual: boolean
  slotCount: number
}

interface ValidateLinkOptions {
  candidate: WorkflowLink
  graph: WorkflowGraph
  graphPath: readonly string[]
  nodesById: ReadonlyMap<string, WorkflowNode>
  errors: TopologyError[]
  isSubgraph: boolean
}

interface SlotBoundsOptions {
  link: LinkContext
  outputCount: number
  inputCount: number
  errors: TopologyError[]
}

interface SlotMembershipOptions {
  link: LinkContext
  origin: WorkflowNode | undefined
  target: WorkflowNode | undefined
  errors: TopologyError[]
}

function toNodeEntry(node: WorkflowNode): [string, WorkflowNode] {
  return [String(node.id), node]
}

function validateGraph({
  graph,
  graphPath,
  errors,
  isSubgraph,
}: ValidateGraphOptions): void {
  const nodesById = new Map((graph.nodes ?? []).map(toNodeEntry))

  for (const candidate of graph.links ?? []) {
    if (!candidate) continue
    validateLink({
      candidate,
      graph,
      graphPath,
      nodesById,
      errors,
      isSubgraph,
    })
  }

  for (const [index, subgraph] of (
    graph.definitions?.subgraphs ?? []
  ).entries()) {
    validateGraph({
      graph: subgraph,
      graphPath: [...graphPath, graphLabel(subgraph, index)],
      errors,
      isSubgraph: true,
    })
  }
}

/**
 * Serialized subgraphs keep their virtual input (-10) and output (-20) nodes
 * outside `nodes`; those resolve to the subgraph's own input/output slots and
 * take precedence over a regular node with the same ID, as in the runtime.
 */
function resolveEndpoint(
  id: string | number,
  nodesById: ReadonlyMap<string, WorkflowNode>,
  virtualId: string,
  virtualSlots: readonly unknown[] | undefined,
  isSubgraph: boolean,
  realSlotCount: (node: WorkflowNode) => number,
): Endpoint {
  if (isSubgraph && String(id) === virtualId) {
    return {
      node: undefined,
      virtual: true,
      slotCount: virtualSlots?.length ?? 0,
    }
  }
  const node = nodesById.get(String(id))
  if (node) return { node, virtual: false, slotCount: realSlotCount(node) }
  return { node: undefined, virtual: false, slotCount: 0 }
}

function validateLink({
  candidate,
  graph,
  graphPath,
  nodesById,
  errors,
  isSubgraph,
}: ValidateLinkOptions): void {
  const link = toLinkContext(candidate, graphPath)
  const origin = resolveEndpoint(
    link.originId,
    nodesById,
    VIRTUAL_INPUT_NODE_ID,
    graph.inputs,
    isSubgraph,
    (node) => node.outputs?.length ?? 0,
  )
  const target = resolveEndpoint(
    link.targetId,
    nodesById,
    VIRTUAL_OUTPUT_NODE_ID,
    graph.outputs,
    isSubgraph,
    (node) => node.inputs?.length ?? 0,
  )

  if (!origin.node && !origin.virtual) {
    errors.push({ kind: 'missing-origin-node', link })
  }
  if (!target.node && !target.virtual) {
    errors.push({ kind: 'missing-target-node', link })
  }
  if ((!origin.node && !origin.virtual) || (!target.node && !target.virtual)) {
    return
  }

  const inBounds = validateSlotBounds({
    link,
    outputCount: origin.slotCount,
    inputCount: target.slotCount,
    errors,
  })
  if (!inBounds) return

  validateSlotMembership({
    link,
    origin: origin.node,
    target: target.node,
    errors,
  })
}

function validateSlotBounds({
  link,
  outputCount,
  inputCount,
  errors,
}: SlotBoundsOptions): boolean {
  const originOutOfBounds =
    link.originSlot < 0 || link.originSlot >= outputCount
  const targetOutOfBounds = link.targetSlot < 0 || link.targetSlot >= inputCount

  if (originOutOfBounds) {
    errors.push({
      kind: 'origin-slot-out-of-bounds',
      link,
      slotCount: outputCount,
    })
  }
  if (targetOutOfBounds) {
    errors.push({
      kind: 'target-slot-out-of-bounds',
      link,
      slotCount: inputCount,
    })
  }
  return !originOutOfBounds && !targetOutOfBounds
}

/** Virtual subgraph endpoints have no per-slot link lists, so only real nodes are checked. */
function validateSlotMembership({
  link,
  origin,
  target,
  errors,
}: SlotMembershipOptions): void {
  if (
    origin &&
    !(origin.outputs?.[link.originSlot]?.links ?? []).includes(link.linkId)
  ) {
    errors.push({ kind: 'origin-link-not-listed', link })
  }
  if (!target) return
  const actualLink = target.inputs?.[link.targetSlot]?.link ?? null
  if (actualLink !== link.linkId) {
    errors.push({ kind: 'target-link-mismatch', link, actualLink })
  }
}

/** Validates link topology without mutating the workflow or attempting repair. */
export function validateLinkTopology(graph: WorkflowGraph): TopologyError[] {
  const errors: TopologyError[] = []
  validateGraph({ graph, graphPath: ['root'], errors, isSubgraph: false })
  return errors
}

export function describeTopologyError(error: TopologyError): string {
  const { graphPath, linkId, originId, originSlot, targetId, targetSlot } =
    error.link
  const prefix = `${graphPath.join(' > ')}: link ${linkId} (${originId}:${originSlot} -> ${targetId}:${targetSlot})`
  switch (error.kind) {
    case 'missing-origin-node':
      return `${prefix} references a missing origin node`
    case 'missing-target-node':
      return `${prefix} references a missing target node`
    case 'origin-slot-out-of-bounds':
      return `${prefix} uses an origin slot outside ${error.slotCount} output(s)`
    case 'target-slot-out-of-bounds':
      return `${prefix} uses a target slot outside ${error.slotCount} input(s)`
    case 'origin-link-not-listed':
      return `${prefix} is absent from the origin output`
    case 'target-link-mismatch':
      return `${prefix} does not match target input link ${error.actualLink}`
  }
}
