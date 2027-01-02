import {
  OPAQUE_WIDGETS_KEY,
  SCHEMA_VERSION,
  applyOps,
  hasAppliedOp,
  linksMap,
  mint,
  nodesMap,
  project,
  readGraph,
} from '@comfyorg/comfy-multi-player'
import type {
  ApplyOutcome,
  GraphSnapshot,
  Op,
  WidgetCatalog,
  WorkflowJSON,
} from '@comfyorg/comfy-multi-player'
import type { ExportedSubgraph } from '@comfyorg/graph-model/serialisation'
import type { DocSubscribedData, DocUpdateData } from '@comfyorg/ingest-types'
import type { WireOpEnvelope } from '@e2e/fixtures/agentWireFrame'
import type {
  SparseIoSubgraph,
  TupleLinkSubgraph,
} from '@e2e/fixtures/data/agent/agentHumanAddBlueprints'
import type { RecordedGraphOperation } from '@e2e/fixtures/data/agent/recordedGraphOperation'
import * as Y from 'yjs'

import type { ServerDocFrame } from '@/workbench/extensions/agent/crdt/docFrameClient'
import { DOC_PROTOCOL_VERSION } from '@/workbench/extensions/agent/crdt/docFrameClient'
import type { GraphOperation } from '@/workbench/extensions/agent/crdt/graphOperations'
import { mintWireOps } from '@/workbench/extensions/agent/crdt/opEnvelope'

const HOST_ACTOR = 'agent:comfy:host'

type HostLinkTuple = [
  id: number,
  fromNode: string | number,
  fromSlot: number,
  toNode: string | number,
  toSlot: number,
  type: string,
]

// The shape the fake host puts on the wire; production's parseServerDocFrame
// validates each one at send time.
export interface HostFrame {
  type: ServerDocFrame['type']
  data: Record<string, unknown>
}

/** What the host answers to one client `doc_ops` batch. */
export interface WireApplyResult {
  result: HostFrame
  /** The doc delta the applied ops produced; null when nothing landed. */
  update: HostFrame | null
  outcomes: ApplyOutcome[]
}

type RejectedOutcome = Extract<ApplyOutcome, { outcome: 'rejected' }>

function isRejected(outcome: ApplyOutcome): outcome is RejectedOutcome {
  return outcome.outcome === 'rejected'
}

// `WireOpEnvelope` only claims `op`/`op_id`; a real wire op also carries
// `actor` (enforced by `applyOps`'s own `validateEnvelope`), read here
// advisorily for the broadcast `doc_update`'s `actor` field only.
function advisoryActor(op: WireOpEnvelope | undefined): string {
  return op !== undefined && 'actor' in op && typeof op.actor === 'string'
    ? op.actor
    : HOST_ACTOR
}

function toBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString('base64')
}

function fromBase64(value: string): Uint8Array {
  return new Uint8Array(Buffer.from(value, 'base64'))
}

// The doc host stand-in: the real library in-process, only the transport is local.
export class HostDoc {
  private readonly doc: Y.Doc
  private seq = 1

  constructor(
    private readonly workflowId: string,
    seed: WorkflowJSON,
    private readonly catalog: WidgetCatalog,
    private readonly lineageSeq = 1,
  ) {
    this.doc = mint(seed, catalog)
  }

  graph(): GraphSnapshot {
    return readGraph(this.doc)
  }

  // The canonical workflow the library projects from the document: the
  // nodes, titles, inputs and link tuples the canvas is expected to show.
  projection(): WorkflowJSON {
    return project(this.doc, this.catalog)
  }

  // Test-only: removes meta.schema_version after mint() wrote it, so the next
  // frame this host produces carries the exact "unreadable schema" shape
  // KA-11's read gate (schemaGuard.ts) refuses — an absent version, not a
  // merely different one.
  corruptSchemaVersion(): void {
    this.doc.getMap('meta').delete('schema_version')
  }

  advanceSchemaVersionBeyondReader(): void {
    this.doc.getMap('meta').set('schema_version', SCHEMA_VERSION + 1)
  }

  // Test-only: restores meta.schema_version and returns the frame carrying
  // just that repair, mirroring apply()'s before/after delta shape so the
  // caller can transmit the repair as its own frame -- separately from, and
  // before, whatever mutation comes next -- instead of folding it silently
  // into a later apply()'s delta.
  repairSchemaVersion(): HostFrame {
    const before = Y.encodeStateVector(this.doc)
    this.doc.getMap('meta').set('schema_version', SCHEMA_VERSION)
    this.seq += 1
    return this.updateFrame(
      Y.encodeStateAsUpdate(this.doc, before),
      HOST_ACTOR,
      [],
    )
  }

  subscribed(): HostFrame {
    return {
      type: 'doc_subscribed',
      data: {
        v: DOC_PROTOCOL_VERSION,
        workflow_id: this.workflowId,
        ok: true,
        seq: this.seq,
        ...(this.lineageSeq !== 0 && { lineage_seq: this.lineageSeq }),
      } satisfies DocSubscribedData,
    }
  }

  initialSync(): HostFrame[] {
    const emptyDoc = new Y.Doc()
    const stateVector = toBase64(Y.encodeStateVector(emptyDoc))
    emptyDoc.destroy()
    return [this.subscribed(), this.catchUp(stateVector)]
  }

  /**
   * The server's REFUSAL of a subscribe: `docService` nil (`unsupported`), an
   * overloaded host, or the per-session document cap
   * (`services/agent/server/events_doc_frames.go`). The turn itself can still
   * report success, so this is the shape that leaves a CRDT-flagged workflow
   * with no canvas frame at all — crdtdeliv-1 case (1).
   */
  subscribeRefused(reason: string): HostFrame {
    return {
      type: 'doc_subscribed',
      data: {
        v: DOC_PROTOCOL_VERSION,
        workflow_id: this.workflowId,
        ok: false,
        reason,
      },
    }
  }

  catchUp(stateVectorB64: string): HostFrame {
    const update = Y.encodeStateAsUpdate(this.doc, fromBase64(stateVectorB64))
    return this.updateFrame(update, HOST_ACTOR, [])
  }

  /** Whether `apply(operations)` would apply every op, leaving this doc unchanged. */
  wouldApply(operations: RecordedGraphOperation[]): boolean {
    const probe = new Y.Doc()
    try {
      Y.applyUpdate(probe, Y.encodeStateAsUpdate(this.doc))
      const { outcomes } = applyOps(probe, this.mint(operations), this.catalog)
      return outcomes.every(({ outcome }) => outcome === 'applied')
    } finally {
      probe.destroy()
    }
  }

  /**
   * Applies `operations` only if every op would apply, judging and applying
   * the same minted ops so the op ids that order them cannot differ.
   */
  applyIfAccepted(operations: RecordedGraphOperation[]): HostFrame | null {
    const ops = this.mint(operations)
    const probe = new Y.Doc()
    try {
      Y.applyUpdate(probe, Y.encodeStateAsUpdate(this.doc))
      const { outcomes } = applyOps(probe, ops, this.catalog)
      if (outcomes.some(({ outcome }) => outcome !== 'applied')) return null
    } finally {
      probe.destroy()
    }
    return this.applyMinted(ops)
  }

  // The applier below is the only judge of a recorded op; the cast hands it
  // the structural record and nothing reads the ops as typed before it runs.
  apply(operations: RecordedGraphOperation[]): HostFrame {
    return this.applyMinted(this.mint(operations))
  }

  private mint(operations: RecordedGraphOperation[]) {
    return mintWireOps(operations as GraphOperation[], {
      actor: HOST_ACTOR,
      baseVersion: this.seq,
    })
  }

  private applyMinted(ops: ReturnType<typeof mintWireOps>): HostFrame {
    const before = Y.encodeStateVector(this.doc)
    const result = applyOps(this.doc, ops, this.catalog)
    const rejected = result.outcomes.filter((o) => o.outcome !== 'applied')
    if (rejected.length > 0)
      throw new Error(
        `conversation graph_ops did not apply: ${JSON.stringify(rejected)}`,
      )
    this.seq += 1
    return this.updateFrame(
      Y.encodeStateAsUpdate(this.doc, before),
      HOST_ACTOR,
      ops.map((op) => op.op_id),
    )
  }

  seedDefinition(
    definition: ExportedSubgraph | TupleLinkSubgraph | SparseIoSubgraph,
  ): HostFrame {
    const before = Y.encodeStateVector(this.doc)
    const minted = mint(
      { nodes: [], links: [], definitions: { subgraphs: [definition] } },
      this.catalog,
    )
      .getMap<unknown>('definitions')
      .get(definition.id)
    if (!(minted instanceof Y.Map)) {
      throw new Error('the definition did not mint')
    }
    this.doc.getMap<unknown>('definitions').set(definition.id, minted.clone())
    this.seq += 1
    return this.updateFrame(
      Y.encodeStateAsUpdate(this.doc, before),
      HOST_ACTOR,
      [],
    )
  }

  /**
   * A writer's promotion of an interior widget on an already-live
   * definition, as the host stores it: one appended definition input, its
   * boundary link (appended to the link order) and backing slot, the host's
   * input, and optionally the
   * host's value array, in one frame. This is the document shape of
   * comfy-multi-player's `promoted.repair.plan` write (Comfy-Org/comfy-multi-player#315),
   * which the pinned library does not apply yet, so the fixture writes it.
   */
  appendPromotedInput(promotion: {
    definitionId: string
    hostId: number
    input: { id: string; name: string; type: string }
    linkId: number
    backingNodeId: number
    hostValues?: unknown[]
  }): HostFrame {
    const { definitionId, hostId, input, linkId, backingNodeId } = promotion
    const before = Y.encodeStateVector(this.doc)
    const definition = this.doc
      .getMap<Y.Map<unknown>>('definitions')
      .get(definitionId)
    const links = definition?.get('links')
    const backing = definition?.get('nodes')
    const backingNode =
      backing instanceof Y.Map ? backing.get(String(backingNodeId)) : undefined
    const hostNode = nodesMap(this.doc).get(String(hostId))
    const declared = definition?.get('inputs')
    if (
      !definition ||
      !(links instanceof Y.Map) ||
      !(backingNode instanceof Y.Map) ||
      !hostNode ||
      !Array.isArray(declared)
    )
      throw new Error(`Host definition ${definitionId} cannot promote`)
    const slotArray = (node: Y.Map<unknown>) => {
      const slots = node.get('inputs')
      if (!(slots instanceof Y.Array))
        throw new Error('Host node inputs are not stored as an array')
      return slots
    }
    const slot = (link: number | null) => {
      const entry = new Y.Map<unknown>()
      entry.set('name', input.name)
      entry.set('type', input.type)
      entry.set('widget', { name: input.name })
      entry.set('link', link)
      return entry
    }
    this.doc.transact(() => {
      definition.set('inputs', [
        ...structuredClone(declared),
        { ...input, label: input.name, linkIds: [linkId] },
      ])
      links.set(String(linkId), {
        id: linkId,
        origin_id: -10,
        origin_slot: declared.length,
        target_id: backingNodeId,
        target_slot: slotArray(backingNode).length,
        type: input.type,
      })
      const order = definition.get('link_order')
      if (Array.isArray(order))
        definition.set('link_order', [...order, String(linkId)])
      slotArray(backingNode).push([slot(linkId)])
      slotArray(hostNode).push([slot(null)])
      const state = definition.get('state')
      if (typeof state === 'object' && state !== null)
        definition.set('state', {
          ...structuredClone(state),
          lastLinkId: linkId,
        })
      if (promotion.hostValues)
        hostNode.set(OPAQUE_WIDGETS_KEY, [...promotion.hostValues])
    })
    this.seq += 1
    return this.updateFrame(
      Y.encodeStateAsUpdate(this.doc, before),
      HOST_ACTOR,
      [],
    )
  }

  removeTrailingPromotion({
    definitionId,
    hostId,
    backingNodeId,
    linkId,
  }: {
    definitionId: string
    hostId: number
    backingNodeId: number
    linkId: number
  }): HostFrame {
    const before = Y.encodeStateVector(this.doc)
    const def = this.doc.getMap<Y.Map<unknown>>('definitions').get(definitionId)
    const links = def?.get('links')
    const order = def?.get('link_order')
    const inputs = def?.get('inputs')
    const nodes = def?.get('nodes')
    const slots =
      nodes instanceof Y.Map
        ? nodes.get(String(backingNodeId))?.get('inputs')
        : undefined
    const host = nodesMap(this.doc).get(String(hostId))
    const outer = host?.get('inputs')
    const values = host?.get(OPAQUE_WIDGETS_KEY)
    if (
      !def ||
      !host ||
      !(links instanceof Y.Map) ||
      !Array.isArray(inputs) ||
      inputs.at(-1)?.linkIds?.[0] !== linkId ||
      !(slots instanceof Y.Array) ||
      slots.get(slots.length - 1)?.get('link') !== linkId ||
      !(outer instanceof Y.Array) ||
      !Array.isArray(values)
    )
      throw new Error('Expected the last promotion on both nodes')
    this.doc.transact(() => {
      def.set('inputs', inputs.slice(0, -1))
      links.delete(String(linkId))
      if (Array.isArray(order))
        def.set(
          'link_order',
          order.filter((id) => String(id) !== String(linkId)),
        )
      slots.delete(slots.length - 1)
      outer.delete(outer.length - 1)
      host.set(OPAQUE_WIDGETS_KEY, values.slice(0, -1))
    })
    this.seq++
    return this.updateFrame(
      Y.encodeStateAsUpdate(this.doc, before),
      HOST_ACTOR,
      [],
    )
  }

  /**
   * A writer frame that adds an interior node to an already-live definition
   * and promotes one of its widget inputs in the same transaction: the
   * `add_node` op, the appended declaration, its boundary link and the host's
   * input and values. The promoted target does not exist on the canvas before
   * this frame. https://github.com/Comfy-Org/ComfyUI_frontend/pull/26126#discussion_r5065927761
   */
  addAndPromoteInterior(promotion: {
    definitionId: string
    hostId: number
    input: { id: string; name: string; type: string }
    linkId: number
    node: {
      id: number
      type: string
      pos: [number, number]
      inputs: { name: string; type: string; widget?: { name: string } }[]
      widgets_values: unknown[]
    }
    hostValues: unknown[]
  }): HostFrame {
    const { definitionId, hostId, input, linkId, node } = promotion
    const targetSlot = node.inputs.findIndex(({ name }) => name === input.name)
    if (targetSlot < 0)
      throw new Error(`Interior ${node.type} has no ${input.name} input`)
    const before = Y.encodeStateVector(this.doc)
    const definition = this.doc
      .getMap<Y.Map<unknown>>('definitions')
      .get(definitionId)
    const links = definition?.get('links')
    const hostNode = nodesMap(this.doc).get(String(hostId))
    const declared = definition?.get('inputs')
    if (
      !definition ||
      !(links instanceof Y.Map) ||
      !hostNode ||
      !Array.isArray(declared)
    )
      throw new Error(`Host definition ${definitionId} cannot promote`)
    const ops = this.mint([
      {
        op: 'add_node',
        path: [String(hostId)],
        node_id: node.id,
        class_type: node.type,
        pos: node.pos,
        node: {
          ...node,
          inputs: node.inputs.map((slot) => ({ ...slot, link: null })),
          outputs: [],
        },
      } as unknown as RecordedGraphOperation,
    ])
    const slotArray = (owner: Y.Map<unknown> | undefined) => {
      const slots = owner?.get('inputs')
      if (!(slots instanceof Y.Array))
        throw new Error('Host node inputs are not stored as an array')
      return slots
    }
    this.doc.transact(() => {
      const result = applyOps(this.doc, ops, this.catalog)
      const rejected = result.outcomes.filter((o) => o.outcome !== 'applied')
      if (rejected.length > 0)
        throw new Error(`add_node did not apply: ${JSON.stringify(rejected)}`)
      definition.set('inputs', [
        ...structuredClone(declared),
        { ...input, label: input.name, linkIds: [linkId] },
      ])
      links.set(String(linkId), {
        id: linkId,
        origin_id: -10,
        origin_slot: declared.length,
        target_id: node.id,
        target_slot: targetSlot,
        type: input.type,
      })
      const order = definition.get('link_order')
      if (Array.isArray(order))
        definition.set('link_order', [...order, String(linkId)])
      const interiors = definition.get('nodes')
      const added =
        interiors instanceof Y.Map ? interiors.get(String(node.id)) : undefined
      const target = slotArray(added instanceof Y.Map ? added : undefined).get(
        targetSlot,
      )
      if (!(target instanceof Y.Map))
        throw new Error('Added interior input is not stored as a map')
      target.set('link', linkId)
      const slot = new Y.Map<unknown>()
      slot.set('name', input.name)
      slot.set('type', input.type)
      slot.set('widget', { name: input.name })
      slot.set('link', null)
      slotArray(hostNode).push([slot])
      const state = definition.get('state')
      if (typeof state === 'object' && state !== null)
        definition.set('state', {
          ...structuredClone(state),
          lastLinkId: linkId,
          lastNodeId: Math.max(
            node.id,
            (state as { lastNodeId?: number }).lastNodeId ?? 0,
          ),
        })
      hostNode.set(OPAQUE_WIDGETS_KEY, [...promotion.hostValues])
    })
    this.seq += 1
    return this.updateFrame(
      Y.encodeStateAsUpdate(this.doc, before),
      HOST_ACTOR,
      ops.map((op) => op.op_id),
    )
  }

  /** Moves the same node ID from a subgraph to the root and connects its link in one frame. */
  transferInteriorNodeToRoot(
    definitionId: string,
    nodeId: number,
    moved: WorkflowJSON,
    link: HostLinkTuple,
  ): HostFrame {
    const before = Y.encodeStateVector(this.doc)
    const minted = mint(moved, this.catalog)
    const rootNode = nodesMap(minted).get(String(nodeId))
    const interior = this.doc
      .getMap<Y.Map<unknown>>('definitions')
      .get(definitionId)
    const interiorNodes = interior?.get('nodes')
    if (!(rootNode instanceof Y.Map) || !(interiorNodes instanceof Y.Map))
      throw new Error(`Host node ${String(nodeId)} cannot be transferred`)
    this.doc.transact(() => {
      interiorNodes.delete(String(nodeId))
      nodesMap(this.doc).set(String(nodeId), rootNode.clone())
      const tuple = new Y.Array<unknown>()
      tuple.push(link)
      linksMap(this.doc).set(String(link[0]), tuple)
    })
    this.seq += 1
    return this.updateFrame(
      Y.encodeStateAsUpdate(this.doc, before),
      HOST_ACTOR,
      [],
    )
  }

  /**
   * A peer's deletion of interior link `linkId` from definition
   * `definitionId`, as the host stores it. The multiplayer `disconnect` op
   * addresses root links only, so the fixture writes the deletion directly.
   */
  deleteInteriorLink(definitionId: string, linkId: number): HostFrame {
    const before = Y.encodeStateVector(this.doc)
    const links = this.doc
      .getMap<Y.Map<unknown>>('definitions')
      .get(definitionId)
      ?.get('links')
    if (!(links instanceof Y.Map) || !links.has(String(linkId)))
      throw new Error(
        `Host definition ${definitionId} has no interior link ${linkId}`,
      )
    links.delete(String(linkId))
    this.seq += 1
    return this.updateFrame(
      Y.encodeStateAsUpdate(this.doc, before),
      HOST_ACTOR,
      [],
    )
  }

  /**
   * A peer's deletion of interior node `nodeId` from definition
   * `definitionId`, as the host stores it. `delete_node` addresses root
   * nodes only, so the fixture writes the deletion directly.
   */
  deleteInteriorNode(definitionId: string, nodeId: number): HostFrame {
    const before = Y.encodeStateVector(this.doc)
    const nodes = this.doc
      .getMap<Y.Map<unknown>>('definitions')
      .get(definitionId)
      ?.get('nodes')
    if (!(nodes instanceof Y.Map) || !nodes.has(String(nodeId)))
      throw new Error(
        `Host definition ${definitionId} has no interior node ${nodeId}`,
      )
    nodes.delete(String(nodeId))
    this.seq += 1
    return this.updateFrame(
      Y.encodeStateAsUpdate(this.doc, before),
      HOST_ACTOR,
      [],
    )
  }

  replaceLink(link: HostLinkTuple): HostFrame {
    const before = Y.encodeStateVector(this.doc)
    const replacement = new Y.Array<unknown>()
    replacement.push(link)
    linksMap(this.doc).set(String(link[0]), replacement)
    this.seq += 1
    return this.updateFrame(
      Y.encodeStateAsUpdate(this.doc, before),
      HOST_ACTOR,
      [],
    )
  }

  setInteriorLink(
    definitionId: string,
    link: {
      id: number
      origin_id: number
      origin_slot: number
      target_id: number
      target_slot: number
      type: string
    },
  ): HostFrame {
    const before = Y.encodeStateVector(this.doc)
    const links = this.doc
      .getMap<Y.Map<unknown>>('definitions')
      .get(definitionId)
      ?.get('links')
    if (!(links instanceof Y.Map))
      throw new Error(`Host definition ${definitionId} has no links`)
    this.doc.transact(() => {
      const entry = new Y.Map<unknown>()
      links.set(String(link.id), entry)
      for (const [key, value] of Object.entries(link)) entry.set(key, value)
    })
    this.seq += 1
    return this.updateFrame(
      Y.encodeStateAsUpdate(this.doc, before),
      HOST_ACTOR,
      [],
    )
  }

  setDefinitionField(
    definitionId: string,
    key: string,
    value: unknown,
  ): HostFrame {
    const before = Y.encodeStateVector(this.doc)
    const definition = this.doc
      .getMap<Y.Map<unknown>>('definitions')
      .get(definitionId)
    if (!(definition instanceof Y.Map))
      throw new Error(`Host has no definition ${definitionId}`)
    this.doc.transact(() => {
      if (value === undefined) definition.delete(key)
      else definition.set(key, value)
    })
    this.seq += 1
    return this.updateFrame(
      Y.encodeStateAsUpdate(this.doc, before),
      HOST_ACTOR,
      [],
    )
  }

  link(id: number): unknown {
    const link = linksMap(this.doc).get(String(id))
    return link instanceof Y.Array ? link.toJSON() : link
  }

  /** Test-only frame for widget keys `set_widget` rejects, such as `_extra_N`. */
  setDocumentWidget(nodeId: number, name: string, value: unknown): HostFrame {
    const before = Y.encodeStateVector(this.doc)
    const widgets = nodesMap(this.doc).get(String(nodeId))?.get('widgets')
    if (!(widgets instanceof Y.Map)) {
      throw new Error(`Host node ${String(nodeId)} has no named widget map`)
    }
    widgets.set(name, value)
    this.seq += 1
    return this.updateFrame(
      Y.encodeStateAsUpdate(this.doc, before),
      HOST_ACTOR,
      [],
    )
  }

  setDocumentNodeProperties(
    nodeId: number,
    properties: Record<string, unknown>,
  ): HostFrame {
    const before = Y.encodeStateVector(this.doc)
    const node = nodesMap(this.doc).get(String(nodeId))
    if (!(node instanceof Y.Map)) {
      throw new Error(`Host node ${String(nodeId)} does not exist`)
    }
    node.set('properties', properties)
    this.seq += 1
    return this.updateFrame(
      Y.encodeStateAsUpdate(this.doc, before),
      HOST_ACTOR,
      [],
    )
  }

  /** Test-only replacement preserving the caller's named-widget key order. */
  replaceDocumentWidgets(
    nodeId: number,
    entries: readonly (readonly [string, unknown])[],
  ): HostFrame {
    const before = Y.encodeStateVector(this.doc)
    const node = nodesMap(this.doc).get(String(nodeId))
    if (!(node instanceof Y.Map)) {
      throw new Error(`Host node ${String(nodeId)} does not exist`)
    }
    const widgets = new Y.Map<unknown>()
    for (const [name, value] of entries) widgets.set(name, value)
    node.set('widgets', widgets)
    this.seq += 1
    return this.updateFrame(
      Y.encodeStateAsUpdate(this.doc, before),
      HOST_ACTOR,
      [],
    )
  }

  replaceOpaqueWidgetValues(
    nodeId: number,
    values: readonly unknown[],
  ): HostFrame {
    const before = Y.encodeStateVector(this.doc)
    const node = nodesMap(this.doc).get(String(nodeId))
    if (!(node instanceof Y.Map)) {
      throw new Error(`Host node ${String(nodeId)} does not exist`)
    }
    if (!Array.isArray(node.get(OPAQUE_WIDGETS_KEY))) {
      throw new Error(`Host node ${String(nodeId)} has no opaque widget values`)
    }
    node.set(OPAQUE_WIDGETS_KEY, [...values])
    this.seq += 1
    return this.updateFrame(
      Y.encodeStateAsUpdate(this.doc, before),
      HOST_ACTOR,
      [],
    )
  }

  /** Delivers an earlier frame's update bytes again at the next seq. */
  redeliver(frame: HostFrame): HostFrame {
    const { update_b64, actor, op_ids } = frame.data as DocUpdateData
    this.seq += 1
    return this.updateFrame(
      fromBase64(update_b64),
      actor ?? HOST_ACTOR,
      op_ids ?? [],
    )
  }

  /** Runs `steps` as one host step: a single `doc_update` at the next seq. */
  coalesce<T>(steps: () => T): { value: T; update: HostFrame } {
    const before = Y.encodeStateVector(this.doc)
    const seq = this.seq
    const value = steps()
    this.seq = seq + 1
    const update = this.updateFrame(
      Y.encodeStateAsUpdate(this.doc, before),
      HOST_ACTOR,
      [],
    )
    return { value, update }
  }

  applyWire(ops: WireOpEnvelope[]): WireApplyResult {
    const before = Y.encodeStateVector(this.doc)
    const seen = new Set(
      ops.filter((op) => hasAppliedOp(this.doc, op.op_id)).map((o) => o.op_id),
    )
    const { outcomes } = applyOps(this.doc, ops as Op[], this.catalog)
    const applied: string[] = []
    const skipped: string[] = []
    const lwwDropped: string[] = []
    for (const outcome of outcomes) {
      if (outcome.outcome === 'rejected') continue
      if (seen.has(outcome.op_id)) {
        skipped.push(outcome.op_id)
      } else if (outcome.outcome === 'lww-dropped') {
        skipped.push(outcome.op_id)
        lwwDropped.push(outcome.op_id)
        seen.add(outcome.op_id)
      } else {
        applied.push(outcome.op_id)
        seen.add(outcome.op_id)
      }
    }
    const rejected = outcomes.find(isRejected)
    const consumed = applied.length + lwwDropped.length > 0
    if (consumed) this.seq += 1
    const result: HostFrame = {
      type: 'doc_ops_result',
      data: {
        v: DOC_PROTOCOL_VERSION,
        workflow_id: this.workflowId,
        ok: rejected === undefined,
        seq: this.seq,
        lineage_seq: this.lineageSeq,
        applied,
        skipped,
        ...(lwwDropped.length > 0 && { lww_dropped: lwwDropped }),
        ...(rejected && {
          failed: {
            index: outcomes.indexOf(rejected),
            op_id: rejected.op_id,
            code: rejected.reason.code,
            message: rejected.reason.message,
          },
        }),
      },
    }
    const update = consumed
      ? this.updateFrame(
          Y.encodeStateAsUpdate(this.doc, before),
          advisoryActor(ops[0]),
          applied,
        )
      : null
    return { result, update, outcomes }
  }

  private updateFrame(
    update: Uint8Array,
    actor: string,
    opIds: string[],
  ): HostFrame {
    return {
      type: 'doc_update',
      data: {
        v: DOC_PROTOCOL_VERSION,
        workflow_id: this.workflowId,
        seq: this.seq,
        lineage_seq: this.lineageSeq,
        update_b64: toBase64(update),
        actor,
        op_ids: opIds,
      } satisfies DocUpdateData,
    }
  }
}
