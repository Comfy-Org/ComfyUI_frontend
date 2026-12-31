import {
  compareStampKeys,
  linksMap,
  nodesMap,
  OPAQUE_WIDGETS_KEY,
  readStamps,
  WIDGET_FORM_KEY,
} from '@comfyorg/comfy-multi-player'
import type { StampKey } from '@comfyorg/comfy-multi-player'
import type { INodeFlags } from '@comfyorg/graph-model/interfaces'
import type { LinkId } from '@comfyorg/graph-model/linkId'
import { parseLinkId, toLinkId } from '@comfyorg/graph-model/linkId'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { toNodeId, UNASSIGNED_NODE_ID } from '@comfyorg/graph-model/nodeId'
import type {
  ExportedSubgraph,
  ISerialisableNodeInput,
  ISerialisableNodeOutput,
  ISerialisedGroup,
  ISerialisedNode,
} from '@comfyorg/graph-model/serialisation'
import type { INodeInputSlot } from '@comfyorg/graph-model/slots'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import { isWidgetValue } from '@comfyorg/graph-model/widgets'
import type { WidgetValue } from '@comfyorg/graph-model/widgetValue'
import { zComfyNode, zGroup } from '@comfyorg/graph-model/workflowSchema'
import type { ComfyInputsSpec } from '@comfyorg/object-info-parser'
import {
  zDynamicComboOption,
  zDynamicComboSpecV2,
} from '@comfyorg/object-info-parser'
import { transformInputSpecV1ToV2 } from '@comfyorg/object-info-parser/migration'
import type { InputSpec as InputSpecV2 } from '@comfyorg/object-info-parser/schemas/nodeDefSchemaV2'
import type {
  Bounds as PlacementRect,
  ReadOnlyRect,
  Rect,
} from '@comfyorg/shared-frontend-utils/geometry'
import { reportError } from '@comfyorg/telemetry/reportError'
import { isEqual, isPlainObject, omit } from 'es-toolkit'
import * as Y from 'yjs'
import { z } from 'zod'

import { inputSpecTree } from '@/core/graph/nodeDef/inputSpecInterpreter'
import { isValueControlMode } from '@/core/graph/widgets/controlWidget'
import {
  bindDocumentInputs,
  ensureDocumentInputBinding,
  isNumberedBlankGrow,
  findLiveInputSlot,
  liveOutputSlot,
  placeholderInputSlot,
  resolveLiveInputSlot,
} from '@/core/graph/widgets/documentSlots'
import type { DocumentSlotNames } from '@/core/graph/widgets/documentSlots'
import {
  applyRemoteDynamicGroupRowCount,
  dynamicGroupRowAllocationBound,
  isDynamicGroupController,
  reachesDynamicGroupRowCount,
  reportRemoteDynamicGroupRowMismatch,
} from '@/core/graph/widgets/dynamicGroupDiagnostics'
import { isValueControlWidget } from '@/core/graph/widgets/valueControl'
import {
  SUBGRAPH_INPUT_ID,
  SUBGRAPH_OUTPUT_ID,
} from '@/lib/litegraph/src/constants'
import { withGraphIntentSource } from '@/lib/litegraph/src/graphIntents'
import { LGraphCanvas } from '@/lib/litegraph/src/LGraphCanvas'
import { detachSerializedLinks } from '@/lib/litegraph/src/linkDeduplication'
import {
  LGraphGroup,
  LGraphNode,
  LiteGraph,
} from '@/lib/litegraph/src/litegraph'
import type { LGraph, LLink, Subgraph } from '@/lib/litegraph/src/litegraph'
import { containsCenter } from '@/lib/litegraph/src/measure'
import {
  nodeDefinition,
  prepareNodeConstruction,
} from '@/lib/litegraph/src/nodeConstruction'
import type { NodeConstructionResult } from '@/lib/litegraph/src/nodeConstruction'
import { HIDDEN_INPUTS_PROPERTY } from '@/lib/litegraph/src/subgraph/hiddenInputsProperty'
import { topologicalSortSubgraphs } from '@/lib/litegraph/src/subgraph/subgraphDeduplication'
import { BaseWidget } from '@/lib/litegraph/src/widgets/BaseWidget'
import { withNodeAddSource } from '@/platform/telemetry/nodeAdded/nodeAddSource'

import {
  isLiveAgentTurnWrite,
  withLiveAgentTurnWrites,
} from './agentRemoteProvenance'
import {
  allSubgraphDefinitions,
  declaredInputNames,
  definitionIoNames,
  readBoundaryDeclarations,
  readDocInteriorHostPromotedNames,
  resolveBoundaryInput,
  readDocPromotedWidgets,
  readRemovedSubgraphInteriors,
  readSubgraphDefinitions,
  readSubgraphInteriorLinkItems,
  readSubgraphInteriorLinks,
  readSubgraphInteriorNodes,
  readSubgraphInteriorSlotNames,
  readSubgraphInteriorTypes,
  readSubgraphInteriorWidgets,
  removedKeys,
  unbackedInputNames,
  uniqueUnbackedNames,
} from './agentSubgraphDefinitions'
import type {
  DocItemId,
  BoundaryDeclarations,
  DocPromotedWidgets,
  InteriorLink,
  InteriorSlotNames,
  RemovedInteriors,
} from './agentSubgraphDefinitions'
import {
  MAX_SEPARATED_BATCH,
  placementOffset,
  separateBatch,
} from './batchPlacement'
import type { DeleteSet } from './followerDoc'
import type { InteriorAddress } from './localWidgetWrites'
import { omitDocumentBookkeeping } from './omitDocumentBookkeeping'
import { promotedHostInputs } from './promotedHostInputs'
import { isReplicatedValueWidget } from './replicatedValueWidget'

export type NodeChange = 'add' | 'update' | 'delete'

/**
 * What one delivered document frame touched, as collected from Y observers.
 * Ids are document keys (strings); the applier resolves them against the live
 * graph.
 */

type InteriorChanges = ReadonlyMap<
  string,
  ReadonlyMap<string, ReadonlySet<string> | 'all'>
>

export interface FrameChanges {
  nodes: ReadonlyMap<string, NodeChange>
  /** Widget names edited per node, or `'all'` when the storage was replaced. */
  widgets: ReadonlyMap<string, ReadonlySet<string> | 'all'>
  /** Synced node-map keys edited per node. */
  resyncNodes: ReadonlyMap<string, ReadonlySet<string>>
  links: ReadonlySet<string>

  interiors?: InteriorChanges

  interiorDefinitions?: ReadonlySet<string>

  definitionNames?: ReadonlySet<string>

  /** Interior node ids each definition's document `nodes` map deleted. */
  interiorDeletes?: ReadonlyMap<string, ReadonlySet<string>>

  /** The last document type of each deleted interior node, where known. */
  interiorDeletedTypes?: ReadonlyMap<
    string,
    ReadonlyMap<string, string | undefined>
  >

  /** The last document links of each deleted interior node, where known. */
  interiorDeletedLinks?: ReadonlyMap<
    string,
    ReadonlyMap<string, readonly InteriorLink[]>
  >

  /** Interior node ids each definition's document `nodes` map gained. */
  interiorAdds?: ReadonlyMap<string, ReadonlySet<string>>

  /** Interior link keys each definition's document `links` map gained. */
  interiorLinkAdds?: ReadonlyMap<string, ReadonlySet<string>>

  /**
   * Stamped interior node ids of a newly delivered definition. A subset of
   * `interiorAdds` that the canvas may already hold (a saved canvas reopened).
   */
  interiorRecoveredAdds?: ReadonlyMap<string, ReadonlySet<string>>

  /** Stamped interior link keys of a newly delivered definition; a subset of `interiorLinkAdds`. */
  interiorRecoveredLinkAdds?: ReadonlyMap<string, ReadonlySet<string>>

  /** Interior link keys to drop from the canvas unless the document holds them on the same nodes. */
  interiorLinkDeletes?: ReadonlyMap<string, ReadonlySet<string>>

  /**
   * The document record of each link in `interiorLinkDeletes` that a
   * definition replacement dropped, as it stood before the replacement.
   */
  interiorLinkDeleteRecords?: ReadonlyMap<
    string,
    ReadonlyMap<string, InteriorLink>
  >

  /** Live interior node ids to drop when no document node is paired to them. */
  interiorUnpairedDeletes?: ReadonlyMap<string, ReadonlySet<string>>

  /** Root group ids that `meta.groups` gained or lost. */
  groups?: ReadonlySet<string>
}

export interface RemoteApplyContext {
  actor: string
  opIds: readonly string[]
  liveAgentTurn?: boolean
  /** The subscribe's one-time catch-up frame: the document as stored. */
  catchUp?: boolean
  storedBeforeAck?: boolean
  /** Puts back what a refused local batch displaced, including a proven bypassed node. */
  rollback?: boolean
}

function isStoredStateFrame(context: RemoteApplyContext): boolean {
  return context.catchUp === true || context.storedBeforeAck === true
}

export interface LiveGraphApplierDeps {
  getGraph(): LGraph | null
  getCanvas?(): LGraphCanvas | null | undefined
  /** Scopes layout provenance to the remote actor while `fn` writes. */
  withRemoteActor?<T>(actor: string, fn: () => T): T
  viewportBounds?(): PlacementRect | null
  /**
   * True when a local write to the widget register is still in flight and
   * `docValue` is not it; the frame's value is then left unapplied so the
   * register is not rewound under the edit.
   */
  holdsLocalWrite?(nodeId: string, widget: string, docValue: unknown): boolean
  holdsLocalInteriorWrite?(
    node: LGraphNode,
    widget: string,
    docValue: unknown,
  ): boolean
  /**
   * True while a local write to root node field `field` (such as its title)
   * has not reached the document yet and `docValue` is not that write.
   */
  holdsLocalField?(nodeId: string, field: string, docValue: unknown): boolean
  /**
   * Called after a remote delete removed the interior node at `address`, so
   * its in-flight edits do not hold a later node built under the same live id.
   */
  releaseLocalInteriorWrites?(address: InteriorAddress): void
  /**
   * True while a local link edit on this input has not reached the document
   * yet; a document link into the input is then left unapplied so the edit
   * the user sees is not replaced before it is sent.
   */
  holdsLocalLink?(input: HeldLinkInput): boolean
}

export interface HeldLinkInput {
  graphId: string
  nodeId: string
  inputName: string
  /** The live index, which tells apart inputs that share the empty name. */
  inputSlot: number
  linkId: number
}

export interface ApplyResult {
  createdNodeIds: NodeId[]
  failureCount: number
  failureKinds: Readonly<Record<string, number>>
  /** Interior link keys per definition the frame finished; a retry skips them. */
  settledInteriorLinks: ReadonlyMap<string, ReadonlySet<string>>
  /**
   * The frame's interior additions once recovery decided which of its
   * recovered keys the canvas already held. A retry replays these instead of
   * the recovered keys, so what a failed attempt built is never read back as
   * saved-canvas history.
   */
  recoveredAdditions?: RecoveredAdditions
  /**
   * The root entities a `replace` frame set out to remove on its first
   * attempt. A retry removes only these, so nothing the canvas gained after
   * that attempt is swept as absent from the document.
   */
  replacementRemovals?: ReplacementRemovals
}

/** Root entities a replacement removes, captured on its first attempt. */
interface ReplacementRemovals {
  nodes: readonly LGraphNode[]
  links: readonly LLink[]
  groups: readonly LGraphGroup[]
}

/** A frame's interior additions after recovered keys were decided. */
type RecoveredAdditions = Pick<
  FrameChanges,
  'interiorAdds' | 'interiorLinkAdds'
>

interface FrameFailures {
  builtInteriors?: Map<string, Map<string, NodeId>>
  count: number
  kinds: Map<string, number>
  settledInteriorLinks: Map<string, Set<string>>
  recoveredAdditions?: RecoveredAdditions
  replacementRemovals?: ReplacementRemovals
}

/**
 * `merge` applies one frame's changes on top of the live graph. `replace`
 * applies the first frame of a new document lineage: the document is the
 * whole graph, so live nodes and links it does not hold are removed.
 */
export type ApplyMode = 'merge' | 'replace'

/**
 * Node-map keys mirrored onto a live node when the document edits them.
 * Structural keys (`inputs`, `outputs`, `pos`, `size`, widget storage) are
 * excluded: slots follow links, layout stays local.
 */
export const SYNCED_NODE_FIELDS: ReadonlySet<string> = new Set([
  'title',
  'mode',
  'flags',
  'properties',
  'color',
  'bgcolor',
  'boxcolor',
  'shape',
  'showAdvanced',
])

const SYNCED_APPEARANCE_FIELDS = [
  'color',
  'bgcolor',
  'boxcolor',
  'shape',
  'showAdvanced',
] as const

const AGENT_APPLY_TAGS = { subsystem: 'agent-crdt', layer: 'graph-api' }

/** Failure kind of a remote delete the graph refused to carry out. */
export const REFUSED_NODE_DELETE = 'agent_node_delete_refused'

type DocNode = {
  id: string
  type: string
  serialised: ISerialisedNode
  modeUnreadable?: true
  /** Paths of user-workflow slots read with placeholder names. */
  unnamedSlots?: readonly string[]
} & (
  | {
      widgets: Record<string, unknown> | unknown[] | undefined
      widgetRecord?: never
    }
  | { widgets?: never; widgetRecord: Record<string, unknown> }
)

export interface DocLink {
  id: LinkId
  origin: string
  originSlot: number
  target: string
  targetSlot: number
}

interface ApplyWidgetOptions {
  documentWidgets?: DocNode['widgets']
  reportMissing?: boolean
}

function plain(value: unknown): unknown {
  if (value instanceof Y.Map || value instanceof Y.Array) return value.toJSON()
  return structuredClone(value)
}

/**
 * `flags.ghost` marks a node the user is still placing; the snapshot minted
 * while placement is live carries it, but the flag is local interaction
 * state, never document state.
 */
function syncedFlags(flags: INodeFlags | undefined): INodeFlags {
  const { ghost: _ghost, ...rest } = flags ?? {}
  return rest
}

/**
 * A slot type is a name, a numeric type id, or a combo's option list. The
 * option list can be empty (a forced combo input whose options are all
 * gone); the workflow loader accepts that, so the agent canvas does too.
 */
const zDocSlot = z
  .object({
    name: z.string(),
    type: z.union([z.string(), z.array(z.string()), z.number()]),
  })
  .passthrough()
const zWidgetRecord = z
  .record(z.string(), z.unknown())
  .refine((record) => !Object.hasOwn(record, 'length'), 'has a length key')
const zNodeProperty = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.object({}).passthrough(),
  z.array(z.unknown()),
  z.null(),
])

/**
 * The shape a document node must have before it can configure a live node.
 * Agent-minted nodes are sparse, so geometry and mode fall back to defaults;
 * slot and property shapes are enforced because `LGraphNode.configure` maps
 * over them without checking. Slot link references are not validated because
 * `detachSerializedLinks` discards them; links come from the links map.
 * Widget values live in the node's `widgets` map, never in `widgets_values`.
 */
const zDocNodeFields = zComfyNode
  .partial({ pos: true, size: true, flags: true, order: true, mode: true })
  .omit({ widgets_values: true })
  .extend({
    id: z.string(),
    type: z.string().min(1),
    title: z.string().optional(),
    inputs: z.array(zDocSlot).optional(),
    outputs: z.array(zDocSlot).optional(),
    properties: z.record(z.string(), zNodeProperty.optional()).optional(),
    [OPAQUE_WIDGETS_KEY]: zWidgetRecord.optional(),
  })

const zDocGroup = zGroup.extend({ id: z.unknown().optional() })

/**
 * The `meta.groups` records that configure a canvas group, keyed by id; a
 * record without a usable id is keyed by a hash of its content.
 */
export function readDocGroups(groups: unknown): Map<string, ISerialisedGroup> {
  const parsed = new Map<string, ISerialisedGroup>()
  if (!Array.isArray(groups)) return parsed
  for (const record of groups) {
    const group = zDocGroup.safeParse(structuredClone(record))
    if (!group.success) continue
    const id = isGroupId(group.data.id)
      ? group.data.id
      : contentGroupId(group.data)
    parsed.set(String(id), { ...group.data, id })
  }
  return parsed
}

function isGroupId(id: unknown): id is number {
  return typeof id === 'number' && Number.isSafeInteger(id) && id > 0
}

function contentGroupId(record: Record<string, unknown>): number {
  const json = canonicalJson(record)
  let h1 = 0xdeadbeef
  let h2 = 0x41c6ce57
  for (let i = 0; i < json.length; i++) {
    const code = json.charCodeAt(i)
    h1 = Math.imul(h1 ^ code, 2654435761)
    h2 = Math.imul(h2 ^ code, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507)
  h1 ^= Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507)
  h2 ^= Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return 4294967296 * (2097151 & h2) + (h1 >>> 0) + 1
}

function canonicalJson(value: unknown): string {
  if (typeof value === 'bigint') return `${value}n`
  if (value === undefined) return 'null'
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value)
      .filter(([, item]) => item !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonicalJson(item)}`)
    return `{${entries.join(',')}}`
  }
  return JSON.stringify(value)
}

/**
 * Only the actor's kind is reported: the segments after it in
 * `agent:<thread>:<turn>` and `human:<user>:<tab>` identify a user.
 */
type ActorKind = 'agent' | 'human' | 'unknown'
type NodeProducer =
  | { origin: 'operation'; actorKind: ActorKind; opId: string; version: number }
  | { origin: 'unstamped' | 'unreadable' }

interface MalformedDocNode {
  malformed: string
  discriminate(): {
    classType?: string
    valueShapes: string
    absentKeyParents: string
    producer: NodeProducer
  }
}

const MAX_SHAPED_ELEMENTS = 16
const MAX_SHAPED_PARENTS = 4
const MAX_DIAGNOSTIC_CHARS = 1024
const MAX_REPORTED_OP_IDS = 4
const OMISSION_MARKER_CHARS = 8
const MAX_DIAGNOSTIC_LIST_CHARS = 320

interface DiagnosticString {
  path: readonly (string | number)[]
  value: string
}

function elementShape(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  return typeof value
}

function valueShape(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) {
    const shaped = value.slice(0, MAX_SHAPED_ELEMENTS).map(elementShape)
    const omitted = value.length - shaped.length
    if (omitted > 0) shaped.push(`+${omitted}`)
    return `array:${value.length}[${shaped.join(',')}]`
  }
  if (typeof value === 'object') return `object:${Object.keys(value).length}`
  return typeof value
}

function diagnosticWidgetNames(widgets: readonly IBaseWidget[]): string[] {
  return diagnosticList(widgets, (widget) => widget.name)
}

function diagnosticList<T>(
  values: readonly T[],
  describe: (value: T) => string,
): string[] {
  const names: string[] = []
  let usedChars = 0
  for (const value of values.slice(0, MAX_SHAPED_ELEMENTS)) {
    const name = describe(value)
    if (usedChars + name.length > MAX_DIAGNOSTIC_LIST_CHARS) break
    names.push(name)
    usedChars += name.length
  }
  const omitted = values.length - names.length
  if (omitted > 0) names.push(`+${omitted}`)
  return names
}

function diagnosticStrings(
  value: unknown,
  path: readonly (string | number)[] = [],
): DiagnosticString[] {
  if (typeof value === 'string') return [{ path, value }]
  if (Array.isArray(value)) {
    return value.flatMap((entry, index) =>
      diagnosticStrings(entry, [...path, index]),
    )
  }
  if (!isPlainObject(value)) return []
  return Object.entries(value).flatMap(([key, entry]) =>
    diagnosticStrings(entry, [...path, key]),
  )
}

function diagnosticPath(path: readonly (string | number)[]): string {
  return JSON.stringify(path)
}

function replaceDiagnosticValue(
  value: unknown,
  path: readonly (string | number)[],
  replacements: ReadonlyMap<string, string>,
): unknown {
  if (typeof value === 'string') {
    return replacements.get(diagnosticPath(path)) ?? value
  }
  if (Array.isArray(value)) {
    return value.map((entry, index) =>
      replaceDiagnosticValue(entry, [...path, index], replacements),
    )
  }
  if (!isPlainObject(value)) return value
  return Object.fromEntries(
    Object.entries(value).map(([key, entry]) => [
      key,
      replaceDiagnosticValue(entry, [...path, key], replacements),
    ]),
  )
}

function replaceDiagnosticStrings(
  context: Record<string, unknown>,
  replacements: ReadonlyMap<string, string>,
): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(context).map(([key, value]) => [
      key,
      replaceDiagnosticValue(value, [key], replacements),
    ]),
  )
}

function boundedContext(
  context: Record<string, unknown>,
): Record<string, unknown> {
  const shortestFirst = diagnosticStrings(context).sort(
    (left, right) => left.value.length - right.value.length,
  )
  let remaining = MAX_DIAGNOSTIC_CHARS
  const truncated = new Map<string, string>()
  for (const { path, value } of shortestFirst) {
    if (value.length <= remaining) {
      remaining -= value.length
      continue
    }
    const kept = value.slice(0, Math.max(0, remaining - OMISSION_MARKER_CHARS))
    truncated.set(
      diagnosticPath(path),
      kept === '' ? '' : `${kept}+${value.length - kept.length}`,
    )
    remaining = 0
  }
  if (truncated.size === 0) return context
  return replaceDiagnosticStrings(context, truncated)
}

/** `absent` when the path's own key is missing, so it is not read as `undefined`. */
function shapeAtPath(root: unknown, path: readonly PropertyKey[]): string {
  let cursor: unknown = root
  for (const [depth, key] of path.entries()) {
    if (cursor === null || typeof cursor !== 'object') return 'unreachable'
    if (!Object.hasOwn(cursor, key))
      return depth === path.length - 1 ? 'absent' : 'unreachable'
    cursor = Reflect.get(cursor, key)
  }
  return valueShape(cursor)
}

function issueShapes(fields: unknown, error: z.ZodError): string {
  return error.issues
    .map(
      (issue) =>
        `${issue.path.join('.')} ${issue.code} ${shapeAtPath(fields, issue.path)}`,
    )
    .join('; ')
}

const DIAGNOSTIC_SCHEMA_KEYS: ReadonlySet<string> = new Set([
  'bgcolor',
  'boundingRect',
  'color',
  'color_off',
  'color_on',
  'dir',
  'flags',
  'hasErrors',
  'id',
  'inputs',
  'label',
  'link',
  'links',
  'localized_name',
  'locked',
  'mode',
  'name',
  'nameLocked',
  'optional',
  'order',
  'outputs',
  'pos',
  'properties',
  'shape',
  'size',
  'slot_index',
  'title',
  'type',
  'widget',
  'widgets_values',
])

function keyShapes(value: object): string {
  const keys = Object.keys(value).sort()
  const known = keys.filter((key) => DIAGNOSTIC_SCHEMA_KEYS.has(key))
  const shaped = known
    .slice(0, MAX_SHAPED_ELEMENTS)
    .map((key) => `${key}:${valueShape(Reflect.get(value, key))}`)
  const omitted = known.length - shaped.length
  if (omitted > 0) shaped.push(`+${omitted}`)
  const unknown = keys.length - known.length
  if (unknown > 0) shaped.push(`other:${unknown}`)
  return `{${shaped.join(',')}}`
}

function absentKeyParentShapes(fields: unknown, error: z.ZodError): string {
  const parents = new Map<string, object>()
  for (const { path } of error.issues) {
    if (path.length === 0 || shapeAtPath(fields, path) !== 'absent') continue
    const parentPath = path.slice(0, -1)
    const parent = parentPath.reduce<unknown>(
      (cursor, key) => Reflect.get(Object(cursor), key),
      fields,
    )
    const label = parentPath.length === 0 ? '(node)' : parentPath.join('.')
    if (typeof parent === 'object' && parent !== null && !parents.has(label))
      parents.set(label, parent)
  }
  const shaped = [...parents.entries()]
    .slice(0, MAX_SHAPED_PARENTS)
    .map(([label, parent]) => `${label} ${keyShapes(parent)}`)
  const omitted = parents.size - shaped.length
  if (omitted > 0) shaped.push(`+${omitted}`)
  return shaped.join('; ')
}

function actorKind(actor: unknown): ActorKind {
  const kind = typeof actor === 'string' ? actor.split(':', 1)[0] : ''
  return kind === 'agent' || kind === 'human' ? kind : 'unknown'
}

const NON_IDENTIFYING_ACTORS: ReadonlySet<string> = new Set([
  'agent-remote',
  'agent-collected',
  'system:client-seed',
  'system:mint',
])

function diagnosticActor(actor: string): string {
  return NON_IDENTIFYING_ACTORS.has(actor) ? actor : actorKind(actor)
}

function diagnosticApplyContext(context: RemoteApplyContext) {
  const opIds = context.opIds.slice(0, MAX_REPORTED_OP_IDS)
  return boundedContext({
    actor: diagnosticActor(context.actor),
    opIds,
    omittedOpIdCount: context.opIds.length - opIds.length,
  })
}

function diagnosticNodeOwner(graph: LGraph, nodeId: NodeId) {
  const owner = [graph.rootGraph, ...graph.rootGraph.subgraphs.values()].find(
    (candidate) => candidate.getNodeById(nodeId) !== null,
  )
  if (owner === undefined) return { existingOwnerKind: 'unknown' }
  return {
    existingOwnerKind: owner === graph.rootGraph ? 'root' : 'subgraph',
    existingOwnerGraphId: owner.id,
  }
}

function nodeProducer(doc: Y.Doc, id: string): NodeProducer {
  let stamps: Readonly<Record<string, unknown>>
  try {
    stamps = readStamps(doc)
  } catch {
    return { origin: 'unreadable' }
  }
  const key = JSON.stringify(['node', id])
  if (!Object.hasOwn(stamps, key)) return { origin: 'unstamped' }
  const stamp = stamps[key]
  if (!Array.isArray(stamp)) return { origin: 'unreadable' }
  const [version, actor, opId]: unknown[] = stamp
  if (typeof version !== 'number' || typeof opId !== 'string')
    return { origin: 'unreadable' }
  return {
    origin: 'operation',
    actorKind: actorKind(actor),
    opId,
    version,
  }
}

function dropUnreadableMode(fields: Record<string, unknown>): boolean {
  if (!Object.hasOwn(fields, 'mode') || typeof fields.mode === 'number')
    return false
  delete fields.mode
  return true
}

const SLOT_LISTS = ['inputs', 'outputs'] as const
const PLACEHOLDER_SLOT_TYPE = '*'

function isUnnamedSlot(slot: unknown): slot is Record<string, unknown> {
  return isPlainObject(slot) && typeof slot.name !== 'string'
}

/**
 * Names the unnamed slots of a node no operation wrote, so it configures as
 * the workflow loader does instead of being skipped whole. Workflows with a
 * custom node that grows inputs on connect (cg-use-everywhere's Anything
 * Everywhere) or an extra input beyond the node's definition carry such slots;
 * the slot stays at its index so links still address the slots after it. A
 * slot an operation wrote without a name is a writer bug and stays malformed.
 */
function nameUnnamedWorkflowSlots(
  doc: Y.Doc,
  id: string,
  fields: Record<string, unknown>,
): string[] {
  const unnamed = SLOT_LISTS.flatMap((list) => {
    const slots = fields[list]
    if (!Array.isArray(slots)) return []
    return slots.flatMap((slot, index) =>
      isUnnamedSlot(slot) ? [`${list}.${index}`] : [],
    )
  })
  if (unnamed.length === 0 || nodeProducer(doc, id).origin !== 'unstamped')
    return []
  for (const list of SLOT_LISTS) {
    const slots = fields[list]
    if (!Array.isArray(slots)) continue
    fields[list] = slots.map((slot) =>
      isUnnamedSlot(slot)
        ? {
            ...slot,
            name: '',
            type: slot.type === undefined ? PLACEHOLDER_SLOT_TYPE : slot.type,
          }
        : slot,
    )
  }
  return unnamed
}

function readDocNode(
  doc: Y.Doc,
  id: string,
): DocNode | MalformedDocNode | null {
  const source = nodesMap(doc).get(id)
  if (!(source instanceof Y.Map)) return null

  const fields: Record<string, unknown> = { id }
  let widgets: DocNode['widgets']
  let record: unknown
  source.forEach((value, key) => {
    if (key === 'widgets' && value instanceof Y.Map) {
      widgets = value.toJSON()
    } else if (key === OPAQUE_WIDGETS_KEY) {
      const opaque = plain(value)
      if (Array.isArray(opaque)) widgets = opaque
      else if (isPlainObject(opaque)) record = opaque
    } else if (key !== 'id' && key !== WIDGET_FORM_KEY) {
      fields[key] = plain(value)
    }
  })
  if (widgets === undefined && record !== undefined)
    fields[OPAQUE_WIDGETS_KEY] = record
  const modeUnreadable = dropUnreadableMode(fields)
  const unnamedSlots = nameUnnamedWorkflowSlots(doc, id, fields)
  const parsed = zDocNodeFields.safeParse({
    ...omitDocumentBookkeeping(fields),
    [OPAQUE_WIDGETS_KEY]: fields[OPAQUE_WIDGETS_KEY],
  })
  if (!parsed.success) {
    const { error } = parsed
    return {
      malformed: error.issues
        .map((issue) => `${issue.path.join('.')} ${issue.message}`)
        .join('; '),
      discriminate() {
        return {
          classType: typeof fields.type === 'string' ? fields.type : undefined,
          valueShapes: issueShapes(fields, error),
          absentKeyParents: absentKeyParentShapes(fields, error),
          producer: nodeProducer(doc, id),
        }
      },
    }
  }
  const {
    pos = [0, 0],
    size = [0, 0],
    flags,
    order = 0,
    mode = 0,
    [OPAQUE_WIDGETS_KEY]: widgetRecord,
    ...rest
  } = parsed.data
  const serialized: ISerialisedNode = {
    ...rest,
    pos,
    size,
    flags: syncedFlags(flags),
    order,
    mode,
  }
  const node = {
    id,
    type: serialized.type,
    serialised: serialized,
    ...(modeUnreadable ? { modeUnreadable: true as const } : {}),
    ...(unnamedSlots.length > 0 ? { unnamedSlots } : {}),
  }
  return widgetRecord === undefined
    ? { ...node, widgets }
    : { ...node, widgetRecord }
}

/** The document link stored under `key`, or null when absent or malformed. */
export function readDocLink(doc: Y.Doc, key: string): DocLink | null {
  const raw = linksMap(doc).get(key)
  const tuple = raw instanceof Y.Array ? raw.toArray() : raw
  const id = parseLinkId(key)
  if (id === undefined || id < 0 || !isLinkTuple(tuple, id)) return null
  return {
    id,
    origin: String(tuple[1]),
    originSlot: Number(tuple[2]),
    target: String(tuple[3]),
    targetSlot: Number(tuple[4]),
  }
}

/** `[id, origin, originSlot, target, targetSlot, type]` with both endpoints present and integer slots. */
function isLinkTuple(tuple: unknown, id: LinkId): tuple is readonly unknown[] {
  if (!Array.isArray(tuple) || tuple.length < 5) return false
  const [tupleId, origin, originSlot, target, targetSlot] = tuple
  return (
    tupleId === id &&
    origin != null &&
    target != null &&
    Number.isInteger(Number(originSlot)) &&
    Number.isInteger(Number(targetSlot))
  )
}

export function readDocGrowId(
  doc: Y.Doc,
  nodeId: string,
  slot: number,
): string | undefined {
  const inputs = nodesMap(doc).get(nodeId)?.get('inputs')
  const entry: unknown =
    inputs instanceof Y.Array
      ? inputs.get(slot)
      : Array.isArray(inputs)
        ? inputs[slot]
        : undefined
  const id: unknown =
    entry instanceof Y.Map
      ? entry.get('grow_id')
      : typeof entry === 'object' && entry !== null && 'grow_id' in entry
        ? entry.grow_id
        : undefined
  return typeof id === 'number' || typeof id === 'string'
    ? String(id)
    : undefined
}

/**
 * A document node's slot names in document order (an unnamed slot record is
 * `undefined` at its position), or null when the document has no such node
 * or no slot list for it.
 */
export function readDocSlotNames(
  doc: Y.Doc,
  nodeId: string,
  kind: 'inputs' | 'outputs',
): readonly (string | undefined)[] | null {
  const slots = nodesMap(doc).get(nodeId)?.get(kind)
  const list: unknown = slots instanceof Y.Array ? slots.toJSON() : slots
  if (!Array.isArray(list)) return null
  return list.map((entry: unknown) => {
    const name =
      typeof entry === 'object' && entry !== null && 'name' in entry
        ? entry.name
        : undefined
    return typeof name === 'string' ? name : undefined
  })
}

/** The document's value for a node's named widget, or undefined when it holds none. */
/** A top-level document field of node `nodeId`, such as its title. */
export function readDocNodeField(
  doc: Y.Doc,
  nodeId: string,
  field: string,
): unknown {
  const node = nodesMap(doc).get(nodeId)
  return node instanceof Y.Map ? plain(node.get(field)) : undefined
}

export function readDocWidgetValue(
  doc: Y.Doc,
  nodeId: string,
  widget: string,
): unknown {
  const widgets = nodesMap(doc).get(nodeId)?.get('widgets')
  return widgets instanceof Y.Map ? plain(widgets.get(widget)) : undefined
}

export function docLinksIncident(doc: Y.Doc, nodeId: string): DocLink[] {
  const links: DocLink[] = []
  linksMap(doc).forEach((_, key) => {
    const link = readDocLink(doc, key)
    if (link && (link.origin === nodeId || link.target === nodeId))
      links.push(link)
  })
  return links
}

function documentInputSlot(
  target: LGraphNode,
  documentNames: readonly (string | undefined)[] | null | undefined,
  documentSlot: number,
): number {
  return (
    placeholderInputSlot(target, documentNames, documentSlot) ??
    resolveLiveInputSlot(target, documentNames, documentSlot)
  )
}

function matchedDocumentInputSlot(
  target: LGraphNode,
  documentNames: readonly (string | undefined)[] | null | undefined,
  documentSlot: number,
): number {
  return (
    placeholderInputSlot(target, documentNames, documentSlot) ??
    findLiveInputSlot(target, documentNames, documentSlot)
  )
}

function documentInputNames(docNode: DocNode): DocumentSlotNames {
  return (docNode.serialised.inputs ?? []).map((input, index) =>
    docNode.unnamedSlots?.includes(`inputs.${index}`) ? undefined : input.name,
  )
}

function liveTargetInput(
  target: LGraphNode,
  documentNames: readonly (string | undefined)[] | null,
  documentSlot: number,
): { slot: number; name: string | undefined } {
  const slot = documentInputSlot(target, documentNames, documentSlot)
  return {
    slot,
    name:
      documentNames?.[documentSlot] ??
      (slot >= 0 ? target.inputs[slot].name : undefined),
  }
}

/**
 * Pairs live widgets with the slots of a saved positional array. Rows past a
 * group controller's saved count are pending inserts with no saved slot, so
 * when `skipInserted` is set they do not consume a position.
 */
function savedSlots(saved: readonly unknown[], skipInserted: boolean) {
  const rows = new Map<string, number>()
  let next = 0
  const pendingRow = (name: string): boolean =>
    [...rows].some(([controller, count]) => {
      if (!name.startsWith(`${controller}.`)) return false
      const row = Number(name.slice(controller.length + 1).split('.')[0])
      return Number.isInteger(row) && row >= count
    })
  return {
    get exhausted() {
      return next >= saved.length
    },
    claim(widget: IBaseWidget): { value: unknown } | null {
      if (next >= saved.length) return null
      if (skipInserted && pendingRow(widget.name)) return null
      const value = saved[next++]
      if (isDynamicGroupController(widget) && typeof value === 'number')
        rows.set(widget.name, value)
      return { value }
    },
  }
}

function serializableWidgets(node: LGraphNode): IBaseWidget[] {
  return (node.widgets ?? []).filter((widget) => widget.serialize !== false)
}

function supportsDynamicWidgetOverflow(node: LGraphNode): boolean {
  const inputs = nodeDefinition(node)?.inputs
  return (
    inputs !== undefined &&
    Object.values(inputs).some((spec) =>
      inputSpecTree(spec).some(({ type }) => type === 'COMFY_DYNAMICCOMBO_V3'),
    )
  )
}

const MAX_OPTION_NESTING = 8

const VARIABLE_LENGTH_CONTROL_TYPES = new Set([
  'COMFY_AUTOGROW_V3',
  'COMFY_DYNAMICGROUP_V3',
])

interface OptionGate {
  readonly selector: string
  readonly optionKey: string
}

interface OptionOwnedBranch {
  readonly prefix: string
  readonly gates: readonly OptionGate[]
}

interface OptionSelector {
  readonly name: string
  readonly widestOptionWidgetCount: number
}

interface OptionLayout {
  readonly branches: readonly OptionOwnedBranch[]
  readonly selectors: readonly OptionSelector[]
}

const NO_OPTION_LAYOUT: OptionLayout = { branches: [], selectors: [] }

const optionLayouts = new WeakMap<object, OptionLayout>()

function optionLayout(node: LGraphNode): OptionLayout {
  const { nodeData } = node.constructor
  if (!nodeData?.inputs) return NO_OPTION_LAYOUT
  const cached = optionLayouts.get(nodeData)
  if (cached) return cached

  const branches: OptionOwnedBranch[] = []
  const selectors: OptionSelector[] = []
  for (const [name, spec] of Object.entries(nodeData.inputs)) {
    const combo = zDynamicComboSpecV2.safeParse(spec)
    if (!combo.success) continue
    selectors.push({
      name,
      widestOptionWidgetCount: widestOptionWidgetCount(combo.data, 0),
    })
    collectOptionOwnedBranches(name, combo.data, [], branches, 0)
  }
  const layout: OptionLayout = { branches, selectors }
  optionLayouts.set(nodeData, layout)
  return layout
}

function comboOptions(combo: {
  options: readonly unknown[]
}): { key: string; inputs: ComfyInputsSpec }[] {
  return combo.options.flatMap((candidate) => {
    const option = zDynamicComboOption.safeParse(candidate)
    return option.success ? [option.data] : []
  })
}

function optionChildSpecs(option: {
  inputs: ComfyInputsSpec
}): [string, InputSpecV2][] {
  const { required, optional } = option.inputs
  return Object.entries({ ...required, ...optional }).map(([key, child]) => [
    key,
    transformInputSpecV1ToV2(child, { name: key }),
  ])
}

function collectOptionOwnedBranches(
  selector: string,
  combo: { options: readonly unknown[] },
  gates: readonly OptionGate[],
  branches: OptionOwnedBranch[],
  depth: number,
): void {
  if (depth >= MAX_OPTION_NESTING) return
  for (const option of comboOptions(combo)) {
    const optionGates = [...gates, { selector, optionKey: option.key }]
    for (const [key, spec] of optionChildSpecs(option)) {
      const prefix = `${selector}.${key}`
      branches.push({ prefix, gates: optionGates })
      const nested = zDynamicComboSpecV2.safeParse(spec)
      if (nested.success)
        collectOptionOwnedBranches(
          prefix,
          nested.data,
          optionGates,
          branches,
          depth + 1,
        )
    }
  }
}

function widestOptionWidgetCount(
  combo: { options: readonly unknown[] },
  depth: number,
): number {
  if (depth >= MAX_OPTION_NESTING) return Number.POSITIVE_INFINITY
  let widest = 0
  for (const option of comboOptions(combo)) {
    let width = 0
    for (const [, spec] of optionChildSpecs(option)) {
      const nested = zDynamicComboSpecV2.safeParse(spec)
      if (nested.success)
        width += 1 + widestOptionWidgetCount(nested.data, depth + 1)
      else if (VARIABLE_LENGTH_CONTROL_TYPES.has(spec.type))
        return Number.POSITIVE_INFINITY
      else width += 1
    }
    widest = Math.max(widest, width)
  }
  return widest
}

const OVERFLOW_WIDGET_NAME_RE = /^_extra_(0|[1-9]\d*)$/

function overflowWidgetIndex(name: string): number | null {
  const match = OVERFLOW_WIDGET_NAME_RE.exec(name)
  return match ? Number(match[1]) : null
}

type OptionOwnership = 'selectedOption' | 'unselectedOption' | 'noOption'

const OWNERSHIP_PRECEDENCE: Record<OptionOwnership, number> = {
  noOption: 0,
  unselectedOption: 1,
  selectedOption: 2,
}

function selectorWidget(
  node: LGraphNode,
  selector: string,
): IBaseWidget | undefined {
  return node.widgets?.find(({ name }) => name === selector)
}

function liveSelectedOptionKey(widget: IBaseWidget | undefined) {
  const value = widget?.value
  return typeof value === 'string' ? value : undefined
}

function branchOwnership(
  node: LGraphNode,
  branch: OptionOwnedBranch,
): OptionOwnership {
  for (const { selector, optionKey } of branch.gates) {
    const widget = selectorWidget(node, selector)
    if (widget?.connectionSuppressed) return 'unselectedOption'
    const selected = liveSelectedOptionKey(widget)
    if (selected === undefined) return 'noOption'
    if (selected !== optionKey) return 'unselectedOption'
  }
  return 'selectedOption'
}

function optionOwnership(node: LGraphNode, name: string): OptionOwnership {
  let longestPrefix = -1
  let ownership: OptionOwnership = 'noOption'
  for (const branch of optionLayout(node).branches) {
    if (name !== branch.prefix && !name.startsWith(`${branch.prefix}.`))
      continue
    const { length } = branch.prefix
    if (length < longestPrefix) continue
    const verdict = branchOwnership(node, branch)
    if (length > longestPrefix) {
      longestPrefix = length
      ownership = verdict
    } else if (OWNERSHIP_PRECEDENCE[verdict] > OWNERSHIP_PRECEDENCE[ownership])
      ownership = verdict
  }
  return ownership
}

function widestSelectionWidgetCount(node: LGraphNode): number {
  const widgets = serializableWidgets(node)
  return optionLayout(node).selectors.reduce(
    (total, { name, widestOptionWidgetCount: widest }) =>
      total +
      Math.max(
        0,
        widest -
          widgets.filter(({ name: widget }) => widget.startsWith(`${name}.`))
            .length,
      ),
    widgets.length,
  )
}

const SYNTHESIZED_CONTROL_NAMES = [
  'control_after_generate',
  'control_filter_list',
] as const

function synthesizedWidgetName(name: string): boolean {
  return SYNTHESIZED_CONTROL_NAMES.some(
    (control) => name === control || name.endsWith(` ${control}`),
  )
}

function explicitControlName(input: object, name: string): boolean {
  const { control_after_generate: afterGenerate, control_filter_list: filter } =
    input as Record<string, unknown>
  if (filter === name) return true
  return afterGenerate === name && !isValueControlMode(afterGenerate)
}

function undeclaredByNodeDefinition(node: LGraphNode, name: string): boolean {
  const inputs = nodeDefinition(node)?.inputs
  if (inputs === undefined) return false
  if (synthesizedWidgetName(name)) return false
  if (name.includes('.') || name.startsWith('_extra_')) return false
  if (Object.values(inputs).some((input) => explicitControlName(input, name)))
    return false
  return !Object.hasOwn(inputs, name)
}

function selectionDependentAbsence(node: LGraphNode, name: string): boolean {
  const index = overflowWidgetIndex(name)
  return index === null
    ? optionOwnership(node, name) === 'unselectedOption'
    : index < widestSelectionWidgetCount(node)
}

function removedValueControl(node: LGraphNode, name: string): boolean {
  return (node.widgets ?? []).some((widget) =>
    widget.linkedWidgets?.some(
      (linked) => linked.name === name && isValueControlWidget(linked),
    ),
  )
}

function leakedValueControlTail(
  node: LGraphNode,
  name: string,
  document: DocNode['widgets'],
): boolean {
  const index = overflowWidgetIndex(name)
  if (index === null || document === undefined || Array.isArray(document))
    return false
  const serializable = serializableWidgets(node)
  if (
    index < serializable.length ||
    !supportsDynamicWidgetOverflow(node) ||
    !serializable.some(isValueControlWidget)
  )
    return false
  const overflowIndices = Object.keys(document)
    .map(overflowWidgetIndex)
    .filter((overflow): overflow is number => overflow !== null)
  const last = Math.max(...overflowIndices)
  for (let position = serializable.length; position <= last; position++) {
    const key = `_extra_${position}`
    if (!Object.hasOwn(document, key)) return false
    if (!isValueControlMode(document[key])) return false
  }
  return true
}

function explainedWidgetAbsence(
  node: LGraphNode,
  name: string,
  placeholder: boolean,
): boolean {
  if (hiddenRowController(node, name)) return true
  if (selectionDependentAbsence(node, name)) return true
  return !placeholder && removedValueControl(node, name)
}

function documentWidget(
  node: LGraphNode,
  name: string,
): IBaseWidget | undefined {
  return (
    node.widgets?.find((widget) => widget.name === name) ??
    overflowWidget(node, name)
  )
}

/** The live widget an overflow alias addresses, if the node has that position. */
function overflowWidget(
  node: LGraphNode,
  name: string,
): IBaseWidget | undefined {
  const overflowIndex = overflowWidgetIndex(name)
  return overflowIndex === null
    ? undefined
    : serializableWidgets(node).at(overflowIndex)
}

/**
 * Whether `name` is an overflow alias for a position the document also
 * addresses by the live widget's real name; the named entry wins. Judged
 * against the node's whole document map so an alias-only partial frame cannot
 * overwrite the named value.
 */
function supersededOverflowAlias(
  node: LGraphNode,
  name: string,
  document: DocNode['widgets'],
): boolean {
  if (document === undefined || Array.isArray(document)) return false
  if (node.widgets?.some((widget) => widget.name === name)) return false
  const positional = overflowWidget(node, name)
  return positional !== undefined && Object.hasOwn(document, positional.name)
}

function closestController(
  node: LGraphNode,
  name: string,
): IBaseWidget | undefined {
  let controller: IBaseWidget | undefined
  for (const widget of node.widgets ?? []) {
    if (!isDynamicGroupController(widget)) continue
    if (!name.startsWith(`${widget.name}.`)) continue
    if (!controller || widget.name.length > controller.name.length)
      controller = widget
  }
  return controller
}

function hiddenRowController(
  node: LGraphNode,
  name: string,
): IBaseWidget | undefined {
  const controller = closestController(node, name)
  if (!controller) return undefined
  const [index, ...field] = name.slice(controller.name.length + 1).split('.')
  if (!/^(0|[1-9]\d*)$/.test(index) || !field.length || !field.every(Boolean))
    return undefined
  const count = controller.value
  return typeof count === 'number' && Number(index) >= count
    ? controller
    : undefined
}

function regrownRow(
  node: LGraphNode,
  name: string,
  names: ReadonlySet<string>,
): boolean {
  const controller = hiddenRowController(node, name)
  return controller !== undefined && names.has(controller.name)
}

function deferredRowCounts(
  node: LGraphNode,
  constructed: readonly IBaseWidget[],
  widgets: DocNode['widgets'],
): ReadonlySet<string> {
  if (
    widgets === undefined ||
    Array.isArray(widgets) ||
    supportsDynamicWidgetOverflow(node)
  )
    return new Set()
  return new Set(
    constructed
      .filter(
        (widget) =>
          isDynamicGroupController(widget) &&
          Object.hasOwn(widgets, widget.name),
      )
      .map((widget) => widget.name),
  )
}

function optionSelectorNames(node: LGraphNode): ReadonlySet<string> {
  const { branches, selectors } = optionLayout(node)
  return new Set([
    ...selectors.map(({ name }) => name),
    ...branches.flatMap(({ gates }) => gates.map(({ selector }) => selector)),
  ])
}

/**
 * Widgets whose document value must wait until after `configure`. Positional
 * restore runs over the constructor's layout, so a DynamicCombo selector that
 * switches option mid-restore regrows its children and shifts every later
 * value onto the wrong widget (FRONT-5195: `padding_type` shrank and
 * `padding_style` received a sibling's `0`). Selectors keep their constructed
 * value through `configure` and are applied by name afterwards, as dynamic
 * group row counts already are, together with every option child under them.
 */
function deferredSelectors(
  node: LGraphNode,
  constructed: readonly IBaseWidget[],
  widgets: DocNode['widgets'],
): ReadonlySet<string> {
  if (widgets === undefined || Array.isArray(widgets)) return new Set()
  const selectors = optionSelectorNames(node)
  return new Set(
    constructed
      .filter(
        ({ name, value }) =>
          selectors.has(name) &&
          Object.hasOwn(widgets, name) &&
          !Object.is(widgets[name], value),
      )
      .map(({ name }) => name),
  )
}

/**
 * Document entries for widgets that only exist after `configure`: aliases past
 * the constructed list (every alias once a selector is deferred, since aliases
 * are positions in the document's layout under the selected option), and names
 * the constructor did not build but the node now serializes. `constructed` is the serializable list from before
 * `configure`; a name that still matches nothing is dropped without a report.
 */
function mountedWidgetValues(
  node: LGraphNode,
  widgets: DocNode['widgets'],
  constructed: readonly IBaseWidget[],
  constructedNames: ReadonlySet<string>,
  deferred: ReadonlySet<string>,
  selectors: ReadonlySet<string> = new Set(),
): Record<string, unknown> | undefined {
  if (widgets === undefined || Array.isArray(widgets)) return undefined
  const prefixOwners = [
    ...(node.widgets ?? [])
      .filter((widget) => isReplicatedValueWidget(widget))
      .map(({ name }) => name),
    ...selectors,
  ]
  const mounted = Object.entries(widgets).filter(([name]) => {
    const index = overflowWidgetIndex(name)
    return index === null
      ? !constructedNames.has(name) ||
          deferred.has(name) ||
          prefixOwners.some((owner) => name.startsWith(`${owner}.`))
      : selectors.size > 0 ||
          overflowWidget(node, name) === undefined ||
          index >= constructed.length
  })
  return mounted.length === 0 ? undefined : Object.fromEntries(mounted)
}

/**
 * The document stores an ordinary node's widget values by name; `configure`
 * restores them positionally over the node's serializable widgets, so project
 * the named map into that order, keeping the constructor default for any
 * widget the document does not mention. With `aliasesAfterConfigure`,
 * `_extra_i` aliases are left for after `configure`: they index the document's
 * layout, which a deferred selector has not produced yet.
 */
function positionalWidgetValues(
  node: LGraphNode,
  widgets: DocNode['widgets'],
  deferred: ReadonlySet<string>,
  aliasesAfterConfigure = false,
): WidgetValue[] | undefined {
  if (widgets === undefined) return undefined
  if (Array.isArray(widgets)) {
    return widgets.map((value): WidgetValue =>
      isWidgetValue(value) ? value : undefined,
    )
  }
  return serializableWidgets(node).map((widget, index) => {
    if (deferred.has(widget.name)) return widget.value
    const alias = `_extra_${index}`
    const name = Object.hasOwn(widgets, widget.name)
      ? widget.name
      : !aliasesAfterConfigure &&
          overflowWidget(node, alias) === widget &&
          Object.hasOwn(widgets, alias)
        ? alias
        : widget.name
    const value = widgets[name]
    return Object.hasOwn(widgets, name) && isWidgetValue(value)
      ? value
      : widget.value
  })
}

function addGroup(graph: LGraph, serialized: ISerialisedGroup): LGraphGroup {
  const group = new LGraphGroup()
  group.configure(serialized)
  graph.add(group)
  return group
}

function isUnregisteredPlaceholder(node: LGraphNode): boolean {
  return (
    !node.isSubgraphNode() &&
    !Object.hasOwn(LiteGraph.registered_node_types, node.type)
  )
}

/**
 * Shells `missingNode` stood up because construction failed. A successfully
 * constructed node with execution errors also sets `has_errors`, but only a
 * shell stands in for an edit the live graph never actually applied.
 */
const constructorFallbackShells = new WeakSet<LGraphNode>()
const missingNodePlaceholders = new WeakSet<LGraphNode>()

function isConstructorFallbackShell(node: LGraphNode): boolean {
  return constructorFallbackShells.has(node)
}

function layoutOf(node: LGraphNode): {
  pos: readonly [number, number]
  size: readonly [number, number]
} {
  return {
    pos: [node.pos[0], node.pos[1]],
    size: [node.size[0], node.size[1]],
  }
}

function missingNode(
  docNode: DocNode,
  result: Exclude<NodeConstructionResult, { kind: 'created' }>,
): LGraphNode {
  const node = new LGraphNode(
    docNode.serialised.title || docNode.type || 'Missing Node',
    docNode.type,
  )
  node.has_errors = true
  constructorFallbackShells.add(node)
  if (result.kind === 'refused') missingNodePlaceholders.add(node)
  return node
}

/**
 * A document may carry a size smaller than the node's widgets need (or none
 * at all). Every human path — `loadGraphData`, which the undo stack restores
 * through, and interactive resize — floors the size at `computeSize()`, so a
 * node born below that floor snapshots at one size and restores at another,
 * which the change tracker then records as a fresh edit.
 */
function floorSizeToContent(node: LGraphNode): void {
  const [minWidth, minHeight] = node.computeSize()
  const [width, height] = node.size
  if (width >= minWidth && height >= minHeight) return
  node.setSize([Math.max(width, minWidth), Math.max(height, minHeight)])
}

function configureRemoteNode(node: LGraphNode, info: ISerialisedNode): void {
  applyRemoteDynamicGroupRowCount(node, () => node.configure(info))
}

function widgetAcceptedValue(widget: IBaseWidget, value: WidgetValue): boolean {
  return (
    !isDynamicGroupController(widget) ||
    reachesDynamicGroupRowCount(widget, value)
  )
}

/** Root nodes, links and groups of `graph` that `doc` does not hold. */
function absentRootEntities(graph: LGraph, doc: Y.Doc) {
  const docNodes = nodesMap(doc)
  const docLinks = linksMap(doc)
  const docGroups = readDocGroups(doc.getMap<unknown>('meta').get('groups'))
  return {
    nodes: graph._nodes.filter((node) => !docNodes.has(String(node.id))),
    links: [...graph.links.values()].filter(
      (link) => !docLinks.has(String(link.id)),
    ),
    groups: graph.groups.filter((group) => !docGroups.has(String(group.id))),
  }
}

/** The `targets` still on `graph` that `doc` still does not hold. */
function stillAbsent(
  graph: LGraph,
  doc: Y.Doc,
  targets: ReplacementRemovals,
): ReplacementRemovals {
  const docNodes = nodesMap(doc)
  const docLinks = linksMap(doc)
  const docGroups = readDocGroups(doc.getMap<unknown>('meta').get('groups'))
  return {
    nodes: targets.nodes.filter(
      (node) =>
        graph.getNodeById(node.id) === node && !docNodes.has(String(node.id)),
    ),
    links: targets.links.filter(
      (link) =>
        graph.links.get(link.id) === link && !docLinks.has(String(link.id)),
    ),
    groups: targets.groups.filter(
      (group) =>
        graph.groups.includes(group) && !docGroups.has(String(group.id)),
    ),
  }
}

/**
 * How the live canvas differs from a document by what it holds that the
 * document lacks. `removed`: the document holds a record of deleting at least
 * one of those entities, so the canvas predates that deletion. `unconfirmed`:
 * something is absent but the document never recorded removing it, so it may
 * be a local edit that has no op (a group, an interior add with no route)
 * that only a canvas seed can deliver. `none`: nothing is absent.
 */
export type DocumentAbsence = 'none' | 'removed' | 'unconfirmed'

function worseAbsence(
  current: DocumentAbsence,
  next: DocumentAbsence,
): DocumentAbsence {
  if (current === 'removed' || next === 'removed') return 'removed'
  return current === 'unconfirmed' || next === 'unconfirmed'
    ? 'unconfirmed'
    : 'none'
}

/** Root nodes and links the document deleted, groups as unconfirmed. */
function rootAbsence(
  graph: LGraph,
  doc: Y.Doc,
  ownDeletions: DeleteSet | undefined,
): DocumentAbsence {
  const absent = absentRootEntities(graph, doc)
  const removedNodes = removedKeys(nodesMap(doc), ownDeletions)
  const removedLinks = removedKeys(linksMap(doc), ownDeletions)
  if (
    absent.nodes.some((node) => removedNodes.has(String(node.id))) ||
    absent.links.some((link) => removedLinks.has(String(link.id)))
  )
    return 'removed'
  return absent.nodes.length > 0 ||
    absent.links.length > 0 ||
    absent.groups.length > 0
    ? 'unconfirmed'
    : 'none'
}

export class LiveGraphApplier {
  private readonly deps: LiveGraphApplierDeps
  private readonly reported = new Set<string>()
  private readonly interiorIds = new Map<string, InteriorMapping>()
  /** The root graph each pairing in {@link interiorIds} was recorded against. */
  private readonly interiorPairingRoots = new Map<string, LGraph>()
  /**
   * The id of that root graph when the pairing was recorded. Switching
   * workflows configures the same `LGraph` object with another workflow, so
   * only the id tells one workflow's pairing from another's. A lineage reset
   * keeps these, so the pairing it distrusts stays refused rather than being
   * guessed again.
   */
  private readonly interiorPairingRootIds = new Map<string, string>()
  private readonly pairedSubgraphs = new Map<string, Subgraph | undefined>()
  /**
   * Interior links this applier built through a pairing without proof, per
   * definition: link id to {@link linkEnds} at build time. Such a link is the
   * pairing's own work, so no later frame may count it as evidence for it.
   */
  private readonly unprovenBuiltLinks = new Map<string, Map<string, string>>()
  /**
   * Deleted renumbered seeds already decided per definition. A replayed frame
   * carries the same deletes, and after the first attempt removed the seed the
   * only same-type node left may be an unrelated one, so a doc id is decided
   * once.
   */
  private readonly decidedSeedDeletes = new Map<string, Set<string>>()
  /**
   * Interior nodes whose deletion the graph refused, by definition and
   * document id. A replay removes the same live node: the pairing that found
   * it was consumed by the refused attempt.
   */
  private readonly refusedInteriorDeletes = new Map<
    string,
    Map<string, LGraphNode>
  >()
  /**
   * Interior links the canvas holds under another id than the document,
   * keyed by the document entry's item id. See {@link noteLinkPairings}.
   */
  private readonly linkPairings = new Map<string, LinkPairing>()
  private readonly ambiguousFeeds = new Map<string, Set<string>>()
  private readonly frameFailures: FrameFailures[] = []
  private readonly frameDocs: Y.Doc[] = []
  private readonly rebuiltHostArrays = new WeakMap<
    LGraphNode,
    { array: unknown[] | null; pairedKeys: readonly string[] }
  >()
  private readonly mappedFailureHosts = new WeakSet<LGraphNode>()
  private readonly unappliedRegrownRows = new WeakMap<
    LGraphNode,
    ReadonlySet<string>
  >()

  constructor(deps: LiveGraphApplierDeps) {
    this.deps = deps
  }

  /** True when the live graph already carries this document link exactly. */
  documentLinkIsPresent(doc: Y.Doc, key: string): boolean {
    const graph = this.deps.getGraph()
    const link = readDocLink(doc, key)
    if (!graph || !link || !this.documentLinkEndpointTypesMatch(doc, key))
      return false
    const origin = graph.getNodeById(toNodeId(link.origin))
    const target = graph.getNodeById(toNodeId(link.target))
    if (!origin || !target) return false
    const targetSlot = this.documentLinkTargetSlot(doc, link, target)
    const originSlot = liveOutputSlot(
      origin,
      readDocSlotNames(doc, link.origin, 'outputs'),
      link.originSlot,
    )
    return (
      originSlot >= 0 &&
      targetSlot >= 0 &&
      isLinkPresent(graph, origin, originSlot, target, targetSlot, link.id)
    )
  }

  /**
   * False when a live endpoint of this document link has a different node
   * type than the document node with the same id: the id was reused, so the
   * live node is not the one the document link names.
   */
  documentLinkEndpointTypesMatch(doc: Y.Doc, key: string): boolean {
    const graph = this.deps.getGraph()
    const link = readDocLink(doc, key)
    if (!graph || !link) return true
    return [link.origin, link.target].every((id) => {
      const live = graph.getNodeById(toNodeId(id))
      const docType = nodesMap(doc).get(id)?.get('type')
      return !live || typeof docType !== 'string' || live.type === docType
    })
  }

  /**
   * True when the live input this document link targets holds another link
   * the document neither carries nor ever deleted: a live-only connection,
   * such as a local connect not yet echoed. An occupant the document deleted
   * predates the document and does not count.
   */
  documentLinkInputHeldLiveOnly(doc: Y.Doc, key: string): boolean {
    const graph = this.deps.getGraph()
    const link = readDocLink(doc, key)
    if (!graph || !link) return false
    // Replaying either side of an id collision can remove the live wire:
    // connectLink removes the requested id, and connect replaces the input.
    const existing = graph.links.get(link.id)
    if (existing && !this.matchesDocumentInput(doc, key, existing)) return true
    const target = graph.getNodeById(toNodeId(link.target))
    if (!target) return false
    const targetSlot = this.documentLinkTargetSlot(doc, link, target)
    const occupant = target.inputs[targetSlot]?.link
    if (occupant == null) return false
    const live = graph.links.get(occupant)
    if (!live) return false
    return this.protectsLiveInput(graph, doc, key, live)
  }

  private protectsLiveInput(
    graph: LGraph,
    doc: Y.Doc,
    key: string,
    live: LLink,
  ): boolean {
    const link = readDocLink(doc, key)
    if (!link) return false
    // The input holds this link's id from another origin or output: a live
    // connection that reuses the id, not the document's link. Keep it.
    if (String(live.id) === key) {
      const origin = graph.getNodeById(toNodeId(link.origin))
      return (
        !origin ||
        live.origin_id !== origin.id ||
        live.origin_slot !==
          liveOutputSlot(
            origin,
            readDocSlotNames(doc, link.origin, 'outputs'),
            link.originSlot,
          )
      )
    }
    const docLinks = linksMap(doc)
    const occupantKey = String(live.id)
    if (docLinks.has(occupantKey))
      return !this.matchesDocumentInput(doc, occupantKey, live)
    return !removedKeys(docLinks).has(occupantKey)
  }

  private matchesDocumentInput(doc: Y.Doc, key: string, live: LLink): boolean {
    const link = readDocLink(doc, key)
    const target = this.deps.getGraph()?.getNodeById(live.target_id)
    return (
      !!link &&
      !!target &&
      toNodeId(link.target) === target.id &&
      live.target_slot === this.documentLinkTargetSlot(doc, link, target)
    )
  }

  /**
   * The live input a document link targets. A reloaded node is first bound by
   * the document's own links, as updateLiveNode binds it, so a shifted layout
   * is not bound by position.
   */
  private documentLinkTargetSlot(
    doc: Y.Doc,
    link: DocLink,
    target: LGraphNode,
  ): number {
    const names = readDocSlotNames(doc, link.target, 'inputs')
    ensureDocumentInputBinding(target, names, (linkId) => {
      const docLink = readDocLink(doc, String(linkId))
      return docLink?.target === link.target ? docLink.targetSlot : undefined
    })
    return matchedDocumentInputSlot(target, names, link.targetSlot)
  }

  /** Applies the collected changes of one delivered frame to the live graph. */
  applyChanges(
    doc: Y.Doc,
    changes: FrameChanges,
    context: RemoteApplyContext,
    mode: ApplyMode = 'merge',
    ownDeletions?: DeleteSet,
    replacementRemovals?: ReplacementRemovals,
  ): ApplyResult {
    const graph = this.deps.getGraph()
    if (!graph)
      return {
        createdNodeIds: [],
        failureCount: 0,
        failureKinds: {},
        settledInteriorLinks: new Map(),
      }
    this.forgetPairingsOfOtherWorkflows(graph.rootGraph)
    const failures: FrameFailures = {
      builtInteriors: mode === 'replace' ? new Map() : undefined,
      count: 0,
      kinds: new Map(),
      settledInteriorLinks: new Map(),
    }
    // The repair after a replacement frame may only count links the canvas
    // held before this frame, not links it built through a stale pairing.
    const heldBefore =
      mode === 'replace' ? liveInteriorLinkEnds(graph.rootGraph) : undefined
    this.frameFailures.push(failures)
    this.frameDocs.push(doc)
    try {
      const result = this.write(graph, context, () => {
        if (mode === 'replace')
          failures.replacementRemovals = this.removeAbsent(
            graph,
            doc,
            context,
            replacementRemovals,
          )
        this.applyDefinitionChanges(graph, doc, changes, context)
        const { created, touchedNodes } = this.applyNodeChanges(
          graph,
          doc,
          changes,
          mode,
          context,
        )

        for (const [id, keys] of changes.resyncNodes) {
          if (touchedNodes.has(id)) continue
          this.try(context, () => this.syncFields(graph, doc, id, keys))
        }

        for (const [id, names] of changes.widgets) {
          if (touchedNodes.has(id)) continue
          this.try(context, () => this.syncWidgets(graph, doc, id, names, mode))
        }

        this.applyInteriorAdds(graph, doc, changes, context, mode)
        this.applyInteriors(graph, doc, changes, context, mode)

        this.applyLinks(graph, doc, [...changes.links], context)
        this.reapplyHiddenInputs(graph, doc, changes, touchedNodes, context)
        const createdGroups = this.applyGroups(
          graph,
          doc,
          changes.groups,
          context,
        )
        if (mode === 'merge')
          this.placeBatch(graph, created, createdGroups, {
            moveCollisions: context.liveAgentTurn === true,
          })
        return {
          createdNodeIds: created,
          failureCount: failures.count,
          failureKinds: Object.fromEntries(failures.kinds),
          settledInteriorLinks: failures.settledInteriorLinks,
          ...(failures.recoveredAdditions && {
            recoveredAdditions: failures.recoveredAdditions,
          }),
          ...(failures.replacementRemovals && {
            replacementRemovals: failures.replacementRemovals,
          }),
        }
      })
      this.noteLinkPairings(graph, doc, ownDeletions)
      if (heldBefore) this.repairInteriorIds(graph.rootGraph, doc, heldBefore)
      return result
    } finally {
      this.frameFailures.pop()
      this.frameDocs.pop()
    }
  }

  /**
   * Records, after a frame, which live interior link holds each document
   * link the canvas keeps under another id, and forgets a recorded pairing
   * once the document deleted its link and the canvas no longer holds that
   * link joining the same endpoints and slots, or this tab's own ops made the
   * deletion. A pairing is recorded only while the document link is present
   * and joins exactly the live link's endpoints and slots, with each endpoint
   * a subgraph IO or a live node under the document node's own id and type:
   * never from position or type alone. It is keyed by the document entry's
   * item id, so it is read back only against the same document history.
   * Read by {@link interiorAbsence} to tell a deleted link the canvas still
   * holds from a new local one.
   */
  private noteLinkPairings(
    graph: LGraph,
    doc: Y.Doc,
    ownDeletions: DeleteSet | undefined,
  ): void {
    const rootGraph = graph.rootGraph
    const reachable = reachableDefinitionIds(rootGraph)
    if (reachable.size === 0) return
    const items = readSubgraphInteriorLinkItems(doc)
    const docLinks = readSubgraphInteriorLinks(doc)
    const docTypes = readSubgraphInteriorTypes(doc)
    const slotNames = readSubgraphInteriorSlotNames(doc)
    for (const id of reachable) {
      const subgraph = rootGraph.subgraphs.get(id)
      const itemIds = items.get(id)
      if (!subgraph || !itemIds) continue
      const scope: PairingScope = {
        doc,
        definitionId: id,
        subgraph,
        itemIds,
        present: docLinks.get(id),
      }
      this.forgetLinkPairings(scope, ownDeletions)
      this.recordLinkPairings(scope, docTypes.get(id), {
        nodes: slotNames.get(id),
        inputs: definitionIoNames(doc, id, 'inputs'),
        outputs: definitionIoNames(doc, id, 'outputs'),
      })
    }
  }

  /** Drops the pairings of `scope` that no longer prove a held link. */
  private forgetLinkPairings(
    scope: PairingScope,
    ownDeletions: DeleteSet | undefined,
  ): void {
    for (const [itemKey, pairing] of this.linkPairings) {
      // A pairing another document history recorded is left for it.
      if (
        pairing.definitionId !== scope.definitionId ||
        !holdsItem(scope.doc, pairing.item)
      )
        continue
      if (!pairingHolds(scope, pairing, ownDeletions))
        this.linkPairings.delete(itemKey)
    }
  }

  /**
   * Pairs each present document link of `scope` with the live link joining
   * its endpoints and slots, when that link has another id.
   */
  private recordLinkPairings(
    scope: PairingScope,
    types: ReadonlyMap<string, string | undefined> | undefined,
    names: DefinitionSlotNames,
  ): void {
    const { subgraph } = scope
    const liveByJoin = new Map(
      [...subgraph.links.values()].map((live) => [liveJoinKey(live), live]),
    )
    const resolve = (docId: string) => identityNode(subgraph, types, docId)
    for (const [key, link] of scope.present ?? []) {
      const item = scope.itemIds.get(key)
      if (!item) continue
      const itemKey = itemKeyOf(item)
      const join = liveJoinOfDocLink(link, subgraph, names, resolve)
      const live = join === undefined ? undefined : liveByJoin.get(join)
      if (join === undefined || !live || String(live.id) === key) {
        this.linkPairings.delete(itemKey)
        continue
      }
      this.linkPairings.set(itemKey, {
        definitionId: scope.definitionId,
        docKey: key,
        item,
        liveId: live.id,
        join,
      })
    }
  }

  /**
   * Live link ids of definition `definitionId` recorded as holding a
   * document link the document then deleted, each with the join it was
   * recorded under. Only deletions in `removed` count, so this tab's own
   * claimed deletions are left out as in {@link removedKeys}.
   */
  private deletedLinkPairings(
    definitionId: string,
    itemIds: ReadonlyMap<string, DocItemId> | undefined,
    removed: ReadonlySet<string>,
  ): Map<string, string> {
    const result = new Map<string, string>()
    if (!itemIds) return result
    for (const pairing of this.linkPairings.values()) {
      if (pairing.definitionId !== definitionId) continue
      if (!removed.has(pairing.docKey)) continue
      const current = itemIds.get(pairing.docKey)
      if (current && sameItem(current, pairing.item))
        result.set(String(pairing.liveId), pairing.join)
    }
    return result
  }

  private reapplyHiddenInputs(
    graph: LGraph,
    doc: Y.Doc,
    changes: FrameChanges,
    touchedNodes: ReadonlySet<string>,
    context: RemoteApplyContext,
  ): void {
    const ids = new Set(touchedNodes)
    for (const [id, keys] of changes.resyncNodes)
      if (keys.has('properties')) ids.add(id)
    for (const id of ids) {
      this.try(context, () => {
        const node = graph.getNodeById(toNodeId(id))
        const docNode = this.readDocNode(doc, id)
        if (!node?.isSubgraphNode() || !docNode || node.type !== docNode.type)
          return
        node.setProperty(
          HIDDEN_INPUTS_PROPERTY,
          docNode.serialised.properties?.[HIDDEN_INPUTS_PROPERTY] ?? [],
        )
      })
    }
  }

  /**
   * Whether the live root graph holds a node, link or group that `doc` lacks
   * (what a `replace` apply would remove), or a referenced subgraph interior
   * holds a node or link the document's definition lacks. A `merge` cannot
   * express a removal, so after one the canvas reflects the document only
   * while this is false. Read-only; it reports a divergence and never repairs
   * one.
   */
  holdsEntitiesAbsentFrom(doc: Y.Doc): boolean {
    return this.absenceFrom(doc) !== 'none'
  }

  /**
   * {@link holdsEntitiesAbsentFrom}, telling an entity the document recorded
   * deleting from one it never recorded. Absence alone is never read as a
   * deletion: a local edit with no op is absent too. Root groups have no
   * per-group deletion record, so an absent group is always `unconfirmed`.
   * A deletion in `ownDeletions` (this tab's own ops) is not counted: the
   * canvas holding it again is a local restore such as an undo, which the
   * minter cannot always re-send. `removed` when no graph is bound.
   */
  absenceFrom(doc: Y.Doc, ownDeletions?: DeleteSet): DocumentAbsence {
    const graph = this.deps.getGraph()
    if (!graph) return 'removed'
    const root = rootAbsence(graph, doc, ownDeletions)
    if (root === 'removed') return root
    return worseAbsence(root, this.interiorAbsence(graph, doc, ownDeletions))
  }

  /**
   * What a subgraph definition the live root graph references holds that
   * `doc` lacks. Live interiors are resolved to document ids through the
   * definition's document-to-live pairing. Read-only: a pairing no frame has
   * recorded yet is computed here and discarded, never stored.
   */
  private interiorAbsence(
    graph: LGraph,
    doc: Y.Doc,
    ownDeletions: DeleteSet | undefined,
  ): DocumentAbsence {
    const rootGraph = graph.rootGraph
    const docTypes = readSubgraphInteriorTypes(doc)
    const docLinks = readSubgraphInteriorLinks(doc)
    const slotNames = readSubgraphInteriorSlotNames(doc)
    const removed = readRemovedSubgraphInteriors(doc, ownDeletions)
    const linkItems = readSubgraphInteriorLinkItems(doc)
    const visited = new Set<string>()
    const pending = referencedDefinitionIds(rootGraph, rootGraph.nodes)
    let absence: DocumentAbsence = 'none'
    for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
      if (visited.has(id)) continue
      visited.add(id)
      const subgraph = rootGraph.subgraphs.get(id)
      if (!subgraph) continue
      const types = docTypes.get(id)
      const removedHere = removed.get(id) ?? NOTHING_REMOVED
      const pairing: DefinitionPairing = {
        mapping: this.readInteriorMapping(id, subgraph, types, doc),
        recorded: this.interiorIds.has(id),
      }
      absence = worseAbsence(
        absence,
        interiorNodeAbsence(subgraph, pairing, types, removedHere.nodes),
      )
      absence = worseAbsence(
        absence,
        interiorLinkAbsence(
          subgraph,
          pairing.mapping,
          docLinks.get(id),
          {
            nodes: slotNames.get(id),
            inputs: definitionIoNames(doc, id, 'inputs'),
            outputs: definitionIoNames(doc, id, 'outputs'),
          },
          removedHere.links,
          this.deletedLinkPairings(id, linkItems.get(id), removedHere.links),
        ),
      )
      if (absence === 'removed') return absence
      pending.push(...referencedDefinitionIds(rootGraph, subgraph.nodes))
    }
    return absence
  }

  /** The recorded pairing for `definitionId`, or a fresh one left unrecorded. */
  private readInteriorMapping(
    definitionId: string,
    subgraph: LGraph,
    docTypes: ReadonlyMap<string, string | undefined> | undefined,
    doc: Y.Doc,
  ): InteriorMapping | undefined {
    const recorded = this.interiorIds.get(definitionId)
    if (recorded || !docTypes || docTypes.size !== subgraph.nodes.length)
      return recorded
    return pairInteriorsForAbsence(
      readDocInteriors(doc, definitionId, docTypes),
      subgraph.nodes,
    )
  }

  /**
   * Removes the root entities `doc` does not hold. A retry passes the
   * `targets` its first attempt captured and removes only those still absent.
   * @returns the entities this attempt set out to remove.
   */
  private removeAbsent(
    graph: LGraph,
    doc: Y.Doc,
    context: RemoteApplyContext,
    targets?: ReplacementRemovals,
  ): ReplacementRemovals {
    const absent = targets
      ? stillAbsent(graph, doc, targets)
      : absentRootEntities(graph, doc)
    for (const node of absent.nodes) {
      this.try(context, () => this.removeNode(graph, node))
    }
    for (const link of absent.links) {
      if (this.holdsLiveLink(graph, link)) continue
      this.try(context, () => graph.removeLink(link.id))
    }
    for (const group of absent.groups) {
      this.try(context, () => graph.remove(group))
    }
    return absent
  }

  private holdsDocLink(
    graph: LGraph,
    target: LGraphNode,
    inputName: string | undefined,
    inputSlot: number,
    linkId: number,
  ): boolean {
    if (
      inputName === undefined ||
      !this.deps.holdsLocalLink?.({
        graphId: graph.id,
        nodeId: String(target.id),
        inputName,
        inputSlot,
        linkId,
      })
    )
      return false
    if (linkId > graph.state.lastLinkId)
      graph.state.lastLinkId = toLinkId(linkId)
    return true
  }

  private holdsLiveLink(graph: LGraph, link: LLink): boolean {
    const inputName = graph.getNodeById(link.target_id)?.inputs[
      link.target_slot
    ]?.name
    return (
      inputName !== undefined &&
      (this.deps.holdsLocalLink?.({
        graphId: graph.id,
        nodeId: String(link.target_id),
        inputName,
        inputSlot: link.target_slot,
        linkId: link.id,
      }) ??
        false)
    )
  }

  private write<T>(graph: LGraph, context: RemoteApplyContext, fn: () => T): T {
    const withActor = this.deps.withRemoteActor ?? ((_, run) => run())
    return withActor(context.actor, () => {
      const canvas = this.deps.getCanvas?.()
      canvas?.emitBeforeChange()
      try {
        return withLiveAgentTurnWrites(
          { isLiveAgentTurn: context.liveAgentTurn === true },
          () => withGraphIntentSource('agent-remote', fn),
        )
      } finally {
        if (canvas) canvas.setDirty(true, true)
        else graph.setDirtyCanvas(true, true)
        canvas?.emitAfterChange()
      }
    })
  }

  private try(context: RemoteApplyContext, fn: () => void): boolean {
    try {
      fn()
      return true
    } catch (error) {
      this.incrementFailureCount('agent_graph_apply_failed')
      reportError(error, {
        surface: 'agent',
        errorType: 'agent_graph_apply_failed',
        tags: { ...AGENT_APPLY_TAGS, outcome: 'degraded' },
        context: diagnosticApplyContext(context),
      })
      return false
    }
  }

  private reportOnce(
    key: string,
    message: string,
    errorType: string,
    context: Record<string, unknown> | (() => Record<string, unknown>),
    cause?: unknown,
  ): void {
    this.incrementFailureCount(errorType)
    this.reportTerminal(key, message, errorType, context, cause)
  }

  private reportTerminal(
    key: string,
    message: string,
    errorType: string,
    context: Record<string, unknown> | (() => Record<string, unknown>),
    cause?: unknown,
  ): void {
    if (this.reported.has(key)) return
    this.reported.add(key)
    reportError(
      cause === undefined ? new Error(message) : new Error(message, { cause }),
      {
        surface: 'agent',
        errorType,
        tags: { ...AGENT_APPLY_TAGS, outcome: 'degraded' },
        context: boundedContext(
          typeof context === 'function' ? context() : context,
        ),
      },
    )
  }

  private incrementFailureCount(kind: string): void {
    const failures = this.frameFailures.at(-1)
    if (!failures) return
    failures.count += 1
    failures.kinds.set(kind, (failures.kinds.get(kind) ?? 0) + 1)
  }

  private applyDefinitionChanges(
    graph: LGraph,
    doc: Y.Doc,
    changes: FrameChanges,
    context: RemoteApplyContext,
  ): void {
    this.applyInteriorDeletes(graph, doc, changes, context)
    this.applyInteriorLinkDeletes(
      graph,
      doc,
      changes.interiorLinkDeletes,
      context,
      changes.interiorLinkDeleteRecords,
    )
    this.applyInteriorUnpairedDeletes(
      graph,
      doc,
      changes.interiorUnpairedDeletes,
      context,
    )
    this.registerDefinitions(graph, doc)
    this.applyDefinitionNames(graph, doc, changes.definitionNames, context)
  }

  private applyNodeChanges(
    graph: LGraph,
    doc: Y.Doc,
    changes: FrameChanges,
    mode: ApplyMode,
    context: RemoteApplyContext,
  ): { created: NodeId[]; touchedNodes: Set<string> } {
    const created: NodeId[] = []
    const touchedNodes = new Set<string>()
    for (const [id, change] of changes.nodes) {
      if (change === 'delete') {
        this.try(context, () => this.deleteNode(graph, id))
        continue
      }
      touchedNodes.add(id)
      this.try(context, () => {
        const result = this.upsertNode(graph, doc, id, mode, context)
        if (result === 'created') created.push(toNodeId(id))
        if (result === 'created' || result === 'recreated') {
          for (const link of docLinksIncident(doc, id)) {
            this.connectLink(graph, doc, link)
          }
        }
      })
    }
    return { created, touchedNodes }
  }

  private registerDefinitions(graph: LGraph, doc: Y.Doc): void {
    const rootGraph = graph.rootGraph
    const { definitions, malformed } = readSubgraphDefinitions(doc)
    for (const { id, issues } of malformed) {
      this.reportDefinitionFailure(
        graph,
        String(id),
        new Error(
          `Agent subgraph definition ${String(id)} is malformed: ${issues}`,
        ),
      )
    }
    const missing = allSubgraphDefinitions(definitions)
      .map((definition) => ({ ...definition, definitions: undefined }))
      .filter((definition) => !rootGraph.subgraphs.has(definition.id))
    const failed = new Set(malformed.map(({ id }) => String(id)))
    const registrable = this.withoutFailedDependents(graph, missing, failed)
    if (registrable.length === 0) return
    const reserved = docRootIds(doc)
    if (tryCreateSubgraphs(rootGraph, registrable, reserved) === undefined) {
      for (const definition of registrable) {
        this.recordRegisteredDefinition(rootGraph, definition)
      }
      return
    }
    this.registerIndividually(graph, registrable, failed, reserved)
  }

  private applyDefinitionNames(
    graph: LGraph,
    doc: Y.Doc,
    ids: ReadonlySet<string> | undefined,
    context: RemoteApplyContext,
  ): void {
    if (!ids?.size) return
    const docNames = new Map(
      allSubgraphDefinitions(readSubgraphDefinitions(doc).definitions).map(
        (definition) => [definition.id, definition.name],
      ),
    )
    for (const id of ids) {
      this.try(context, () => {
        const name = docNames.get(id)
        const live = graph.rootGraph.subgraphs.get(id)
        if (!live || typeof name !== 'string' || live.name === name) return
        const previous = live.name
        live.name = name
        for (const host of subgraphHostInstances(graph, id)) {
          if (host.title === previous) host.title = name
        }
      })
    }
  }

  private withoutFailedDependents(
    graph: LGraph,
    definitions: ExportedSubgraph[],
    failed: Set<string>,
  ): ExportedSubgraph[] {
    let registrable = topologicalSortSubgraphs(definitions)
    let failedBefore: number
    do {
      failedBefore = failed.size
      registrable = registrable.filter((definition) => {
        const failure = nestedDefinitionFailure(definition, failed)
        if (failure === undefined) return true
        failed.add(definition.id)
        this.reportDefinitionFailure(graph, definition.id, failure)
        return false
      })
    } while (failed.size > failedBefore)
    return registrable
  }

  private registerIndividually(
    graph: LGraph,
    definitions: ExportedSubgraph[],
    failed: Set<string>,
    reserved: { nodeIds: NodeId[]; linkIds: number[] },
  ): void {
    for (const definition of topologicalSortSubgraphs(definitions)) {
      const failure =
        nestedDefinitionFailure(definition, failed) ??
        tryCreateSubgraphs(graph.rootGraph, [definition], reserved)
      if (failure === undefined) {
        this.recordRegisteredDefinition(graph.rootGraph, definition)
        continue
      }
      failed.add(definition.id)
      this.reportDefinitionFailure(graph, definition.id, failure)
    }
  }

  private recordRegisteredDefinition(
    rootGraph: LGraph,
    definition: ExportedSubgraph,
  ): void {
    this.reported.delete(`definition:${definition.id}`)
    this.recordInteriorIds(rootGraph, definition)
  }

  private reportDefinitionFailure(
    graph: LGraph,
    definitionId: string,
    failure: unknown,
  ): void {
    this.incrementFailureCount('agent_subgraph_definitions_failed')
    if (this.reported.has(`definition:${definitionId}`)) return
    this.reported.add(`definition:${definitionId}`)
    reportError(failure, {
      surface: 'agent',
      errorType: 'agent_subgraph_definitions_failed',
      tags: { ...AGENT_APPLY_TAGS, outcome: 'degraded' },
      context: { graphId: graph.id, definitionId },
    })
  }

  private recordInteriorIds(
    rootGraph: LGraph,
    definition: ExportedSubgraph,
  ): void {
    const live = rootGraph.subgraphs.get(definition.id)
    if (!live || !definition.nodes) return
    // The live interiors were just configured from this same node list, so
    // its order is evidence here and nowhere else.
    if (definition.nodes.length !== live.nodes.length) return
    this.setInteriorIds(
      definition.id,
      pairInteriors(definition.nodes.map(toDocInterior), live.nodes, {
        trustOrder: true,
      }),
    )
    const doc = this.frameDocs.at(-1)
    if (doc) this.bindPairedInteriors(live, definition.id, doc)
  }

  private recordInteriorMapping(
    definitionId: string,
    docTypes: ReadonlyMap<string, string | undefined>,
    liveNodes: readonly LGraphNode[],
    doc: Y.Doc | undefined,
  ): void {
    // Loading renumbers a seed whose id a root node holds but keeps its link
    // ids, so the document's wiring can name it when position and type tie.
    const subgraph = liveNodes[0]?.graph
    const linksById = doc
      ? indexInteriorLinks(readSubgraphInteriorLinks(doc))(definitionId)
      : undefined
    const evidenceOf =
      subgraph && linksById?.size
        ? (node: LGraphNode) =>
            linkedInteriors(subgraph, node, {
              linksById,
              slotNames: undefined,
              resolve: (docId) => subgraph.getNodeById(toNodeId(docId)) ?? null,
            })
        : undefined
    this.setInteriorIds(
      definitionId,
      pairInteriors(readDocInteriors(doc, definitionId, docTypes), liveNodes, {
        evidenceOf,
      }),
    )
    if (subgraph && doc) this.bindPairedInteriors(subgraph, definitionId, doc)
  }

  private bindPairedInteriors(
    subgraph: LGraph,
    definitionId: string,
    doc: Y.Doc,
  ): void {
    const names = readSubgraphInteriorSlotNames(doc).get(definitionId)
    const linksById = indexInteriorLinks(readSubgraphInteriorLinks(doc))(
      definitionId,
    )
    for (const [docId, liveId] of this.interiorIds.get(definitionId) ?? []) {
      const node = subgraph.getNodeById(liveId)
      if (!node) continue
      ensureDocumentInputBinding(node, names?.get(docId)?.inputs, (linkId) => {
        const link = linksById.get(String(linkId))
        return link?.target === docId ? link.targetSlot : undefined
      })
    }
  }

  private deleteNode(graph: LGraph, id: string): void {
    const node = graph.getNodeById(toNodeId(id))
    if (node) this.removeNode(graph, node)
  }

  /**
   * A removal the graph refuses, such as a view that cannot leave the last
   * instance's definition, leaves the node in place. That counts as a failure
   * so the projection keeps the frame and replays the deletion later.
   * @returns whether `node` left `graph`.
   */
  private removeNode(
    graph: LGraph,
    node: LGraphNode,
    options?: Parameters<LGraph['remove']>[1],
  ): boolean {
    graph.remove(node, options)
    if (graph.getNodeById(node.id) !== node) return true
    this.incrementFailureCount(REFUSED_NODE_DELETE)
    return false
  }

  private applyGroups(
    graph: LGraph,
    doc: Y.Doc,
    ids: ReadonlySet<string> | undefined,
    context: RemoteApplyContext,
  ): LGraphGroup[] {
    if (!ids?.size) return []
    const docGroups = readDocGroups(doc.getMap<unknown>('meta').get('groups'))
    const created: LGraphGroup[] = []
    for (const id of ids) {
      this.try(context, () => {
        const live = graph.groups.find((group) => String(group.id) === id)
        const docGroup = docGroups.get(id)
        if (live && !docGroup) graph.remove(live)
        else if (!live && docGroup) created.push(addGroup(graph, docGroup))
      })
    }
    return created
  }

  private upsertNode(
    graph: LGraph,
    doc: Y.Doc,
    id: string,
    mode: ApplyMode,
    context: RemoteApplyContext,
  ): 'created' | 'recreated' | 'updated' | 'skipped' {
    const docNode = this.readDocNode(doc, id)
    if (!docNode) return 'skipped'
    const live = graph.getNodeById(toNodeId(id))
    if (!live) return this.createAbsentNode(graph, docNode, mode, context)
    const replacement = this.createPlaceholderReplacement(graph, live, docNode)
    if (live.type === docNode.type && !replacement) {
      this.updateLiveNode(live, docNode, mode, doc)
      return 'updated'
    }
    if (replacement) {
      try {
        if (
          graph.getNodeById(toNodeId(id)) !== live ||
          !replacement.isCurrent()
        )
          return 'skipped'
        const preservedLayout = layoutOf(live)
        graph.remove(live)
        if (!replacement.isCurrent()) return 'skipped'
        this.createNode(
          graph,
          docNode,
          mode,
          context,
          preservedLayout,
          replacement.node,
        )
      } finally {
        if (
          graph.getNodeById(replacement.node.id) !== replacement.node ||
          replacement.node.graph !== graph
        )
          replacement.cancelUnattachedSubscriptions()
      }
    } else {
      graph.remove(live)
      this.createNode(graph, docNode, mode, context)
    }
    return 'recreated'
  }

  private createAbsentNode(
    graph: LGraph,
    docNode: DocNode,
    mode: ApplyMode,
    context: RemoteApplyContext,
  ): 'created' | 'skipped' {
    if (
      mode === 'merge' &&
      this.isHeldBySubgraphInterior(graph, docNode, context)
    )
      return 'skipped'
    this.reported.delete(`held-by-subgraph:${docNode.id}`)
    this.createNode(graph, docNode, mode, context)
    return 'created'
  }

  private isHeldBySubgraphInterior(
    graph: LGraph,
    docNode: DocNode,
    context: RemoteApplyContext,
  ): boolean {
    if (!isStoredStateFrame(context)) return false
    const nodeId = toNodeId(docNode.id)
    const holder = [...graph.rootGraph.subgraphs.values()].find(
      (subgraph) => subgraph.getNodeById(nodeId)?.type === docNode.type,
    )
    if (!holder) return false
    const key = `held-by-subgraph:${docNode.id}`
    if (!this.reported.has(key)) {
      this.reported.add(key)
      reportError(
        new Error(
          `Live subgraph interior holds document root node ${docNode.id}`,
        ),
        {
          surface: 'agent',
          errorType: 'agent_graph_node_held_by_subgraph',
          level: 'warning',
          sentryMode: 'never',
          tags: { ...AGENT_APPLY_TAGS, outcome: 'skipped' },
          context: boundedContext({
            nodeId: docNode.id,
            nodeType: docNode.type,
            existingOwnerKind: 'subgraph',
            existingOwnerGraphId: holder.id,
            ...diagnosticApplyContext(context),
            catchUp: context.catchUp === true,
          }),
        },
      )
    }
    return true
  }

  private createPlaceholderReplacement(
    graph: LGraph,
    live: LGraphNode,
    docNode: DocNode,
  ): Extract<NodeConstructionResult, { kind: 'created' }> | null {
    if (live.type !== docNode.type || !missingNodePlaceholders.has(live)) {
      return null
    }
    const result = this.constructNode(graph, docNode)
    if (result.kind === 'created') return result
    if (result.kind === 'failed') missingNodePlaceholders.delete(live)
    return null
  }

  private constructNode(
    graph: LGraph,
    docNode: DocNode,
  ): NodeConstructionResult {
    const prepared = prepareNodeConstruction(LiteGraph, {
      type: docNode.type,
      title: docNode.serialised.title,
      graph,
    })
    const result = prepared.kind === 'ready' ? prepared.construct() : prepared
    if (result.kind === 'failed')
      this.reportOnce(
        `construction:${docNode.type}`,
        `Cannot construct agent node ${docNode.type}`,
        'agent_graph_apply_failed',
        { nodeId: docNode.id, nodeType: docNode.type },
        result.cause,
      )
    return result
  }

  private createNodeOrPlaceholder(graph: LGraph, docNode: DocNode): LGraphNode {
    const result = this.constructNode(graph, docNode)
    if (result.kind === 'created') return result.node
    if (
      result.kind === 'refused' &&
      result.reason === 'missing-owned-definition'
    )
      result.report()
    return missingNode(docNode, result)
  }

  private updateLiveNode(
    live: LGraphNode,
    docNode: DocNode,
    mode: ApplyMode,
    doc: Y.Doc,
  ): void {
    ensureDocumentInputBinding(live, documentInputNames(docNode), (linkId) => {
      const link = readDocLink(doc, String(linkId))
      return link?.target === docNode.id ? link.targetSlot : undefined
    })
    this.applyFields(live, docNode)
    if (docNode.widgetRecord) restoreWidgetRecord(live, docNode.widgetRecord)
    else this.applyWidgets(live, docNode.widgets, mode)
  }

  private createNode(
    graph: LGraph,
    docNode: DocNode,
    mode: ApplyMode,
    context: RemoteApplyContext,
    layout?: ReturnType<typeof layoutOf>,
    built?: LGraphNode | null,
  ): LGraphNode {
    const node = built ?? this.createNodeOrPlaceholder(graph, docNode)
    node.id = toNodeId(docNode.id)
    const info: ISerialisedNode = {
      ...docNode.serialised,
      inputs: docNode.serialised.inputs?.map(
        (input): ISerialisableNodeInput => ({ ...input }),
      ),
      outputs: docNode.serialised.outputs?.map(
        (output): ISerialisableNodeOutput => ({ ...output }),
      ),
    }
    if (docNode.widgetRecord)
      info.widgets_values = docNode.widgetRecord as unknown as WidgetValue[]
    detachSerializedLinks(info)
    const resolvedPos: [number, number] = layout
      ? [layout.pos[0], layout.pos[1]]
      : [info.pos[0], info.pos[1]]
    info.pos = resolvedPos
    node.pos = resolvedPos
    if (layout) {
      info.size = [layout.size[0], layout.size[1]]
      node.size = info.size
    }
    if (isLiveAgentTurnWrite()) {
      withNodeAddSource('agent_live_turn', () => graph.add(node))
    } else {
      graph.add(node)
    }
    if (node.id !== toNodeId(docNode.id)) {
      this.reportRemintedNode(graph, docNode, node, mode, context)
    }
    if (node.has_errors) {
      node.last_serialization = info
      configureRemoteNode(node, info)
    } else if (node.isSubgraphNode()) {
      this.configureSubgraphNodeWidgets(node, docNode, info, mode)
    } else {
      this.configureOrdinaryNodeWidgets(node, docNode, info, mode)
    }
    floorSizeToContent(node)
    bindDocumentInputs(node, documentInputNames(docNode))
    return node
  }

  private reportRemintedNode(
    graph: LGraph,
    docNode: DocNode,
    node: LGraphNode,
    mode: ApplyMode,
    context: RemoteApplyContext,
  ): void {
    const existingOwner = diagnosticNodeOwner(graph, toNodeId(docNode.id))
    this.reportOnce(
      `node-id:${docNode.id}`,
      `Live graph reminted node ${docNode.id} as ${String(node.id)}`,
      'agent_graph_node_id_reminted',
      {
        nodeId: docNode.id,
        liveId: node.id,
        nodeType: docNode.type,
        mode,
        ...existingOwner,
        ...diagnosticApplyContext(context),
        liveAgentTurn: context.liveAgentTurn === true,
      },
    )
  }

  private configureSubgraphNodeWidgets(
    node: LGraphNode,
    docNode: DocNode,
    info: ISerialisedNode,
    mode: ApplyMode,
  ): void {
    const beforeConfigurePromotedKeys = promotedInputKeys(node)
    configureRemoteNode(node, info)
    this.applyConfiguredHostWidgets(
      node,
      docNode.widgets,
      beforeConfigurePromotedKeys,
      mode,
    )
  }

  private configureOrdinaryNodeWidgets(
    node: LGraphNode,
    docNode: DocNode,
    info: ISerialisedNode,
    mode: ApplyMode,
  ): void {
    const constructed = serializableWidgets(node)
    const constructedNames = new Set(
      (node.widgets ?? [])
        .filter(
          (widget) =>
            widget.serialize !== false || !isReplicatedValueWidget(widget),
        )
        .map((widget) => widget.name),
    )
    const selectors = deferredSelectors(node, constructed, docNode.widgets)
    const deferred = new Set([
      ...deferredRowCounts(node, constructed, docNode.widgets),
      ...selectors,
    ])
    configureRemoteNode(node, {
      ...info,
      widgets_values:
        docNode.widgetRecord === undefined
          ? positionalWidgetValues(
              node,
              docNode.widgets,
              deferred,
              selectors.size > 0,
            )
          : info.widgets_values,
    })
    const mounted = mountedWidgetValues(
      node,
      docNode.widgets,
      constructed,
      constructedNames,
      deferred,
      selectors,
    )
    if (!mounted) return
    const [width, height] = node.size
    this.applyWidgets(node, mounted, mode, {
      documentWidgets: docNode.widgets,
      reportMissing: false,
    })
    if (selectors.size > 0) node.setSize([width, height])
  }

  private applyFields(
    node: LGraphNode,
    docNode: DocNode,
    keys?: ReadonlySet<string>,
  ): void {
    const source = docNode.serialised
    const edited = (key: string): boolean => !keys || keys.has(key)
    const flagsEdited =
      !keys ||
      keys.has('flags') ||
      [...keys].some((key) => key.startsWith('flags.'))
    if (edited('title')) this.applyTitle(node, source.title)
    if (edited('mode')) this.applyMode(node, docNode)
    if (flagsEdited) applyFlags(node, source.flags, keys)
    if (edited('properties')) applyProperties(node, source.properties)
    applyAppearance(node, source, edited)
  }

  /** A rename still on its way to the host keeps the live title. */
  private applyTitle(node: LGraphNode, title: string | undefined): void {
    if (title === undefined) return
    if (this.holdsLocalField(node, 'title', title)) return
    if (node.title !== title) node.title = title
  }

  private applyMode(node: LGraphNode, docNode: DocNode): void {
    if (docNode.modeUnreadable) return
    const { mode } = docNode.serialised
    if (node.mode === mode || node.changeMode(mode)) return
    this.reportOnce(
      `node-mode:${docNode.id}:${mode}`,
      `Document node ${docNode.id} rejected mode ${mode}`,
      'agent_graph_node_mode_rejected',
      { nodeId: docNode.id, mode },
    )
  }

  private readDocNode(doc: Y.Doc, id: string): DocNode | null {
    const read = readDocNode(doc, id)
    if (read === null) return null
    const key = `node-shape:${id}`
    if (!('malformed' in read)) {
      this.reported.delete(key)
      this.reportUnnamedSlots(read)
      return read
    }
    if (this.reported.has(key)) return null
    const { classType, valueShapes, absentKeyParents, producer } =
      read.discriminate()
    this.reportOnce(
      key,
      `Document node ${id} (${classType ?? 'unknown class'}) is malformed: ${read.malformed}`,
      'agent_graph_node_malformed',
      {
        nodeId: id,
        issues: read.malformed,
        classType,
        valueShapes,
        absentKeyParents,
        producer,
      },
    )
    return null
  }

  private reportUnnamedSlots(docNode: DocNode): void {
    const key = `node-unnamed-slots:${docNode.id}`
    if (!docNode.unnamedSlots) {
      this.reported.delete(key)
      return
    }
    if (this.reported.has(key)) return
    this.reported.add(key)
    reportError(
      new Error(
        `Document node ${docNode.id} (${docNode.type}) has unnamed workflow slots`,
      ),
      {
        surface: 'agent',
        errorType: 'agent_graph_node_unnamed_slot_tolerated',
        level: 'warning',
        sentryMode: 'never',
        tags: { ...AGENT_APPLY_TAGS, outcome: 'tolerated' },
        context: boundedContext({
          nodeId: docNode.id,
          classType: docNode.type,
          slots: docNode.unnamedSlots.join('; '),
        }),
      },
    )
  }

  private syncFields(
    graph: LGraph,
    doc: Y.Doc,
    id: string,
    keys: ReadonlySet<string>,
  ): void {
    const docNode = this.readDocNode(doc, id)
    const node = graph.getNodeById(toNodeId(id))
    if (!docNode || !node || node.type !== docNode.type) return
    this.applyFields(node, docNode, keys)
  }

  private syncWidgets(
    graph: LGraph,
    doc: Y.Doc,
    id: string,
    names: ReadonlySet<string> | 'all',
    mode: ApplyMode,
  ): void {
    const docNode = this.readDocNode(doc, id)
    const node = graph.getNodeById(toNodeId(id))
    if (!docNode || !node || node.type !== docNode.type) return
    if (docNode.widgetRecord) {
      restoreWidgetRecord(node, docNode.widgetRecord)
      return
    }
    const widgets = docNode.widgets
    if (names === 'all' || Array.isArray(widgets)) {
      this.applyWidgets(node, widgets, mode)
      return
    }
    if (!widgets) return
    const regrown = this.regrownRows(node, Object.keys(widgets), names)
    this.applyWidgets(
      node,
      Object.fromEntries(
        Object.entries(widgets).filter(
          ([name]) => changed(node, name, names) || regrown.has(name),
        ),
      ),
      mode,
      { documentWidgets: widgets },
    )
  }

  private regrownRows(
    node: LGraphNode,
    keys: readonly string[],
    names: ReadonlySet<string>,
  ): ReadonlySet<string> {
    const regrown = new Set(this.unappliedRegrownRows.get(node))
    for (const name of keys) {
      if (regrownRow(node, name, names)) regrown.add(name)
    }
    if (regrown.size > 0) this.unappliedRegrownRows.set(node, regrown)
    return regrown
  }

  private applyInteriorDeletes(
    graph: LGraph,
    doc: Y.Doc,
    changes: FrameChanges,
    context: RemoteApplyContext,
  ): void {
    const deletes = changes.interiorDeletes
    if (!deletes || deletes.size === 0) return
    const docTypes = readSubgraphInteriorTypes(doc)
    const docLinks = readSubgraphInteriorLinks(doc)
    const slotNames = readSubgraphInteriorSlotNames(doc)
    for (const [definitionId, nodeIds] of deletes) {
      const subgraph = graph.rootGraph.subgraphs.get(definitionId)
      const kept = docTypes.get(definitionId)
      const seeds = subgraph
        ? this.deletedRenumberedSeeds(subgraph, definitionId, {
            nodeIds,
            kept,
            types: changes.interiorDeletedTypes?.get(definitionId),
            links: changes.interiorDeletedLinks?.get(definitionId),
            docLinks: docLinks.get(definitionId),
            slotNames: slotNames.get(definitionId),
            added: changes.interiorAdds?.get(definitionId),
            recovered: changes.interiorRecoveredAdds?.get(definitionId),
          })
        : new Map<string, LGraphNode>()
      for (const nodeId of nodeIds) {
        const refused = this.takeRefusedInterior(subgraph, definitionId, nodeId)
        if (kept?.has(nodeId)) continue
        const live =
          refused ??
          this.takeProvenInterior(subgraph, definitionId, nodeId) ??
          seeds.get(nodeId)
        if (live && !this.removeInterior(subgraph, live, context))
          this.holdRefusedInterior(definitionId, nodeId, live)
      }
    }
  }

  /** The live node an earlier, refused deletion of `nodeId` paired with. */
  private takeRefusedInterior(
    subgraph: LGraph | undefined,
    definitionId: string,
    nodeId: string,
  ): LGraphNode | undefined {
    const refused = this.refusedInteriorDeletes.get(definitionId)
    const live = refused?.get(nodeId)
    refused?.delete(nodeId)
    if (refused?.size === 0) this.refusedInteriorDeletes.delete(definitionId)
    return live && live.graph === subgraph ? live : undefined
  }

  private holdRefusedInterior(
    definitionId: string,
    nodeId: string,
    live: LGraphNode,
  ): void {
    const refused = this.refusedInteriorDeletes.get(definitionId) ?? new Map()
    refused.set(nodeId, live)
    this.refusedInteriorDeletes.set(definitionId, refused)
  }

  /**
   * {@link takeInteriorNode} for a deletion. A content or count pair is no
   * evidence for one: it is dropped and link evidence decides, so the user's
   * own same-type copy is never taken.
   */
  private takeProvenInterior(
    subgraph: LGraph | undefined,
    definitionId: string,
    nodeId: string,
  ): LGraphNode | null {
    const mapping = this.interiorIds.get(definitionId)
    if (!pairedWithoutProof(mapping, nodeId))
      return this.takeInteriorNode(subgraph, definitionId, nodeId)
    mapping?.delete(nodeId)
    return null
  }

  /**
   * Removes interior `live`, bypassing `ignore_remove`; a view that cannot
   * leave a definition the removal releases still refuses it. Its local
   * edit holds end once the node is gone, even when removal then throws.
   * @returns false when the node is still in `subgraph`.
   */
  private removeInterior(
    subgraph: LGraph | undefined,
    live: LGraphNode,
    context: RemoteApplyContext,
  ): boolean {
    if (!subgraph) return true
    const address = { definitionId: subgraph.id, nodeId: String(live.id) }
    this.try(context, () => {
      try {
        this.removeNode(subgraph, live, { force: true })
      } finally {
        if (subgraph.getNodeById(live.id) !== live)
          this.deps.releaseLocalInteriorWrites?.(address)
      }
    })
    return subgraph.getNodeById(live.id) !== live
  }

  /**
   * The live node of each deleted seed LiteGraph renumbered on load that no
   * recorded pairing reaches. Renumbering is not read from the current root
   * graph: the colliding node outside the definition may already be gone,
   * removed by an earlier frame or by `removeAbsent` just before this runs,
   * and the seed would then stay on the canvas. Any deleted seed with no
   * pairing and no live node under its own id is a candidate, and the link
   * evidence below decides.
   * Type alone cannot tell the seed from an unrelated local node of the same
   * type, such as this tab's not-yet-echoed add or a node the document never
   * saw. So a live node is taken only with positive evidence. Renumbering
   * rewrites a node's id but keeps its link ids, so the evidence is a link:
   * the live node is the one unclaimed live node of the seed's type that
   * holds, at both ends and slots, a link the document last recorded on the
   * seed, and no link of any other interior (see {@link pairDeletedSeeds}).
   * That holds for several same-type seeds deleted together and beside a
   * surviving same-type interior, since each link names one end. Without that
   * evidence the seed stays on the canvas. A node added in this frame is new
   * and is built later, so it claims nothing. Each doc id is decided once,
   * so a replayed frame never removes a second node.
   */
  private deletedRenumberedSeeds(
    subgraph: LGraph,
    definitionId: string,
    frame: DeletedSeedFrame,
  ): Map<string, LGraphNode> {
    const { types, kept } = frame
    if (!types?.size) return new Map()
    const mapping = this.interiorIds.get(definitionId)
    const decided = this.decidedSeedDeletes.get(definitionId) ?? new Set()
    for (const id of frame.added ?? []) decided.delete(id)
    const unreached = [...frame.nodeIds].filter(
      (id) =>
        !kept?.has(id) &&
        !decided.has(id) &&
        types.get(id) !== undefined &&
        !provenlyPaired(mapping, id) &&
        !subgraph.getNodeById(toNodeId(id)),
    )
    this.decidedSeedDeletes.set(definitionId, decided)
    if (!unreached.length) return new Map()
    for (const id of unreached) decided.add(id)
    const claimed = survivingClaims(
      subgraph,
      withoutMappingKeys(mapping, unreached),
      frame,
    )
    const linksById = linksByLinkId([
      ...(frame.docLinks?.values() ?? []),
      ...[...(frame.links?.values() ?? [])].flat(),
    ])
    return pairDeletedSeeds({
      seeds: new Map(unreached.map((id) => [id, types.get(id)])),
      candidates: subgraph.nodes.filter(
        (node) => !claimed.has(String(node.id)),
      ),
      evidenceOf: (node) =>
        linkedInteriors(subgraph, node, {
          linksById,
          slotNames: frame.slotNames,
          resolve: (docId) =>
            this.liveInteriorNode(subgraph, definitionId, docId),
        }),
    })
  }

  private applyInteriorLinkDeletes(
    graph: LGraph,
    doc: Y.Doc,
    deletes: FrameChanges['interiorLinkDeletes'],
    context: RemoteApplyContext,
    records?: FrameChanges['interiorLinkDeleteRecords'],
  ): void {
    if (!deletes || deletes.size === 0) return
    const docLinks = readSubgraphInteriorLinks(doc)
    const slotNames = readSubgraphInteriorSlotNames(doc)
    for (const [definitionId, linkKeys] of deletes) {
      const subgraph = graph.rootGraph.subgraphs.get(definitionId)
      if (!subgraph) continue
      const liveOfDeleted = this.deletedLinkResolver(
        doc,
        subgraph,
        definitionId,
        {
          kept: [...(docLinks.get(definitionId)?.values() ?? [])],
          names: slotNames.get(definitionId),
          records: records?.get(definitionId),
        },
      )
      for (const key of linkKeys) {
        const live = liveOfDeleted(key)
        if (live) this.try(context, () => removeInteriorLink(subgraph, live))
      }
    }
  }

  private deletedLinkResolver(
    doc: Y.Doc,
    subgraph: Subgraph,
    definitionId: string,
    {
      kept,
      names,
      records,
    }: {
      kept: readonly InteriorLink[]
      names: ReadonlyMap<string, InteriorSlotNames> | undefined
      records: ReadonlyMap<string, InteriorLink> | undefined
    },
  ): (key: string) => LLink | undefined {
    const io: DefinitionSlotNames = {
      nodes: names,
      inputs: definitionIoNames(doc, definitionId, 'inputs'),
      outputs: definitionIoNames(doc, definitionId, 'outputs'),
    }
    const ioJoin = (link: InteriorLink) =>
      liveJoinOfDocLink(link, subgraph, io, (docId) =>
        this.liveInteriorNode(subgraph, definitionId, docId),
      )
    const keptIoJoins = new Set(kept.filter(isInteriorIoEndpoint).map(ioJoin))
    const stillJoined = (live: LLink) =>
      keptIoJoins.has(liveJoinKey(live)) ||
      kept.some((link) =>
        this.joinsDocLink(subgraph, definitionId, live, link, names),
      )
    return (key) => {
      const record = records?.get(key)
      const live =
        record && isInteriorIoEndpoint(record)
          ? this.liveIoLinkOfDeleted(subgraph, key, ioJoin(record))
          : this.liveLinkOfDeleted(subgraph, definitionId, key, record, names)
      return live && !stillJoined(live) ? live : undefined
    }
  }

  /**
   * The live link holding deleted document link `key`. LiteGraph can renumber
   * an interior link and its endpoints on load, so a link whose record joins
   * two interior nodes is found by its paired endpoints and slots, never by
   * its document id; a live link another present document link joins is
   * left alone. Without such a record the live link under the same id is
   * the candidate.
   */
  private liveLinkOfDeleted(
    subgraph: LGraph,
    definitionId: string,
    key: string,
    record: InteriorLink | undefined,
    names: ReadonlyMap<string, InteriorSlotNames> | undefined,
  ): LLink | undefined {
    if (record && !isInteriorIoEndpoint(record))
      return [...subgraph.links.values()].find((live) =>
        this.joinsDocLink(subgraph, definitionId, live, record, names),
      )
    const linkId = parseLinkId(key)
    return linkId === undefined ? undefined : subgraph.links.get(linkId)
  }

  private liveIoLinkOfDeleted(
    subgraph: LGraph,
    key: string,
    join: string | undefined,
  ): LLink | undefined {
    if (join !== undefined)
      return [...subgraph.links.values()].find(
        (live) => liveJoinKey(live) === join,
      )
    const linkId = parseLinkId(key)
    return linkId === undefined ? undefined : subgraph.links.get(linkId)
  }

  /** Whether `live` joins the same nodes and slots as document `link`. */
  private joinsDocLink(
    subgraph: LGraph,
    definitionId: string,
    live: LLink,
    link: InteriorLink | undefined,
    slotNames: ReadonlyMap<string, InteriorSlotNames> | undefined,
  ): boolean {
    if (!link) return false
    return joinsInteriorLink(live, link, slotNames, (docId) =>
      this.liveInteriorNode(subgraph, definitionId, docId),
    )
  }

  private applyInteriorUnpairedDeletes(
    graph: LGraph,
    doc: Y.Doc,
    deletes: FrameChanges['interiorUnpairedDeletes'],
    context: RemoteApplyContext,
  ): void {
    if (!deletes || deletes.size === 0) return
    const docTypes = readSubgraphInteriorTypes(doc)
    for (const [definitionId, liveIds] of deletes) {
      const subgraph = graph.rootGraph.subgraphs.get(definitionId)
      if (!subgraph) continue
      const types = docTypes.get(definitionId)
      for (const liveId of liveIds) {
        if (this.docInteriorId(definitionId, liveId, types) !== undefined)
          continue
        const live = subgraph.getNodeById(toNodeId(liveId))
        if (live) this.removeInterior(subgraph, live, context)
      }
    }
  }

  forgetDeletedInteriors(deletes: FrameChanges['interiorDeletes']): void {
    for (const [definitionId, ids] of deletes ?? []) {
      const mapping = this.interiorIds.get(definitionId)
      for (const id of ids) mapping?.delete(id)
    }
  }

  private takeInteriorNode(
    subgraph: LGraph | undefined,
    definitionId: string,
    nodeId: string,
  ): LGraphNode | null {
    const liveId = this.liveInteriorId(definitionId, nodeId)
    this.interiorIds.get(definitionId)?.delete(nodeId)
    if (!subgraph || liveId === undefined) return null
    return subgraph.getNodeById(liveId) ?? null
  }

  /**
   * The document id of live interior node `liveId` in `definitionId`, pairing
   * the definition's interiors first if no frame has yet.
   */
  docInteriorId(
    definitionId: string,
    liveId: string,
    docTypes: ReadonlyMap<string, string | undefined> | undefined,
    doc: Y.Doc | undefined = this.frameDocs.at(-1),
  ): string | undefined {
    const rootGraph = this.deps.getGraph()?.rootGraph
    if (rootGraph) this.forgetPairingsOfOtherWorkflows(rootGraph)
    const subgraph = rootGraph?.subgraphs.get(definitionId)
    if (subgraph && docTypes && !this.interiorIds.has(definitionId)) {
      this.recordInteriorMapping(definitionId, docTypes, subgraph.nodes, doc)
    }
    return docIdOfLive(this.interiorIds.get(definitionId), liveId)
  }

  /**
   * The document id an outbound op addresses live interior `liveId` of
   * `definitionId` under. It is `liveId` when the recorded pairing keeps the
   * id (or no pairing was recorded), the document id when
   * LiteGraph renumbered the node, and undefined when the pairing cannot say
   * which document node it is: the live id is claimed by another document
   * node, the pairing belongs to another graph or lineage, the types
   * disagree, or another same-type interior is renumbered.
   */
  outboundInteriorId(
    definitionId: string,
    liveId: string,
    liveType: string | undefined,
    docTypes: ReadonlyMap<string, string | undefined> | undefined,
  ): string | undefined {
    const rootGraph = this.deps.getGraph()?.rootGraph
    if (!rootGraph) return liveId
    const mapping = this.workflowPairing(
      rootGraph,
      definitionId,
      liveId,
      docTypes,
    )
    if (!mapping) return liveId
    const docId = docIdOfLive(mapping, liveId)
    if (docId === liveId) return liveId
    // A pairing recorded against another graph, or before a lineage reset,
    // cannot choose a document node; only an unrenumbered id passes.
    if (this.interiorPairingRoots.get(definitionId) !== rootGraph)
      return undefined
    if (docId === undefined) return undefined
    if (!docTypes || liveType === undefined || docTypes.get(docId) !== liveType)
      return undefined
    return permitsInteriorTranslation(
      rootGraph,
      definitionId,
      mapping,
      docId,
      liveId,
      liveType,
      docTypes,
    )
      ? docId
      : undefined
  }

  /** The live interior document interior `docId` of `definitionId` pairs with. */
  liveInteriorIdOf(definitionId: string, docId: string): NodeId | undefined {
    const rootGraph = this.deps.getGraph()?.rootGraph
    if (rootGraph) this.forgetPairingsOfOtherWorkflows(rootGraph)
    return this.liveInteriorId(definitionId, docId)
  }

  /**
   * The pairing of `definitionId` recorded for the workflow `rootGraph` now
   * shows. A pairing another workflow recorded on this canvas says nothing
   * about this one, so this workflow's own interiors are paired instead, as
   * a direct bind would.
   */
  private workflowPairing(
    rootGraph: LGraph,
    definitionId: string,
    liveId: string,
    docTypes: ReadonlyMap<string, string | undefined> | undefined,
  ): InteriorMapping | undefined {
    if (this.forgetPairingsOfOtherWorkflows(rootGraph).has(definitionId))
      this.docInteriorId(definitionId, liveId, docTypes)
    return this.interiorIds.get(definitionId)
  }

  /**
   * Drops every pairing, and the decisions made through it, that was recorded
   * while the canvas showed another workflow. Definitions are keyed by id
   * only, and two workflows may share a definition and its node numbers, so
   * one workflow's pairing must never choose a node in another. Returns the
   * definitions dropped.
   */
  private forgetPairingsOfOtherWorkflows(rootGraph: LGraph): Set<string> {
    const dropped = new Set<string>()
    for (const [definitionId, rootId] of this.interiorPairingRootIds) {
      if (
        rootId === rootGraph.id &&
        this.pairedSubgraphs.get(definitionId) ===
          rootGraph.subgraphs.get(definitionId)
      )
        continue
      dropped.add(definitionId)
      this.interiorIds.delete(definitionId)
      this.interiorPairingRoots.delete(definitionId)
      this.interiorPairingRootIds.delete(definitionId)
      this.pairedSubgraphs.delete(definitionId)
      this.decidedSeedDeletes.delete(definitionId)
      this.unprovenBuiltLinks.delete(definitionId)
    }
    return dropped
  }

  /** Stops outbound ops trusting pairings recorded before a lineage reset. */
  forgetInteriorPairingScopes(): void {
    this.interiorPairingRoots.clear()
  }

  /**
   * After a replacement frame, discards every pairing recorded before the
   * lineage reset and pairs its definition again against the replacement
   * document and the graph it built. Link evidence counts only links in
   * `heldBefore`, the canvas links from before the frame: a link the frame
   * built from a stale pairing would otherwise prove that same pairing.
   */
  private repairInteriorIds(
    rootGraph: LGraph,
    doc: Y.Doc,
    heldBefore: ReadonlyMap<string, ReadonlyMap<string, string>>,
  ): void {
    const docTypes = readSubgraphInteriorTypes(doc)
    const stale = [...this.interiorIds.keys()].filter(
      (definitionId) =>
        this.interiorPairingRoots.get(definitionId) !== rootGraph,
    )
    const linkIndex = indexInteriorLinks(readSubgraphInteriorLinks(doc))
    for (const definitionId of stale) {
      this.interiorIds.delete(definitionId)
      const subgraph = rootGraph.subgraphs.get(definitionId)
      const types = docTypes.get(definitionId)
      if (!subgraph || !types) continue
      // The reset discarded the load's proof. A link the replacement and the
      // canvas already shared still proves a renumbered pair, so pair on it
      // first.
      const linksById = withoutUnprovenBuilt(
        subgraph,
        linksHeldBefore(
          subgraph,
          linkIndex(definitionId),
          heldBefore.get(definitionId),
        ),
        this.prunedUnprovenBuilt(subgraph, definitionId),
      )
      const built = this.frameFailures.at(-1)?.builtInteriors?.get(definitionId)
      const liveIds = new Set(built?.values())
      const mapping = pairInteriors(
        readDocInteriors(doc, definitionId, types).filter(
          ({ id }) => !built?.has(id),
        ),
        subgraph.nodes.filter((node) => !liveIds.has(node.id)),
        {
          evidenceOf: (node) =>
            linkedInteriors(subgraph, node, {
              linksById,
              slotNames: undefined,
              resolve: (docId) => subgraph.getNodeById(toNodeId(docId)) ?? null,
            }),
        },
      )
      if (built) mapping.recordBuilt(built)
      this.setInteriorIds(definitionId, mapping)
    }
  }

  private setInteriorIds(definitionId: string, mapping: InteriorMapping): void {
    this.interiorIds.set(definitionId, mapping)
    const rootGraph = this.deps.getGraph()?.rootGraph
    if (rootGraph) {
      this.interiorPairingRoots.set(definitionId, rootGraph)
      this.interiorPairingRootIds.set(definitionId, rootGraph.id)
      this.pairedSubgraphs.set(
        definitionId,
        rootGraph.subgraphs.get(definitionId),
      )
    } else {
      this.interiorPairingRoots.delete(definitionId)
      this.interiorPairingRootIds.delete(definitionId)
      this.pairedSubgraphs.delete(definitionId)
    }
  }

  private liveInteriorId(
    definitionId: string,
    nodeId: string,
  ): NodeId | undefined {
    return liveIdOfDoc(this.interiorIds.get(definitionId), nodeId)
  }

  private applyInteriorAdds(
    graph: LGraph,
    doc: Y.Doc,
    changes: FrameChanges,
    context: RemoteApplyContext,
    mode: ApplyMode,
  ): void {
    const { interiorAdds, interiorLinkAdds } = this.withoutHeldRecoveries(
      graph,
      doc,
      changes,
    )
    const frame = this.frameFailures.at(-1)
    if (
      frame &&
      (changes.interiorRecoveredAdds?.size ||
        changes.interiorRecoveredLinkAdds?.size)
    )
      frame.recoveredAdditions = { interiorAdds, interiorLinkAdds }
    if (interiorAdds?.size || interiorLinkAdds?.size)
      this.pairExistingInteriors(graph, doc, {
        interiorAdds,
        interiorLinkAdds,
      })
    if (interiorAdds?.size) {
      const docNodes = readSubgraphInteriorNodes(doc)
      const linkIndex = indexInteriorLinks(readSubgraphInteriorLinks(doc))
      forEachInteriorAdd(graph, interiorAdds, docNodes, (add) =>
        this.try(context, () =>
          this.buildInteriorNode(
            add.subgraph,
            add.definitionId,
            add.key,
            add.entry,
            mode,
            linkIndex(add.definitionId),
          ),
        ),
      )
    }
    const rollback = context.rollback === true
    if (!interiorLinkAdds?.size && (rollback || !this.ambiguousFeeds.size))
      return
    const boundaries = readBoundaryDeclarations(doc)
    const linkAdds = mergeInteriorKeys(
      interiorLinkAdds,
      rollback ? new Map() : this.takeAgreedFeeds(boundaries),
    )
    if (!linkAdds.size) return
    const docLinks = readSubgraphInteriorLinks(doc)
    const slotNames = readSubgraphInteriorSlotNames(doc)
    this.proveContentPairings(graph, interiorLinkAdds, docLinks, slotNames)
    const failures = this.frameFailures.at(-1)
    forEachInteriorAdd(graph, linkAdds, docLinks, (add) => {
      const before = failures?.count
      const reselected = !interiorLinkAdds?.get(add.definitionId)?.has(add.key)
      const finished = this.try(context, () =>
        this.buildInteriorLink({
          boundaries,
          subgraph: add.subgraph,
          definitionId: add.definitionId,
          key: add.key,
          link: add.entry,
          slotNames: slotNames.get(add.definitionId),
          rollback,
          reselected,
        }),
      )
      if (!finished && reselected)
        addInteriorKey(this.ambiguousFeeds, add.definitionId, add.key)
      if (failures && failures.count === before)
        addInteriorKey(failures.settledInteriorLinks, add.definitionId, add.key)
    })
  }

  /**
   * Clears the content-only mark of a pairing once a document link this
   * frame adds is one the canvas already held on the paired node, joining
   * the same document nodes and slots and naming no other interior. It runs
   * before this frame builds its links, so a link built through the pairing
   * itself proves nothing.
   */
  private proveContentPairings(
    graph: LGraph,
    interiorLinkAdds: ReadonlyMap<string, ReadonlySet<string>> | undefined,
    docLinks: ReturnType<typeof readSubgraphInteriorLinks>,
    slotNames: ReturnType<typeof readSubgraphInteriorSlotNames>,
  ): void {
    for (const [definitionId, keys] of interiorLinkAdds ?? []) {
      const mapping = this.interiorIds.get(definitionId)
      const subgraph = graph.rootGraph.subgraphs.get(definitionId)
      if (!mapping?.byContent.size || !subgraph) continue
      const present = docLinks.get(definitionId)
      const linksById = withoutUnprovenBuilt(
        subgraph,
        linksByLinkId([...keys].flatMap((key) => present?.get(key) ?? [])),
        this.unprovenBuiltLinks.get(definitionId),
      )
      if (!linksById.size) continue
      const evidence: LinkEvidence = {
        linksById,
        slotNames: slotNames.get(definitionId),
        resolve: (id) => this.liveInteriorNode(subgraph, definitionId, id),
      }
      for (const docId of mapping.byContent)
        if (heldLinksProve(subgraph, mapping.get(docId), docId, evidence))
          mapping.byContent.delete(docId)
    }
  }

  /**
   * Drops the recovered additions this canvas already held. A stamp records
   * that a key was added, not that this canvas lacks it: a saved canvas that
   * took an addition and then lost an interior link or node locally (neither
   * reaches the document) must not get it back on reload.
   *
   * A recovered node the canvas holds under its own id and type proves the
   * canvas saw the document up to that node's stamp, so additions stamped no
   * later are dropped, as are links to a held node. Additions stamped later
   * were never delivered here and are still recovered. A canvas whose
   * interiors pair one to one with the document's has seen every addition.
   *
   * The definition is paired against the canvas first, so a recovered node
   * LiteGraph remapped on a root-id collision counts as held and is not built
   * again, even when a later addition makes the node counts differ.
   */
  private withoutHeldRecoveries(
    graph: LGraph,
    doc: Y.Doc,
    changes: FrameChanges,
  ): Pick<FrameChanges, 'interiorAdds' | 'interiorLinkAdds'> {
    const nodes = changes.interiorRecoveredAdds
    const links = changes.interiorRecoveredLinkAdds
    if (!nodes?.size && !links?.size) return changes
    const docTypes = readSubgraphInteriorTypes(doc)
    const docLinks = readSubgraphInteriorLinks(doc)
    const linkIndex = indexInteriorLinks(docLinks)
    const removed = readRemovedSubgraphInteriors(doc)
    const stamps = doc.getMap<unknown>('__stamps')
    const dropNodes = new Map<string, Set<string>>()
    const dropLinks = new Map<string, Set<string>>()
    const definitions = new Set([
      ...(nodes?.keys() ?? []),
      ...(links?.keys() ?? []),
    ])
    for (const definitionId of definitions) {
      const subgraph = graph.rootGraph.subgraphs.get(definitionId)
      const types = docTypes.get(definitionId)
      if (!subgraph || !types) continue
      const stampOf = (
        kind: 'interior_node_order' | 'interior_link_order',
        key: string,
      ) => stampKeyOf(stamps.get(JSON.stringify([kind, definitionId, key])))
      const recovered = nodes?.get(definitionId) ?? new Set<string>()
      const mapping = this.recoveredInteriorPairing(definitionId, {
        docInteriors: readDocInteriors(doc, definitionId, types),
        recovered,
        liveNodes: subgraph.nodes,
        stampOf: (key) => stampOf('interior_node_order', key),
        takenElsewhere: nodeIdsOutside(graph.rootGraph, definitionId),
        removed: removed.get(definitionId)?.nodes ?? NOTHING_REMOVED.nodes,
        evidenceOf: (node) =>
          linkedInteriors(subgraph, node, {
            linksById: linkIndex(definitionId),
            slotNames: undefined,
            resolve: (docId) => subgraph.getNodeById(toNodeId(docId)) ?? null,
          }),
      })
      const held = heldRecoveries({
        subgraph,
        types,
        nodes: recovered,
        links: links?.get(definitionId),
        docLinks: docLinks.get(definitionId),
        stampOf,
        liveOf: (key) => liveNodeOf(subgraph, mapping.get(key)),
      })
      if (held.nodes.size) dropNodes.set(definitionId, held.nodes)
      if (held.links.size) dropLinks.set(definitionId, held.links)
    }
    return {
      interiorAdds: withoutKeys(changes.interiorAdds, dropNodes),
      interiorLinkAdds: withoutKeys(changes.interiorLinkAdds, dropLinks),
    }
  }

  /** The recorded pairing of `definitionId`, recorded from `input` if none. */
  private recoveredInteriorPairing(
    definitionId: string,
    input: RecoveredPairingInput,
  ): InteriorMapping {
    const recorded = this.interiorIds.get(definitionId)
    if (recorded) return recorded
    const mapping = pairRecoveredInteriors(input)
    this.setInteriorIds(definitionId, mapping)
    return mapping
  }

  private takeAgreedFeeds(
    boundaries: BoundaryDeclarations,
  ): Map<string, Set<string>> {
    const agreed = new Map<string, Set<string>>()
    for (const [definitionId, keys] of this.ambiguousFeeds) {
      if (boundaries.get(definitionId) === null) continue
      agreed.set(definitionId, keys)
      this.ambiguousFeeds.delete(definitionId)
    }
    return agreed
  }

  private pairExistingInteriors(
    graph: LGraph,
    doc: Y.Doc,
    changes: Pick<FrameChanges, 'interiorAdds' | 'interiorLinkAdds'>,
  ): void {
    const ids = new Set([
      ...(changes.interiorAdds?.keys() ?? []),
      ...(changes.interiorLinkAdds?.keys() ?? []),
    ])
    const unpaired = [...ids].filter((id) => !this.interiorIds.has(id))
    if (unpaired.length === 0) return
    const docTypes = readSubgraphInteriorTypes(doc)
    const removed = readRemovedSubgraphInteriors(doc)
    for (const definitionId of unpaired) {
      const subgraph = graph.rootGraph.subgraphs.get(definitionId)
      const types = docTypes.get(definitionId)
      if (!subgraph || !types) continue
      // An undo or autosave can leave stamped nodes on the canvas, and a
      // stale canvas can hold a node a peer has since replaced. Pair only
      // on evidence; whatever stays unpaired is built by the add loop.
      const added = changes.interiorAdds?.get(definitionId)
      const interiors = readDocInteriors(doc, definitionId, types)
      const mapping = pairInteriors(interiors, subgraph.nodes)
      // A node added in this frame must not absorb a deleted node the canvas
      // still holds; leave additions unpaired so the add loop builds them.
      this.setInteriorIds(
        definitionId,
        mayHideRemoval(
          mapping,
          added,
          removed.get(definitionId)?.nodes ?? NOTHING_REMOVED.nodes,
        )
          ? pairInteriors(
              interiors.filter(({ id }) => !added?.has(id)),
              subgraph.nodes,
            )
          : mapping,
      )
      this.bindPairedInteriors(subgraph, definitionId, doc)
    }
  }

  private buildInteriorNode(
    subgraph: LGraph,
    definitionId: string,
    nodeId: string,
    record: Record<string, unknown>,
    mode: ApplyMode,
    docLinks?: ReadonlyMap<string, InteriorLink>,
  ): void {
    const type = record.type
    if (typeof type !== 'string') return
    const liveId = this.interiorBuildId(subgraph, definitionId, nodeId, {
      type,
      docLinks,
    })
    if (liveId === null) return
    const parsed = zDocNodeFields.safeParse({
      ...omitDocumentBookkeeping(
        omit(record, ['widgets_values_named', 'widgets_values']),
      ),
      id: nodeId,
      type,
    })
    if (!parsed.success) {
      this.reportOnce(
        `interior-node:${definitionId}:${nodeId}`,
        `Cannot read document interior node ${nodeId}`,
        'agent_graph_apply_failed',
        { definitionId, nodeId, nodeType: type },
      )
      return
    }
    const fields = parsed.data
    const info = {
      ...fields,
      id: toNodeId(nodeId),
      pos: fields.pos ?? [0, 0],
      size: fields.size ?? [0, 0],
      flags: syncedFlags(fields.flags),
      order: fields.order ?? 0,
      mode: fields.mode ?? 0,
    } as unknown as ISerialisedNode
    const node = this.createNodeOrPlaceholder(subgraph, {
      id: nodeId,
      type,
      serialised: info,
    } as DocNode)
    node.id = liveId ?? UNASSIGNED_NODE_ID
    const pos = recordPosition(record)
    if (pos) node.pos = pos
    subgraph.add(node)
    this.pairInteriorNode(definitionId, nodeId, node.id)
    const built = this.frameFailures.at(-1)?.builtInteriors
    if (built) {
      const ids = built.get(definitionId) ?? new Map<string, NodeId>()
      ids.set(nodeId, node.id)
      built.set(definitionId, ids)
    }
    const widgets = recordWidgets(record)
    try {
      configureBuiltInterior(node, { ...info, id: node.id }, widgets)
    } catch (error) {
      // A paired node is never built again, so a node left half-configured
      // would let the retry report success. Remove it; the retry rebuilds it.
      if (liveId === undefined)
        this.interiorIds.get(definitionId)?.delete(nodeId)
      subgraph.remove(node)
      this.reportOnce(
        `interior-node-configure:${definitionId}:${nodeId}`,
        `Cannot configure document interior node ${nodeId}`,
        'agent_graph_apply_failed',
        { definitionId, nodeId, nodeType: type },
        error,
      )
      return
    }
    if (widgets !== undefined)
      this.applyInteriorWidgets(node, widgets, 'all', mode)
  }

  /**
   * The live id to build document interior `nodeId` under: its resolved id,
   * `undefined` for a fresh one, or `null` when the canvas already holds it.
   * A live node under that id of another type is not it. A live node that
   * holds another interior's document link is that interior's (a seed
   * renumbered onto an id a peer then reused), so the addition is a separate
   * node and gets a fresh id, and the one proven owner is paired with the
   * live node so later edits and deletions of it still reach it.
   */
  private interiorBuildId(
    subgraph: LGraph,
    definitionId: string,
    nodeId: string,
    {
      type,
      docLinks,
    }: {
      type: string
      docLinks: ReadonlyMap<string, InteriorLink> | undefined
    },
  ): NodeId | null | undefined {
    const resolved = this.liveInteriorId(definitionId, nodeId)
    const existing =
      resolved === undefined ? null : subgraph.getNodeById(resolved)
    if (!existing) return resolved
    if (existing.type !== type) return undefined
    const owners = linkedInteriors(subgraph, existing, {
      linksById: docLinks,
      slotNames: undefined,
      resolve: (docId) => this.liveInteriorNode(subgraph, definitionId, docId),
    })
    if (owners.size === 0 || owners.has(nodeId)) return null
    if (owners.size === 1) {
      const recorded = this.interiorIds.get(definitionId)
      const mapping = recorded ?? new InteriorMapping()
      for (const [docId, liveId] of mapping)
        if (liveId === existing.id) mapping.delete(docId)
      mapping.set([...owners][0], existing.id)
      mapping.unproven.delete([...owners][0])
      mapping.byContent.delete([...owners][0])
      if (!recorded) this.setInteriorIds(definitionId, mapping)
    }
    return undefined
  }

  private pairInteriorNode(
    definitionId: string,
    nodeId: string,
    liveId: NodeId,
  ): void {
    const recorded = this.interiorIds.get(definitionId)
    const mapping = recorded ?? new InteriorMapping()
    mapping.set(nodeId, liveId)
    mapping.unproven.delete(nodeId)
    mapping.byContent.delete(nodeId)
    if (!recorded) this.setInteriorIds(definitionId, mapping)
  }

  /**
   * Records `link`, just built for document interiors `docIds`, when any of
   * them resolved through a pairing without proof.
   */
  private noteUnprovenBuilt(
    subgraph: LGraph,
    definitionId: string,
    link: LLink,
    docIds: readonly string[],
  ): void {
    const mapping = this.interiorIds.get(definitionId)
    if (!mapping || !docIds.some((id) => pairedOnGuess(mapping, id))) return
    const live = subgraph.links.get(link.id) ?? link
    let built = this.unprovenBuiltLinks.get(definitionId)
    if (!built) this.unprovenBuiltLinks.set(definitionId, (built = new Map()))
    built.set(String(link.id), linkEnds(live))
  }

  /**
   * The links {@link noteUnprovenBuilt} recorded for `definitionId`, dropping
   * any the canvas no longer holds between the same endpoints.
   */
  private prunedUnprovenBuilt(
    subgraph: LGraph,
    definitionId: string,
  ): ReadonlyMap<string, string> | undefined {
    const built = this.unprovenBuiltLinks.get(definitionId)
    if (!built) return undefined
    for (const [id, ends] of built) {
      const live = subgraph.links.get(toLinkId(Number(id)))
      if (!live || linkEnds(live) !== ends) built.delete(id)
    }
    if (!built.size) this.unprovenBuiltLinks.delete(definitionId)
    return built
  }

  private liveInteriorNode(
    subgraph: LGraph,
    definitionId: string,
    nodeId: string,
  ): LGraphNode | null {
    const liveId = this.liveInteriorId(definitionId, nodeId)
    return liveId === undefined ? null : (subgraph.getNodeById(liveId) ?? null)
  }

  private buildInteriorInputLink({
    boundaries,
    subgraph,
    definitionId,
    key,
    link,
    slotNames,
    rollback,
    reselected,
  }: InteriorLinkBuild): void {
    if (link.target === String(SUBGRAPH_OUTPUT_ID)) return
    const target = this.liveInteriorNode(subgraph, definitionId, link.target)
    const targetSlot = target
      ? documentInputSlot(
          target,
          slotNames?.get(link.target)?.inputs,
          link.targetSlot,
        )
      : -1
    const input = target?.inputs[targetSlot]
    if (input?.link != null) return
    const source = resolveBoundaryInput({
      declarations: boundaries,
      definitionId,
      index: link.originSlot,
      slots: subgraph.rootGraph.subgraphs.get(definitionId)?.inputNode.slots,
    })
    const typeCompatible =
      !!source &&
      !!input &&
      LiteGraph.isValidConnection(source.type, input.type)
    if (!target || !input || !source || !typeCompatible) {
      const unresolved = [
        `interior-link:${definitionId}:${link.id}`,
        `Cannot resolve document interior link ${link.id} on the canvas`,
        'agent_graph_link_unresolved',
        {
          definitionId,
          linkId: link.id,
          originFound: !!source,
          targetFound: !!target,
          inputFound: !!input,
          typeCompatible,
        },
      ] as const
      if (!target && !rollback && !reselected) this.reportOnce(...unresolved)
      else this.reportTerminal(...unresolved)
      if (target && !rollback && boundaries.get(definitionId) === null)
        addInteriorKey(this.ambiguousFeeds, definitionId, key)
      return
    }
    const built = source.connect(input, target)
    if (built) {
      this.noteUnprovenBuilt(subgraph, definitionId, built, [link.target])
      return
    }
    this.reportTerminal(
      `interior-link-refused:${definitionId}:${link.id}`,
      `Live graph refused document interior link ${link.id}`,
      'agent_graph_link_refused',
      { definitionId, linkId: link.id },
    )
  }

  private buildInteriorLink(build: InteriorLinkBuild): void {
    const { subgraph, definitionId, link, slotNames } = build
    if (link.origin === String(SUBGRAPH_INPUT_ID)) {
      this.buildInteriorInputLink(build)
      return
    }
    if (isInteriorIoEndpoint(link)) return
    const origin = this.liveInteriorNode(subgraph, definitionId, link.origin)
    const target = this.liveInteriorNode(subgraph, definitionId, link.target)
    const names = (id: string) => slotNames?.get(id)
    const targetSlot = target
      ? documentInputSlot(target, names(link.target)?.inputs, link.targetSlot)
      : -1
    const originSlot = origin
      ? liveOutputSlot(origin, names(link.origin)?.outputs, link.originSlot)
      : -1
    if (!origin || !target || originSlot < 0 || targetSlot < 0) {
      this.reportOnce(
        `interior-link:${definitionId}:${link.id}`,
        `Cannot resolve document interior link ${link.id} on the canvas`,
        'agent_graph_link_unresolved',
        {
          definitionId,
          linkId: link.id,
          originFound: origin !== null,
          targetFound: target !== null,
        },
      )
      return
    }
    if (inputFedBy(subgraph, target, targetSlot, origin, originSlot)) return
    const created =
      origin.connect(originSlot, target, targetSlot, undefined, {
        requestedId: toLinkId(link.id),
      }) ?? origin.connect(originSlot, target, targetSlot)
    if (created) {
      this.noteUnprovenBuilt(subgraph, definitionId, created, [
        link.origin,
        link.target,
      ])
      return
    }
    this.reportOnce(
      `interior-link:${definitionId}:${link.id}`,
      `Live graph refused document interior link ${link.id}`,
      'agent_graph_link_refused',
      { definitionId, linkId: link.id },
    )
  }

  private applyInteriors(
    graph: LGraph,
    doc: Y.Doc,
    changes: FrameChanges,
    context: RemoteApplyContext,
    mode: ApplyMode,
  ): void {
    const granular = changes.interiors
    const full = changes.interiorDefinitions
    const hasGranular = granular !== undefined && granular.size > 0
    const hasFull = full !== undefined && full.size > 0
    if (!hasGranular && !hasFull) return
    const docInteriors = readSubgraphInteriorWidgets(doc)
    const docTypes = readSubgraphInteriorTypes(doc)
    const targets = interiorSyncTargets(granular, full, docInteriors)
    for (const [definitionId, nodes] of targets) {
      this.try(context, () =>
        this.syncDefinitionInteriors(
          graph,
          definitionId,
          nodes,
          docInteriors,
          docTypes.get(definitionId),
          mode,
        ),
      )
    }
  }

  private syncDefinitionInteriors(
    graph: LGraph,
    definitionId: string,
    nodes: ReadonlyMap<string, ReadonlySet<string> | 'all'>,
    docInteriors: ReturnType<typeof readSubgraphInteriorWidgets>,
    docTypes: ReadonlyMap<string, string | undefined> | undefined,
    mode: ApplyMode,
  ): void {
    const subgraph = graph.rootGraph.subgraphs.get(definitionId)
    if (!subgraph) return
    const docNodes = docInteriors.get(definitionId)
    if (!docNodes) return
    if (!this.interiorIds.has(definitionId)) {
      this.recordInteriorMapping(
        definitionId,
        new Map([...docNodes.keys()].map((id) => [id, docTypes?.get(id)])),
        subgraph.nodes,
        this.frameDocs.at(-1),
      )
    }
    for (const [nodeId, names] of nodes) {
      const widgets = docNodes.get(nodeId)
      if (widgets === undefined) continue
      const liveId = this.liveInteriorId(definitionId, nodeId)
      const live = liveId === undefined ? null : subgraph.getNodeById(liveId)
      if (!live) continue
      const docType = docTypes?.get(nodeId)
      if (docType !== undefined && docType !== live.type) {
        this.reportInteriorTypeMismatch(definitionId, nodeId, docType, live)
        continue
      }
      this.applyInteriorWidgets(live, widgets, names, mode)
      this.propagateInteriorToHosts(
        graph,
        definitionId,
        live,
        widgets,
        names,
        mode,
      )
    }
  }

  private reportInteriorTypeMismatch(
    definitionId: string,
    nodeId: string,
    docType: string,
    live: LGraphNode,
  ): void {
    this.reportOnce(
      `interior-type:${definitionId}:${nodeId}`,
      `Subgraph interior node ${nodeId} is ${docType} in the document but ${live.type} on the canvas`,
      'agent_graph_interior_type_mismatch',
      {
        definitionId,
        documentNodeId: nodeId,
        documentType: docType,
        liveNodeId: live.id,
        liveType: live.type,
      },
    )
  }

  private propagateInteriorToHosts(
    graph: LGraph,
    definitionId: string,
    liveInterior: LGraphNode,
    widgets: unknown,
    names: ReadonlySet<string> | 'all',
    mode: ApplyMode,
  ): void {
    if (names === 'all') return
    if (widgets === undefined || Array.isArray(widgets)) return
    const record = widgets as Record<string, unknown>
    for (const host of subgraphHostInstances(graph, definitionId)) {
      this.propagateInteriorToHost(host, liveInterior, record, names, mode)
    }
  }

  private applyInteriorWidgets(
    live: LGraphNode,
    widgets: Record<string, unknown> | readonly unknown[],
    names: ReadonlySet<string> | 'all',
    mode: ApplyMode,
  ): void {
    if (names === 'all') {
      this.applyWidgets(live, widgets as DocNode['widgets'], mode)
      return
    }
    if (Array.isArray(widgets)) {
      if (live.isSubgraphNode()) {
        this.applyWidgets(live, widgets as DocNode['widgets'], mode)
        return
      }
      this.applyPositionalWidgets(live, widgets, names)
      this.unappliedRegrownRows.delete(live)
      return
    }
    const regrown = this.regrownRows(live, Object.keys(widgets), names)
    const filtered = Object.fromEntries(
      Object.entries(widgets).filter(
        ([name]) => names.has(name) || regrown.has(name),
      ),
    )
    if (Object.keys(filtered).length === 0) return
    this.applyWidgets(live, filtered, mode, {
      documentWidgets: widgets as DocNode['widgets'],
    })
  }

  private propagateInteriorToHost(
    host: LGraphNode,
    liveInterior: LGraphNode,
    record: Record<string, unknown>,
    names: ReadonlySet<string>,
    mode: ApplyMode,
  ): void {
    for (const input of promotedInputs(host)) {
      const target = host.isSubgraphNode()
        ? host.resolvePromotedTarget(input.name)
        : undefined
      if (!target || target.nodeId !== liveInterior.id) continue
      if (!names.has(target.widgetName)) continue
      if (!Object.hasOwn(record, target.widgetName)) continue
      const value = record[target.widgetName]
      if (
        isWidgetValue(value) &&
        this.holdsLocalWrite(liveInterior, target.widgetName, value)
      )
        continue
      this.applyHostWidgets(host, { [input.name]: value }, mode)
    }
  }

  /**
   * `options.documentWidgets` is the node's whole document map. It differs
   * from `widgets` on partial frames, where alias precedence still depends on
   * every key. Creation can suppress reports for unmatched names while still
   * reporting unresolved overflow aliases.
   */
  private applyWidgets(
    node: LGraphNode,
    widgets: DocNode['widgets'],
    mode: ApplyMode,
    options: ApplyWidgetOptions = {},
  ): void {
    if (widgets === undefined) return
    if (node.isSubgraphNode()) {
      this.applyHostWidgets(node, widgets, mode)
      return
    }
    if (Array.isArray(widgets)) {
      this.applyPositionalWidgets(node, widgets)
      this.unappliedRegrownRows.delete(node)
      return
    }
    const { documentWidgets = widgets, reportMissing = true } = options
    let pending = ordinaryWidgetEntries(node, widgets).filter(isWidgetEntry)
    while (pending.length > 0) {
      const { resolved, unresolved } = this.applyWidgetRound(
        node,
        pending,
        documentWidgets,
      )
      if (!resolved) {
        this.reportMissingWidgets(
          node,
          unresolved,
          reportMissing,
          documentWidgets,
        )
        break
      }
      pending = unresolved
    }
    if (!Array.isArray(documentWidgets))
      this.checkNestedRowCounts(node, widgets, documentWidgets)
    this.unappliedRegrownRows.delete(node)
  }

  private checkNestedRowCounts(
    node: LGraphNode,
    widgets: Record<string, unknown>,
    documentWidgets: Record<string, unknown>,
  ): void {
    const applied = Object.entries(widgets)
      .filter(([name, value]) =>
        Object.is(documentWidget(node, name)?.value, value),
      )
      .map(([name]) => name)
    for (const controller of nestedGroupControllers(
      node,
      Object.keys(widgets),
      applied,
    )) {
      const count = documentWidgets[controller.name]
      if (count === undefined || reachesDynamicGroupRowCount(controller, count))
        continue
      reportRemoteDynamicGroupRowMismatch(
        node,
        count,
        Number(controller.value),
        { ...AGENT_APPLY_TAGS, outcome: 'degraded' },
        'remote_remount',
      )
    }
  }

  private applyPositionalWidgets(
    node: LGraphNode,
    widgets: readonly unknown[],
    only?: ReadonlySet<string>,
  ): void {
    let live = serializableWidgets(node)
    const slots = savedSlots(widgets, only !== undefined)
    for (let index = 0; index < live.length; index++) {
      const widget = live[index]
      const slot = slots.claim(widget)
      if (slot === null) {
        if (slots.exhausted) return
        continue
      }
      if (only && !only.has(widget.name)) continue
      const entry: [string, unknown] = [widget.name, slot.value]
      if (!isWidgetEntry(entry)) continue
      this.applyWidgetRound(node, [entry], widgets as unknown[])
      if (!isDynamicGroupController(widget)) continue
      if (!reachesDynamicGroupRowCount(widget, entry[1])) return
      live = serializableWidgets(node)
    }
  }

  private applyWidgetRound(
    node: LGraphNode,
    pending: readonly [string, WidgetValue][],
    documentWidgets: DocNode['widgets'],
  ): { resolved: boolean; unresolved: [string, WidgetValue][] } {
    const unresolved: [string, WidgetValue][] = []
    let resolved = false
    for (const [name, value] of pending) {
      if (supersededOverflowAlias(node, name, documentWidgets)) continue
      if (this.holdsLocalWrite(node, name, value)) continue
      const widget = documentWidget(node, name)
      if (widget === undefined) {
        unresolved.push([name, value])
        continue
      }
      if (
        widget.name !== name &&
        this.holdsLocalWrite(node, widget.name, value)
      )
        continue
      if (isDynamicGroupController(widget))
        this.applyDynamicGroupRowCount(node, widget, value)
      else this.setWidgetValue(node, widget, value)
      resolved = true
    }
    return { resolved, unresolved }
  }

  private reportMissingWidgets(
    node: LGraphNode,
    unresolved: readonly [string, WidgetValue][],
    reportMissing: boolean,
    documentWidgets: DocNode['widgets'],
  ): void {
    const placeholder =
      isUnregisteredPlaceholder(node) || isConstructorFallbackShell(node)
    for (const [name] of unresolved) {
      if (explainedWidgetAbsence(node, name, placeholder)) continue
      if (leakedValueControlTail(node, name, documentWidgets)) continue
      if (!reportMissing && overflowWidgetIndex(name) === null) continue
      if (undeclaredByNodeDefinition(node, name)) {
        this.incrementFailureCount('widget_undeclared_by_node_definition')
        continue
      }
      if (placeholder) this.incrementFailureCount('widget_on_unregistered_node')
      else this.reportMissingWidget(node, name)
    }
  }

  private reportMissingWidget(node: LGraphNode, name: string): void {
    const overflowIndex = overflowWidgetIndex(name)
    this.reportOnce(
      `widget:${String(node.id)}:${name}`,
      `Node ${String(node.id)} (${node.type}) has no widget '${name}'`,
      'agent_graph_widget_missing',
      {
        nodeId: node.id,
        type: node.type,
        name,
        availableWidgetNames: diagnosticWidgetNames(node.widgets ?? []),
        ...(overflowIndex === null
          ? {}
          : {
              overflowIndex,
              supportsDynamicWidgetOverflow:
                supportsDynamicWidgetOverflow(node),
              serializableWidgetNames: diagnosticWidgetNames(
                serializableWidgets(node),
              ),
            }),
      },
    )
  }

  private applyConfiguredHostWidgets(
    node: LGraphNode,
    widgets: DocNode['widgets'],
    beforeConfigurePromotedKeys: readonly string[],
    mode: ApplyMode,
  ): void {
    const afterConfigurePromotedKeys = promotedInputKeys(node)
    const identityKept = isEqual(
      beforeConfigurePromotedKeys,
      afterConfigurePromotedKeys,
    )
    if (
      Array.isArray(widgets) &&
      (!identityKept ||
        (widgets.length !== afterConfigurePromotedKeys.length &&
          !this.docNamedHostEntries(node, widgets)))
    ) {
      this.reportHostWidgetDrift(
        node,
        identityKept ? widgets : null,
        widgets.length,
        afterConfigurePromotedKeys.length,
        mode,
        {
          beforeConfigurePromotedIds: beforeConfigurePromotedKeys,
          afterConfigurePromotedIds: afterConfigurePromotedKeys,
        },
      )
      return
    }
    this.applyHostWidgets(node, widgets, mode)
  }

  private reportHostWidgetDrift(
    node: LGraphNode,
    pairingWidgets: DocNode['widgets'] | null,
    actual: number,
    expected: number,
    mode: ApplyMode,
    identity?: {
      beforeConfigurePromotedIds: readonly string[]
      afterConfigurePromotedIds: readonly string[]
    },
  ): void {
    const docNamedRefusal =
      pairingWidgets === null
        ? null
        : this.docNamedRefusal(node, pairingWidgets)
    this.reportOnce(
      `host-widgets:${mode}:${String(node.id)}${docNamedRefusal === null ? '' : `:${docNamedRefusal}`}`,
      `Subgraph host ${String(node.id)} (${node.type}) carries ${actual} opaque widget values for ${expected} promoted widgets`,
      'agent_graph_host_widgets_mismatch',
      () => ({
        nodeId: node.id,
        type: node.type,
        expected,
        actual,
        mode,
        ...(identity && {
          beforeConfigurePromotedIds: diagnosticList(
            identity.beforeConfigurePromotedIds,
            (id) => id,
          ),
          afterConfigurePromotedIds: diagnosticList(
            identity.afterConfigurePromotedIds,
            (id) => id,
          ),
        }),
        ...(docNamedRefusal === null
          ? {}
          : {
              docNamedRefusal,
              ...this.hostWidgetPairingShape(node, pairingWidgets),
            }),
      }),
    )
  }

  private rebuiltHostArrayKeys(
    node: LGraphNode,
    widgets: DocNode['widgets'],
    keysAtEntry: readonly string[],
  ): readonly string[] | null {
    if (!Array.isArray(widgets)) return null
    const rebuilt = this.rebuiltHostArrays.get(node)
    if (!rebuilt?.array) return null
    if (isEqual(rebuilt.pairedKeys, keysAtEntry)) {
      this.rebuiltHostArrays.delete(node)
      return null
    }
    return isEqual(rebuilt.array, widgets) ? rebuilt.pairedKeys : null
  }

  private reportRebuiltHostLayout(
    node: LGraphNode,
    keysAtEntry: readonly string[],
    mode: ApplyMode,
  ): void {
    const liveKeys = promotedInputKeys(node)
    if (isEqual(keysAtEntry, liveKeys)) return
    this.reportOnce(
      `host-widgets-rebuilt:${mode}:${String(node.id)}`,
      `Subgraph host ${String(node.id)} (${node.type}) rebuilt its promoted inputs while the document's array was applying; the remaining values are placed by name`,
      'agent_graph_host_widgets_rebuilt',
      {
        nodeId: node.id,
        type: node.type,
        mode,
        beforeConfigurePromotedIds: keysAtEntry,
        afterConfigurePromotedIds: liveKeys,
      },
    )
  }

  private applyHostWidgets(
    node: LGraphNode,
    widgets: DocNode['widgets'],
    mode: ApplyMode,
  ): void {
    const promoted =
      this.docOrderedPromotedInputs(node, widgets) ?? promotedInputs(node)
    const mappedByDocName =
      Array.isArray(widgets) && widgets.length !== promoted.length
    const entries = mappedByDocName
      ? this.docNamedHostEntries(node, widgets)
      : hostWidgetEntries(promoted, widgets)
    if (!entries) {
      const count = Array.isArray(widgets) ? widgets.length : 0
      this.reportHostWidgetDrift(node, widgets, count, promoted.length, mode)
      return
    }
    const keysAtEntry = promotedInputKeys(node)
    if (this.refusesRebuiltHostArray(node, widgets, keysAtEntry, mode)) return
    const countFailure = mappedByDocName || this.mappedFailureHosts.has(node)
    const failuresBefore = this.frameFailureCount()
    this.applyHostEntries(node, widgets, entries, {
      keysAtEntry,
      mode,
      countFailure,
    })
    if (countFailure && this.frameFailureCount() > failuresBefore)
      this.mappedFailureHosts.add(node)
    else this.mappedFailureHosts.delete(node)
  }

  private frameFailureCount(): number {
    return this.frameFailures.at(-1)?.count ?? 0
  }

  private applyHostEntries(
    node: LGraphNode,
    widgets: DocNode['widgets'],
    entries: readonly [string, unknown][],
    options: {
      keysAtEntry: readonly string[]
      mode: ApplyMode
      countFailure: boolean
    },
  ): void {
    for (const [name, value] of entries) {
      if (!isWidgetValue(value)) continue
      if (this.holdsLocalWrite(node, name, value)) continue
      this.noteHostLayoutRebuild(
        node,
        widgets,
        options.keysAtEntry,
        options.mode,
      )
      this.applyHostWidget(node, name, value, options.countFailure)
    }
  }

  private docPromotedNames(node: LGraphNode): readonly string[] | null {
    const doc = this.frameDocs.at(-1)
    const graph = node.graph
    if (!doc || !graph) return null
    const names = graph.isRootGraph
      ? this.rootHostPromotedNames(doc, node)
      : this.interiorHostPromotedNames(doc, graph, node)
    if (!names || new Set(names).size !== names.length) return null
    return names
  }

  private rootHostPromotedNames(
    doc: Y.Doc,
    node: LGraphNode,
  ): readonly string[] | null | undefined {
    if (nodesMap(doc).get(String(node.id))?.get('type') !== node.type)
      return null
    return readDocPromotedWidgets(doc, String(node.id))?.promotedNames
  }

  private interiorHostPromotedNames(
    doc: Y.Doc,
    graph: LGraph,
    node: LGraphNode,
  ): readonly string[] | null | undefined {
    const definitionId = graph.id
    if (graph.rootGraph.subgraphs.get(definitionId) !== graph) return null
    const docId = this.docInteriorId(definitionId, String(node.id), undefined)
    if (docId === undefined) return null
    const host = readDocInteriorHostPromotedNames(doc, definitionId, docId)
    if (!host || host.type !== node.type) return null
    return host.promotedNames
  }

  private docNamedHostEntries(
    node: LGraphNode,
    widgets: readonly unknown[],
  ): [string, unknown][] | null {
    const pairing = this.docNamedHostPairing(node, widgets)
    return 'entries' in pairing ? pairing.entries : null
  }

  private docNamedHostPairing(
    node: LGraphNode,
    widgets: readonly unknown[],
  ): { entries: [string, unknown][] } | { refusal: string } {
    if (!node.isSubgraphNode()) return { refusal: 'not_subgraph_host' }
    const live = promotedInputs(node)
    const names = this.docPromotedNames(node)
    if (!names) return { refusal: 'no_doc_promoted_names' }
    if (names.length !== widgets.length)
      return { refusal: 'doc_names_length_differs' }
    if (names.length <= live.length) return { refusal: 'doc_names_not_longer' }
    const liveNames = live.map((input) => input.name)
    if (new Set(liveNames).size !== liveNames.length)
      return { refusal: 'duplicate_live_names' }
    const declaredLive = new Set(
      node.subgraph.inputs.map((input) => input.name),
    )
    const unbackedLive = uniqueUnbackedNames(node.subgraph.inputs)
    const doc = this.frameDocs.at(-1)
    const unbackedDoc = new Set(doc ? unbackedInputNames(doc, node.type) : [])
    const promotedLive = new Set(liveNames)
    const staleSlot = (name: string) =>
      unbackedLive.has(name) && unbackedDoc.has(name)
    if (
      names.some(
        (name) =>
          !promotedLive.has(name) && declaredLive.has(name) && !staleSlot(name),
      )
    )
      return { refusal: 'extra_name_declared_live' }
    const indexByName = new Map(names.map((name, index) => [name, index]))
    const entries: [string, unknown][] = []
    for (const name of liveNames) {
      const index = indexByName.get(name)
      if (index === undefined) return { refusal: 'live_name_not_in_doc' }
      entries.push([name, widgets[index]])
    }
    return { entries }
  }

  private hostWidgetPairingShape(
    node: LGraphNode,
    widgets: DocNode['widgets'] | null,
  ): Record<string, unknown> {
    if (!node.isSubgraphNode()) return {}
    const doc = this.frameDocs.at(-1)
    const onRootGraph = node.graph?.isRootGraph === true
    const docNode =
      doc && onRootGraph ? nodesMap(doc).get(String(node.id)) : undefined
    return {
      hasFrameDoc: doc !== undefined,
      onRootGraph,
      docTypeMatches:
        docNode instanceof Y.Map && docNode.get('type') === node.type,
      docValueKinds: Array.isArray(widgets) ? hostValueKinds(widgets) : null,
      docProxyWidgetCount:
        docNode instanceof Y.Map ? legacyProxyWidgetCount(docNode) : null,
      ...hostNameCounts(
        doc && onRootGraph
          ? readDocPromotedWidgets(doc, String(node.id))
          : null,
        promotedInputs(node).map((input) => input.name),
        node.subgraph.inputs.map((input) => input.name),
      ),
    }
  }

  private docNamedRefusal(
    node: LGraphNode,
    widgets: DocNode['widgets'],
  ): string {
    if (!Array.isArray(widgets)) return 'not_array'
    const pairing = this.docNamedHostPairing(node, widgets)
    return 'refusal' in pairing ? pairing.refusal : 'paired'
  }

  private docOrderedPromotedInputs(
    node: LGraphNode,
    widgets: DocNode['widgets'],
  ): INodeInputSlot[] | null {
    if (!Array.isArray(widgets)) return null
    const live = promotedInputs(node)
    if (live.length !== widgets.length) return null
    const names = this.docPromotedNames(node)
    if (!names || names.length !== live.length) return null
    const byName = new Map(live.map((input) => [input.name, input]))
    if (byName.size !== live.length) return null
    const ordered = names.flatMap((name) => byName.get(name) ?? [])
    return ordered.length === live.length ? ordered : null
  }

  private refusesRebuiltHostArray(
    node: LGraphNode,
    widgets: DocNode['widgets'],
    keysAtEntry: readonly string[],
    mode: ApplyMode,
  ): boolean {
    const pairedKeys = this.rebuiltHostArrayKeys(node, widgets, keysAtEntry)
    if (!pairedKeys) return false
    this.reportHostWidgetDrift(
      node,
      null,
      keysAtEntry.length,
      keysAtEntry.length,
      mode,
      {
        beforeConfigurePromotedIds: pairedKeys,
        afterConfigurePromotedIds: keysAtEntry,
      },
    )
    return true
  }

  private noteHostLayoutRebuild(
    node: LGraphNode,
    widgets: DocNode['widgets'],
    keysAtEntry: readonly string[],
    mode: ApplyMode,
  ): void {
    this.reportRebuiltHostLayout(node, keysAtEntry, mode)
    if (isEqual(keysAtEntry, promotedInputKeys(node))) return
    this.rebuiltHostArrays.set(node, {
      array: Array.isArray(widgets) ? [...widgets] : null,
      pairedKeys: keysAtEntry,
    })
  }

  private applyHostWidget(
    node: LGraphNode,
    name: string,
    value: WidgetValue,
    countFailure = false,
  ): void {
    const input = promotedInputs(node).find(
      (candidate) => candidate.name === name,
    )
    if (!input && this.removedFromLiveDefinition(node, name)) return
    const widget = input ? node.getWidgetFromSlot(input) : undefined
    if (!widget) {
      this.reportOnce(
        `widget:${String(node.id)}:${name}${input ? ':unresolved' : ''}`,
        input
          ? `Subgraph host ${String(node.id)} (${node.type}) could not resolve promoted widget '${name}'`
          : `Subgraph host ${String(node.id)} (${node.type}) promotes no widget '${name}'`,
        'agent_graph_widget_missing',
        { nodeId: node.id, type: node.type, name },
      )
      return
    }
    try {
      this.setPromotedWidgetValue(node, widget, value)
    } catch (error) {
      if (countFailure) this.incrementFailureCount('agent_graph_apply_failed')
      reportError(error, {
        surface: 'agent',
        errorType: 'agent_graph_apply_failed',
        tags: { ...AGENT_APPLY_TAGS, outcome: 'degraded' },
        context: { nodeId: String(node.id), widget: name },
      })
    }
  }

  private removedFromLiveDefinition(node: LGraphNode, name: string): boolean {
    const doc = this.frameDocs.at(-1)
    return (
      doc !== undefined &&
      node.isSubgraphNode() &&
      !node.subgraph.inputs.some((input) => input.name === name) &&
      declaredInputNames(doc, node.type).includes(name)
    )
  }

  private holdsLocalField(
    node: LGraphNode,
    field: string,
    docValue: unknown,
  ): boolean {
    if (node.graph && !node.graph.isRootGraph) return false
    return (
      this.deps.holdsLocalField?.(String(node.id), field, docValue) ?? false
    )
  }

  private holdsLocalWrite(
    node: LGraphNode,
    widget: string,
    docValue: WidgetValue,
  ): boolean {
    if (node.graph && !node.graph.isRootGraph)
      return (
        this.deps.holdsLocalInteriorWrite?.(node, widget, docValue) ?? false
      )
    return (
      this.deps.holdsLocalWrite?.(String(node.id), widget, docValue) ?? false
    )
  }

  private applyDynamicGroupRowCount(
    node: LGraphNode,
    widget: IBaseWidget,
    value: WidgetValue,
  ) {
    const requested =
      typeof value === 'number' && Number.isFinite(value)
        ? Math.max(widget.options.min ?? 0, Math.trunc(value))
        : null
    if (
      requested !== null &&
      requested > dynamicGroupRowAllocationBound(widget)
    ) {
      this.reportDynamicGroupRowMismatch(node, widget, value)
      return
    }
    const applied = applyRemoteDynamicGroupRowCount(node, () =>
      this.assignWidgetValue(node, widget, value),
    )
    if (applied && reachesDynamicGroupRowCount(widget, value)) return
    this.reportDynamicGroupRowMismatch(node, widget, value)
  }

  private reportDynamicGroupRowMismatch(
    node: LGraphNode,
    widget: IBaseWidget,
    value: WidgetValue,
  ) {
    this.incrementFailureCount('agent_graph_dynamic_group_rows_mismatch')
    reportRemoteDynamicGroupRowMismatch(node, value, Number(widget.value), {
      ...AGENT_APPLY_TAGS,
      outcome: 'degraded',
    })
  }

  private setWidgetValue(
    node: LGraphNode,
    widget: IBaseWidget,
    value: WidgetValue,
  ) {
    if (widget.type === 'button' || Object.is(widget.value, value)) return
    if (!(widget instanceof BaseWidget)) {
      this.assignWidgetValue(node, widget, value)
      return
    }
    const rollback = captureWidgetValue(node, widget)
    try {
      widget.setValue(value, {
        node,
        canvas: this.deps.getCanvas?.() ?? undefined,
      })
    } catch (error) {
      rollback()
      throw error
    }
  }

  private assignWidgetValue(
    node: LGraphNode,
    widget: IBaseWidget,
    value: WidgetValue,
  ): boolean {
    if (widget.type === 'button') return false
    if (Object.is(widget.value, value)) return true
    const previous = widget.value
    const rollback = writeWidgetValue(node, widget, value)
    if (!widgetAcceptedValue(widget, value)) {
      rollback()
      return false
    }
    try {
      widget.callback?.(value, this.deps.getCanvas?.() ?? undefined, node)
      node.onWidgetChanged?.(widget.name, value, previous, widget)
    } catch (error) {
      rollback()
      throw error
    }
    node.graph?.incrementVersion()
    return true
  }

  private setPromotedWidgetValue(
    node: LGraphNode,
    widget: IBaseWidget,
    value: WidgetValue,
  ): void {
    if (widget.type === 'button' || Object.is(widget.value, value)) return
    const previous = widget.value
    const callback = widget.callback
    function writeWithoutCallback<T>(write: () => T): T {
      widget.callback = undefined
      try {
        return write()
      } finally {
        widget.callback = callback
      }
    }
    const rollback = writeWithoutCallback(() =>
      writeWidgetValue(node, widget, value, false),
    )
    try {
      callback?.call(widget, value, this.deps.getCanvas?.() ?? undefined, node)
      node.onWidgetChanged?.(widget.name, value, previous, widget)
      if (!Object.is(widget.value, value)) {
        writeWithoutCallback(() => writeWidgetValue(node, widget, value, false))
      }
    } catch (error) {
      writeWithoutCallback(rollback)
      throw error
    }
    node.graph?.incrementVersion()
  }

  private applyLinks(
    graph: LGraph,
    doc: Y.Doc,
    keys: readonly string[],
    context: RemoteApplyContext,
  ): void {
    const present: DocLink[] = []
    for (const key of keys) {
      const link = readDocLink(doc, key)
      if (link) {
        present.push(link)
        continue
      }
      const id = parseLinkId(key)
      if (id !== undefined)
        this.try(context, () => graph.removeLink(toLinkId(id)))
    }
    const retry: DocLink[] = []
    for (const link of present) {
      this.try(context, () => {
        if (this.connectLink(graph, doc, link) === 'unresolved')
          retry.push(link)
      })
    }
    for (const link of retry) {
      this.try(context, () => {
        const outcome = this.connectLink(graph, doc, link)
        if (outcome !== 'connected' && outcome !== 'held') {
          this.reportOnce(
            `link:${link.id}`,
            `Link ${link.id} (node ${link.origin} slot ${link.originSlot} -> node ${link.target} slot ${link.targetSlot}) could not be connected on the live graph`,
            'agent_graph_link_unresolved',
            { ...link },
          )
        }
      })
    }
  }

  private connectLink(
    graph: LGraph,
    doc: Y.Doc,
    link: DocLink,
  ):
    | 'connected'
    | 'present'
    | 'held'
    | 'unresolved'
    | 'refused'
    | 'missing-node' {
    const origin = graph.getNodeById(toNodeId(link.origin))
    const target = graph.getNodeById(toNodeId(link.target))
    if (!origin || !target) return 'missing-node'

    const { slot: targetSlot, name: targetName } = liveTargetInput(
      target,
      readDocSlotNames(doc, link.target, 'inputs'),
      link.targetSlot,
    )
    if (this.holdsDocLink(graph, target, targetName, targetSlot, link.id))
      return 'held'
    const originSlot = liveOutputSlot(
      origin,
      readDocSlotNames(doc, link.origin, 'outputs'),
      link.originSlot,
    )
    // A saved blank can move before the host numbers its grow. Preserve
    // the exact cable on reopen without guessing from the old slot index.
    if (targetSlot < 0 && isNumberedBlankGrow(targetName)) {
      const saved = graph.links.get(link.id)
      if (
        saved?.target_id === target.id &&
        target.inputs[saved.target_slot]?.name === '' &&
        isLinkPresent(
          graph,
          origin,
          originSlot,
          target,
          saved.target_slot,
          link.id,
        )
      )
        return 'present'
    }
    if (originSlot < 0 || targetSlot < 0) {
      graph.removeLink(link.id)
      return 'unresolved'
    }
    if (isLinkPresent(graph, origin, originSlot, target, targetSlot, link.id))
      return 'present'
    graph.removeLink(link.id)

    const created = origin.connect(originSlot, target, targetSlot, undefined, {
      requestedId: link.id,
    })
    if (!created) {
      this.reportOnce(
        `link-id:${link.id}`,
        `Live graph refused document link ${link.id}`,
        'agent_graph_link_refused',
        { linkId: link.id },
      )
      return 'refused'
    }
    if (created.id !== link.id) {
      graph.removeLink(created.id)
      this.reportOnce(
        `link-id:${link.id}`,
        `Removed reminted live link ${created.id}; document link ${link.id} remains unapplied`,
        'agent_graph_link_id_reminted',
        { linkId: link.id, liveId: created.id },
      )
      return 'refused'
    }
    return 'connected'
  }

  private placeBatch(
    graph: LGraph,
    created: readonly NodeId[],
    createdGroups: readonly LGraphGroup[],
    { moveCollisions }: { moveCollisions: boolean },
  ): void {
    const createdSet = new Set(created)
    const groupRect = (group: LGraphGroup): PlacementRect => ({
      x: group.pos[0],
      y: group.pos[1],
      width: group.size[0],
      height: group.size[1],
    })
    const createdNodes = graph._nodes.filter((node) => createdSet.has(node.id))
    const existingNodes = graph._nodes.filter(
      (node) => !createdSet.has(node.id),
    )
    const ctx = this.deps.getCanvas?.()?.ctx ?? undefined
    const measureNow = (node: LGraphNode) => pendingBounds(node, ctx)
    const existingBounds = existingNodes.map((node) =>
      isRendered(node) ? node.boundingRect : measureNow(node),
    )
    const createdBounds = createdNodes.map(measureNow)
    const framesOnlyExisting = (group: LGraphGroup) =>
      framesAny(group, existingBounds) && !framesAny(group, createdBounds)
    const kept = createdGroups.filter(framesOnlyExisting)
    const placedGroups =
      kept.length > 0 && createdNodes.length === 0
        ? []
        : createdGroups.filter((group) => !kept.includes(group))
    const incoming = [...createdNodes, ...placedGroups]
    const connectedBatch =
      moveCollisions &&
      createdNodes.length > 0 &&
      placedGroups.length === 0 &&
      hasLinkToExistingNode(graph, createdSet)
    const existing = [
      ...existingNodes.map((node) => toPlacementRect(measureNow(node))),
      ...graph.groups
        .filter((group) => !placedGroups.includes(group))
        .map(groupRect),
    ]
    const offset = placementOffset({
      existing,
      viewport: this.deps.viewportBounds?.() ?? null,
      incoming: [
        ...createdBounds.map(toPlacementRect),
        ...placedGroups.map(groupRect),
      ],
      moveCollisions,
      connectedBatch,
    })
    if (offset) {
      for (const item of incoming) {
        item.pos = [item.pos[0] + offset.dx, item.pos[1] + offset.dy]
      }
    }
    if (moveCollisions)
      separateUnframedNodes({
        createdNodes,
        placedGroups,
        obstacles: [...existing, ...placedGroups.map(groupRect)],
        measure: measureNow,
      })
  }
}

function hasLinkToExistingNode(
  graph: LGraph,
  created: ReadonlySet<NodeId>,
): boolean {
  for (const link of graph.links.values()) {
    if (created.has(link.origin_id) !== created.has(link.target_id)) return true
  }
  return false
}

function toPlacementRect([x, y, width, height]: ReadOnlyRect): PlacementRect {
  return { x, y, width, height }
}

/** True once a frame has measured the node; until then its bounds are zero. */
function isRendered(node: LGraphNode): boolean {
  const [, , width, height] = node.boundingRect
  return width > 0 || height > 0
}

/**
 * The bounds the next frame will give a node that has not been drawn yet,
 * measured the way LiteGraph does it, including a collapsed node's title width.
 * `measure()` caches the collapsed width the node renders at; that cache is
 * left for the next frame to write, because without a canvas context it would
 * be written as zero.
 */
function pendingBounds(
  node: LGraphNode,
  ctx: CanvasRenderingContext2D | undefined,
): ReadOnlyRect {
  const out: Rect = [0, 0, 0, 0]
  const collapsedWidth = node._collapsed_width
  node.measure(out, ctx)
  if (
    ctx === undefined &&
    node.flags.collapsed &&
    collapsedWidth !== undefined
  ) {
    out[2] = Math.max(out[2], collapsedWidth)
  }
  node._collapsed_width = collapsedWidth
  return out
}

type SeparateUnframedNodesOptions = {
  createdNodes: readonly LGraphNode[]
  placedGroups: readonly LGraphGroup[]
  obstacles: readonly PlacementRect[]
  measure: (node: LGraphNode) => ReadOnlyRect
}

function separateUnframedNodes({
  createdNodes,
  placedGroups,
  obstacles,
  measure,
}: SeparateUnframedNodesOptions): void {
  if (createdNodes.length > MAX_SEPARATED_BATCH) return
  const framed = createdNodes.filter((node) =>
    placedGroups.some((group) => framesAny(group, [measure(node)])),
  )
  const unframed = createdNodes.filter((node) => !framed.includes(node))
  const separations = separateBatch(
    [...obstacles, ...framed.map((node) => toPlacementRect(measure(node)))],
    unframed.map((node) => toPlacementRect(measure(node))),
  )
  unframed.forEach((node, index) => {
    const { dx, dy } = separations[index]
    if (dx !== 0 || dy !== 0) node.pos = [node.pos[0] + dx, node.pos[1] + dy]
  })
}

function framesAny(
  group: LGraphGroup,
  bounds: readonly ReadOnlyRect[],
): boolean {
  return bounds.some((rect) => containsCenter(group._bounding, rect))
}

function isLinkPresent(
  graph: LGraph,
  origin: LGraphNode,
  originSlot: number,
  target: LGraphNode,
  targetSlot: number,
  linkId: LinkId,
): boolean {
  const currentId = target.inputs[targetSlot]?.link
  const current = currentId == null ? undefined : graph.links.get(currentId)
  return (
    current !== undefined &&
    current.id === linkId &&
    current.origin_id === origin.id &&
    current.origin_slot === originSlot
  )
}

/** Rank of a not-yet-mounted document name; past every live/overflow position. */
const MOUNTED_LAST = Number.MAX_SAFE_INTEGER

/**
 * Apply order for a document widget map: live widgets in their positional
 * order, then overflow aliases by position, then names no widget carries yet.
 * The live order keeps a selector ahead of children it may rebuild. Unresolved
 * entries are retried after each round, so selectors can mount widgets at any
 * depth.
 */
function widgetEntryRank(node: LGraphNode, name: string): number {
  const live = node.widgets ?? []
  const liveIndex = live.findIndex((widget) => widget.name === name)
  if (liveIndex !== -1) return liveIndex
  const index = overflowWidgetIndex(name)
  return index === null ? MOUNTED_LAST : live.length + index
}

function nestedGroupControllers(
  node: LGraphNode,
  written: readonly string[],
  applied: readonly string[],
): IBaseWidget[] {
  const under = (name: string, parent: string) => name.startsWith(`${parent}.`)
  return (node.widgets ?? []).filter(
    (widget) =>
      isDynamicGroupController(widget) &&
      !written.includes(widget.name) &&
      applied.some((name) => under(widget.name, name)) &&
      !written.some(
        (name) => !applied.includes(name) && under(widget.name, name),
      ),
  )
}

function isWidgetEntry(
  entry: [string, unknown],
): entry is [string, WidgetValue] {
  return entry[1] !== undefined && isWidgetValue(entry[1])
}

function ordinaryWidgetEntries(
  node: LGraphNode,
  widgets: Record<string, unknown>,
): [string, unknown][] {
  return Object.entries(widgets).sort(
    ([a], [b]) => widgetEntryRank(node, a) - widgetEntryRank(node, b),
  )
}

function restoreWidgetRecord(
  node: LGraphNode,
  record: Record<string, unknown>,
): void {
  const widgets_values = record as unknown as WidgetValue[]
  if (node.has_errors) {
    const snapshot = node.last_serialization
    if (snapshot) node.last_serialization = { ...snapshot, widgets_values }
    return
  }
  configureRemoteNode(node, {
    ...omit(node.serialize(), ['widgets_values_named']),
    widgets_values,
  })
}

/**
 * Whether the changed-name set covers this document key, either directly or
 * through the live widget an overflow alias resolves to (rejected-op name sets
 * carry the widget's real name).
 */
function changed(
  node: LGraphNode,
  name: string,
  names: ReadonlySet<string>,
): boolean {
  if (names.has(name)) return true
  const positional = overflowWidget(node, name)
  return positional !== undefined && names.has(positional.name)
}

interface DocInterior {
  id: string
  type: string | undefined
  /** Post-mint nodes carry an order stamp: restored seeds or new peers. */
  stamped?: boolean
  pos?: [number, number] | null
  widgets?: Record<string, unknown> | readonly unknown[]
}

function toDocInterior(node: ISerialisedNode): DocInterior {
  return { id: String(node.id), type: node.type }
}

function readDocInteriors(
  doc: Y.Doc | undefined,
  definitionId: string,
  docTypes: ReadonlyMap<string, string | undefined>,
): DocInterior[] {
  const records = doc && readSubgraphInteriorNodes(doc).get(definitionId)
  const stamps = doc?.getMap<unknown>('__stamps')
  return [...docTypes].map(([id, type]) => {
    const record = records?.get(id)
    return {
      id,
      type,
      stamped:
        stamps?.has(
          JSON.stringify(['interior_node_order', definitionId, id]),
        ) ?? false,
      pos: record ? recordPosition(record) : undefined,
      widgets: record ? recordWidgets(record) : undefined,
    }
  })
}

/**
 * How many independent pieces of content evidence say live `node` is
 * document interior `interior`: an equal position, and equal widget values.
 */
function interiorEvidence(interior: DocInterior, node: LGraphNode): number {
  if (interior.type === undefined || interior.type !== node.type) return 0
  let evidence = 0
  const pos = interior.pos
  if (
    pos &&
    Math.abs(pos[0] - node.pos[0]) < 0.5 &&
    Math.abs(pos[1] - node.pos[1]) < 0.5
  )
    evidence += 1
  if (widgetsMatch(interior.widgets, node)) evidence += 1
  return evidence
}

function widgetsMatch(
  widgets: DocInterior['widgets'],
  node: LGraphNode,
): boolean {
  const live =
    node.widgets?.filter((widget) => widget.serialize !== false) ?? []
  if (Array.isArray(widgets)) {
    return (
      widgets.length > 0 &&
      widgets.every((value, index) => isEqual(live[index]?.value, value))
    )
  }
  const named = Object.entries(widgets ?? {})
  return (
    named.length > 0 &&
    named.every(([name, value]) =>
      isEqual(live.find((w) => w.name === name)?.value, value),
    )
  )
}

/**
 * Pairs document interiors with live nodes on evidence, never on count and
 * array position alone: an undo re-appends a node at the end of the live list,
 * and a stale canvas can still hold a node a peer has replaced with another of
 * the same type. Only seeds can rely on matching id and type.
 * Given `evidenceOf`, wiring comes next: the one live node of a document
 * node's type whose document links name that node and no other is that node,
 * whatever its id or position. A live node whose links name only other nodes
 * is not this one. Nodes without such links fall through, so a tie the wiring
 * cannot break stays unpaired.
 * Content matches must be unique in both directions. Stamped nodes need
 * position and matching widgets, or position and ID evidence for a sink
 * without serialized widgets. A remaining seed can pair with the only
 * unpaired live node of its type if no other document node competes.
 * Anything else stays unpaired. `trustOrder` is for live nodes configured from
 * this exact list a moment ago, where order is evidence.
 */
function pairInteriors(
  docInteriors: readonly DocInterior[],
  liveNodes: readonly LGraphNode[],
  {
    trustOrder = false,
    evidenceOf,
  }: {
    trustOrder?: boolean
    /** The interiors whose document links a live node holds. */
    evidenceOf?: (node: LGraphNode) => ReadonlySet<string>
  } = {},
): InteriorMapping {
  const pairing = new InteriorPairing(docInteriors, liveNodes, evidenceOf)
  if (trustOrder) pairing.pairInOrder()
  else {
    pairing.pairByLinks()
    pairing.pairByContent()
    pairing.pairSoleSeeds()
  }
  return pairing.result()
}

/**
 * Pairs interiors only to ask whether the canvas holds one the document
 * lacks, never to route an edit: content evidence first, then the rest in
 * order, as before evidence pairing. {@link interiorNodeAbsence} still checks
 * each pair's type and refuses a live node whose id the document deleted.
 */
function pairInteriorsForAbsence(
  docInteriors: readonly DocInterior[],
  liveNodes: readonly LGraphNode[],
): InteriorMapping {
  const pairing = new InteriorPairing(docInteriors, liveNodes)
  pairing.pairByContent()
  pairing.pairSoleSeeds()
  pairing.pairInOrder()
  return pairing.result()
}

// Raw ids still identify local additions after subscribe. They cannot identify
// nodes left unmatched on the original canvas.
const NO_LINK_EVIDENCE: ReadonlySet<string> = new Set()

class InteriorMapping extends Map<string, NodeId> {
  readonly unpaired = new Set<string>()
  /**
   * Document ids paired by content or by count: equal widget values or
   * position, or one live node of their type left. Neither tells a seed from
   * the user's own same-type copy, so such a pair may route an edit but never
   * a deletion.
   */
  readonly unproven = new Set<string>()
  /**
   * Document ids paired on matching position and widgets alone. That may
   * route an inbound deletion, but it is no evidence LiteGraph renumbered the
   * node: a replacement the user placed where the seed was matches as well.
   */
  readonly byContent = new Set<string>()

  recordBuilt(built: ReadonlyMap<string, NodeId>): void {
    for (const [id, liveId] of built) this.set(id, liveId)
  }

  override delete(id: string): boolean {
    this.unproven.delete(id)
    this.byContent.delete(id)
    return super.delete(id)
  }
}

/** Whether `mapping` pairs `docId` on evidence a deletion may follow. */
function provenlyPaired(
  mapping: InteriorMapping | undefined,
  docId: string,
): boolean {
  return (
    mapping?.get(docId) !== undefined && !pairedWithoutProof(mapping, docId)
  )
}

function withoutMappingKeys<K, V>(
  map: ReadonlyMap<K, V> | undefined,
  keys: readonly K[],
): Map<K, V> | undefined {
  if (!map) return undefined
  const copy = new Map(map)
  for (const key of keys) copy.delete(key)
  return copy
}

/**
 * Whether `mapping` pairs `docId` with another live id without link evidence
 * or the load that built it, so an outbound op may not translate the live id
 * to `docId` unless a node outside the definition still holds `docId`.
 */
function renumberedWithoutEvidence(
  mapping: InteriorMapping,
  docId: string,
): boolean {
  return pairedWithoutProof(mapping, docId) || mapping.byContent.has(docId)
}

/**
 * Whether `mapping` pairs `docId` with another live id on content or count
 * alone, so a deletion of `docId` needs link evidence instead.
 */
function pairedWithoutProof(
  mapping: InteriorMapping | undefined,
  docId: string,
): boolean {
  if (!mapping?.unproven.has(docId)) return false
  const liveId = mapping.get(docId)
  return liveId !== undefined && String(liveId) !== docId
}

/**
 * Whether `mapping` pairs `docId` with another live id on content or count
 * alone, so a link built through the pair is no evidence for it.
 */
function pairedOnGuess(mapping: InteriorMapping, docId: string): boolean {
  const liveId = mapping.get(docId)
  return (
    liveId !== undefined &&
    String(liveId) !== docId &&
    (mapping.unproven.has(docId) || mapping.byContent.has(docId))
  )
}

class InteriorPairing {
  private readonly mapping = new InteriorMapping()

  result(): InteriorMapping {
    const claimed = new Set(this.mapping.values())
    for (const node of this.lives)
      if (!claimed.has(node.id)) this.mapping.unpaired.add(String(node.id))
    return this.mapping
  }
  /**
   * Whether `node` may hold `interior` under another id. LiteGraph renumbers
   * an interior whose saved id another graph holds, and the new id stays
   * after that holder is deleted. On reopen, where the document's deletions
   * are known, a current collision is therefore not required: an interior
   * whose id no live node holds may be under a live id no document node
   * holds, unless a deleted interior could be the one renumbered there.
   */
  private readonly renumbered: (
    interior: DocInterior,
    node: LGraphNode,
  ) => boolean
  private docs: DocInterior[]
  private lives: LGraphNode[]
  private readonly evidenceOf: (node: LGraphNode) => ReadonlySet<string>

  /**
   * `evidenceOf` names the interiors whose document links a live node holds.
   * A live node holding only other interiors' links is not `id`'s, even under
   * `id` (a renumbered seed whose new id a peer's addition reuses).
   */
  constructor(
    docInteriors: readonly DocInterior[],
    liveNodes: readonly LGraphNode[],
    evidenceOf?: (node: LGraphNode) => ReadonlySet<string>,
    removed?: ReadonlySet<string>,
  ) {
    const graph = liveNodes[0]?.graph
    const takenElsewhere = graph
      ? nodeIdsOutside(graph.rootGraph, graph.id)
      : new Set<string>()
    const docIds = new Set(docInteriors.map((interior) => interior.id))
    const liveIds = new Set(liveNodes.map((node) => String(node.id)))
    // A deleted interior no live id holds may be the one renumbered onto
    // `node`, so its replacement must not take it.
    const formerIdsKnown =
      removed !== undefined &&
      [...removed].every((id) => docIds.has(id) || liveIds.has(id))
    this.renumbered = (interior, node) =>
      takenElsewhere.has(interior.id) ||
      (formerIdsKnown &&
        !liveIds.has(interior.id) &&
        !docIds.has(String(node.id)))
    this.evidenceOf = evidenceOf ?? (() => NO_LINK_EVIDENCE)
    const liveById = new Map(liveNodes.map((node) => [String(node.id), node]))
    this.docs = []
    for (const interior of docInteriors) {
      const live = liveById.get(interior.id)
      if (
        !interior.stamped &&
        live &&
        (interior.type === undefined || live.type === interior.type) &&
        !this.ownedElsewhere(live, interior.id)
      )
        this.mapping.set(interior.id, live.id)
      else this.docs.push(interior)
    }
    const claimed = new Set(this.mapping.values())
    this.lives = liveNodes.filter((node) => !claimed.has(node.id))
  }

  private ownedElsewhere(node: LGraphNode, id: string): boolean {
    const ids = this.evidenceOf(node)
    return ids.size > 0 && !ids.has(id)
  }

  /** Live nodes `interior` may pair with: none holds only others' links. */
  private open(interior: DocInterior): LGraphNode[] {
    return this.lives.filter((node) => !this.ownedElsewhere(node, interior.id))
  }

  /**
   * Pairs a document node with the one live node of its type whose links
   * name it and nothing else. Renumbering keeps link ids, so this is positive
   * evidence, unlike count or position.
   */
  pairByLinks(): void {
    for (const interior of this.docs) {
      if (interior.type === undefined) continue
      const node = only(
        this.lives.filter((live) => {
          const ids = this.evidenceOf(live)
          return (
            live.type === interior.type &&
            ids.size === 1 &&
            ids.has(interior.id)
          )
        }),
      )
      if (node) this.pair(interior, node)
    }
  }

  pairInOrder(): void {
    for (const [index, interior] of this.docs.entries()) {
      const node = this.lives.at(index)
      if (node) this.mapping.set(interior.id, node.id)
    }
  }

  /** Pairs every doc node whose content identifies one live node, and back. */
  pairByContent(): void {
    // Resolve mutual unique matches at the strongest score first. A tie at
    // full evidence must stay a tie when considering weaker evidence.
    for (const minimum of [2, 1]) {
      for (const interior of this.docs) {
        const node = only(
          this.open(interior).filter((live) =>
            hasEvidence(interior, live, minimum, this.renumbered),
          ),
        )
        if (node && only(this.contenders(node, minimum)) === interior)
          this.pairOnContent(interior, node)
      }
    }
  }

  /**
   * Position and widgets together identify the node. One of them alone also
   * fits the user's own copy of it. Neither is evidence LiteGraph renumbered
   * it, so a pair under another id is recorded as content-only.
   */
  private pairOnContent(interior: DocInterior, node: LGraphNode): void {
    if (interiorEvidence(interior, node) < 2) {
      this.pairUnproven(interior, node)
      return
    }
    this.pair(interior, node)
    if (String(node.id) !== interior.id) this.mapping.byContent.add(interior.id)
  }

  /**
   * Document nodes with evidence for `node`. A stamped node that reaches it
   * only as a possible renumbering yields to an unstamped seed: the seed was
   * on the canvas when it loaded, and a peer's addition at its position was
   * not, so the addition is built separately instead of hiding the seed.
   */
  private contenders(node: LGraphNode, minimum: number): DocInterior[] {
    const docs = this.docs.filter((doc) =>
      hasEvidence(doc, node, minimum, this.renumbered),
    )
    if (!docs.some((doc) => !doc.stamped)) return docs
    return docs.filter(
      (doc) =>
        !doc.stamped ||
        String(node.id) === doc.id ||
        interiorEvidence(doc, node) === 2,
    )
  }

  /** Pairs an unstamped seed that is the only unpaired node of its type. */
  pairSoleSeeds(): void {
    for (const interior of this.docs) {
      if (interior.stamped || interior.type === undefined) continue
      const sameType = (item: { type?: string }) => item.type === interior.type
      const live = this.open(interior).filter(sameType)
      if (live.length === 1 && this.docs.filter(sameType).length === 1)
        this.pairUnproven(interior, live[0])
    }
  }

  /**
   * Pairs a stamped node the canvas holds under its own id and type when no
   * other unpaired document node has content evidence for that live node. A
   * renumbered seed holding the id still carries its seed's position or
   * widget values, so it is left for the seed.
   */
  pairHeldOwnIds(): void {
    for (const interior of this.docs) {
      if (!interior.stamped || interior.type === undefined) continue
      const live = this.open(interior).find(
        (node) =>
          String(node.id) === interior.id && node.type === interior.type,
      )
      if (
        !live ||
        this.docs.some(
          (doc) => doc !== interior && interiorEvidence(doc, live) > 0,
        )
      )
        continue
      this.pair(interior, live)
    }
  }

  /**
   * Pairs a document node LiteGraph renumbered on load (a node outside the
   * definition holds its id) by type, when it is the only such node of its
   * type left and one live node of that type is left: seeds first, then
   * recovered additions oldest stamp first.
   */
  pairRenumbered({
    recovered,
    stampOf,
    takenElsewhere,
  }: Pick<
    RecoveredPairingInput,
    'recovered' | 'stampOf' | 'takenElsewhere'
  >): void {
    const renumbered = this.docs.filter(
      (doc) => doc.type !== undefined && takenElsewhere.has(doc.id),
    )
    const ordered = [
      ...renumbered.filter((doc) => !recovered.has(doc.id)),
      ...renumbered
        .filter((doc) => recovered.has(doc.id))
        .sort((a, b) => compareOptionalStamps(stampOf(a.id), stampOf(b.id))),
    ]
    for (const interior of ordered) {
      const sameType = (item: { type?: string }) => item.type === interior.type
      const live = this.open(interior).filter(sameType)
      const docs = this.docs.filter(
        (doc) => sameType(doc) && takenElsewhere.has(doc.id),
      )
      if (live.length === 1 && docs.length === 1)
        this.pairUnproven(interior, live[0])
    }
  }

  private pairUnproven(interior: DocInterior, node: LGraphNode): void {
    this.pair(interior, node)
    this.mapping.unproven.add(interior.id)
  }

  private pair(interior: DocInterior, node: LGraphNode): void {
    this.mapping.set(interior.id, node.id)
    this.docs = this.docs.filter((doc) => doc !== interior)
    this.lives = this.lives.filter((live) => live !== node)
  }
}

function hasEvidence(
  interior: DocInterior,
  node: LGraphNode,
  minimum: number,
  renumbered: (interior: DocInterior, node: LGraphNode) => boolean,
): boolean {
  const score = interiorEvidence(interior, node)
  if (score < minimum) return false
  if (!interior.stamped || score === 2) return true
  return (
    hasNoWidgets(interior.widgets) &&
    !serializableWidgets(node).length &&
    (String(node.id) === interior.id || renumbered(interior, node))
  )
}

function hasNoWidgets(widgets: DocInterior['widgets']): boolean {
  if (widgets === undefined) return true
  return Array.isArray(widgets)
    ? widgets.length === 0
    : Object.keys(widgets).length === 0
}

function only<T>(items: readonly T[]): T | undefined {
  return items.length === 1 ? items[0] : undefined
}

interface InteriorAdd<T> {
  subgraph: LGraph
  definitionId: string
  key: string
  entry: T
}

interface InteriorLinkBuild {
  boundaries: BoundaryDeclarations
  subgraph: LGraph
  definitionId: string
  key: string
  link: InteriorLink
  slotNames: ReadonlyMap<string, InteriorSlotNames> | undefined
  rollback: boolean
  reselected: boolean
}

function addInteriorKey(
  keys: Map<string, Set<string>>,
  definitionId: string,
  key: string,
): void {
  const held = keys.get(definitionId) ?? new Set<string>()
  held.add(key)
  keys.set(definitionId, held)
}

function mergeInteriorKeys(
  first: ReadonlyMap<string, ReadonlySet<string>> | undefined,
  second: ReadonlyMap<string, ReadonlySet<string>>,
): ReadonlyMap<string, ReadonlySet<string>> {
  if (!second.size) return first ?? second
  const merged = new Map<string, Set<string>>()
  for (const source of [first ?? new Map(), second])
    for (const [definitionId, keys] of source)
      for (const key of keys) addInteriorKey(merged, definitionId, key)
  return merged
}

interface HeldRecoveryInput {
  subgraph: LGraph
  types: ReadonlyMap<string, string | undefined>
  nodes: ReadonlySet<string> | undefined
  links: ReadonlySet<string> | undefined
  docLinks: ReadonlyMap<string, InteriorLink | null> | undefined
  stampOf: (
    kind: 'interior_node_order' | 'interior_link_order',
    key: string,
  ) => StampKey | undefined
  /** The live node the canvas holds for document interior `key`, if any. */
  liveOf: (key: string) => LGraphNode | undefined
}

/** The recovered node and link keys of one definition this canvas already saw. */
function heldRecoveries({
  subgraph,
  types,
  nodes = new Set(),
  links = new Set(),
  docLinks,
  stampOf,
  liveOf,
}: HeldRecoveryInput): {
  all: boolean
  nodes: Set<string>
  links: Set<string>
} {
  const seen = seenAdditions(
    subgraph,
    types,
    nodes,
    (key) => stampOf('interior_node_order', key),
    liveOf,
  )
  const heldNodes = new Set(
    [...nodes].filter(
      (key) =>
        seen.held.has(key) || seen.covers(stampOf('interior_node_order', key)),
    ),
  )
  const touchesHeld = (link: InteriorLink | null | undefined) =>
    link != null && (seen.held.has(link.origin) || seen.held.has(link.target))
  // A recovered node this reopen builds was never on the saved canvas, so the
  // canvas cannot have seen, or disconnected, a link that ends on it.
  const endsOnRebuilt = (link: InteriorLink | null | undefined) =>
    link != null &&
    [link.origin, link.target].some(
      (key) => nodes.has(key) && !heldNodes.has(key),
    )
  return {
    all: seen.all,
    nodes: heldNodes,
    links: new Set(
      [...links].filter((key) => {
        const link = docLinks?.get(key)
        return (
          (seen.covers(stampOf('interior_link_order', key)) ||
            touchesHeld(link)) &&
          !endsOnRebuilt(link) &&
          !(link && replacesStaleLink(subgraph, link, liveOf))
        )
      }),
    ),
  }
}

/**
 * Whether the canvas holds a different link on the input document `link`
 * feeds. The document holds one link per input, so that live link is one the
 * document replaced, and the canvas never received the replacement: a saved
 * canvas that took it and then lost it locally leaves the input empty.
 */
function replacesStaleLink(
  subgraph: LGraph,
  link: InteriorLink,
  liveOf: (key: string) => LGraphNode | undefined,
): boolean {
  if (link.target === String(SUBGRAPH_OUTPUT_ID)) return false
  const target = liveOf(link.target)
  const liveLinkId = target?.inputs[link.targetSlot]?.link
  if (liveLinkId == null) return false
  const live = subgraph.links.get(liveLinkId)
  if (!live) return false
  const origin =
    link.origin === String(SUBGRAPH_INPUT_ID)
      ? link.origin
      : liveOf(link.origin)?.id
  return (
    origin === undefined ||
    String(live.origin_id) !== origin ||
    live.origin_slot !== link.originSlot
  )
}

interface SeenAdditions {
  /** Every document interior pairs one to one with a live node. */
  all: boolean
  /** Recovered node keys the canvas holds under their own id and type. */
  held: ReadonlySet<string>
  /** Whether an addition with this stamp was delivered to this canvas before. */
  covers: (stamp: StampKey | undefined) => boolean
}

/**
 * What `subgraph` shows it has already seen of a definition's recovered
 * additions. With no recovered node held (link additions between seed nodes
 * only, or nothing held at all) the frontier is empty, except that a canvas
 * whose interiors pair one to one with the document's has seen everything
 * ({@link pairsEveryInterior}): a fresh canvas and
 * a saved one that lost a seed-to-seed link look the same, and the canvas is
 * kept as the user left it.
 */
function seenAdditions(
  subgraph: LGraph,
  types: ReadonlyMap<string, string | undefined>,
  recovered: ReadonlySet<string>,
  stampOf: (key: string) => StampKey | undefined,
  liveOf: (key: string) => LGraphNode | undefined,
): SeenAdditions {
  const all = pairsEveryInterior(subgraph, types, liveOf)
  const held = new Set<string>()
  let frontier: StampKey | undefined
  for (const key of recovered) {
    const live = liveOf(key)
    if (!live || live.type !== types.get(key)) continue
    held.add(key)
    const stamp = stampOf(key)
    if (String(live.id) !== key) continue
    if (stamp && (!frontier || safeCompareStamps(stamp, frontier) > 0))
      frontier = stamp
  }
  return {
    all,
    held,
    covers: (stamp) =>
      all ||
      (stamp !== undefined &&
        frontier !== undefined &&
        safeCompareStamps(stamp, frontier) <= 0),
  }
}

/** What {@link pairRecoveredInteriors} pairs one definition from. */
interface RecoveredPairingInput {
  docInteriors: readonly DocInterior[]
  recovered: ReadonlySet<string>
  liveNodes: readonly LGraphNode[]
  stampOf: (key: string) => StampKey | undefined
  /** Node ids held anywhere in the workflow outside this definition. */
  takenElsewhere: ReadonlySet<string>
  /** Interior ids the document recorded deleting from this definition. */
  removed: ReadonlySet<string>
  /** The interiors whose document links a live node holds. */
  evidenceOf?: (node: LGraphNode) => ReadonlySet<string>
}

/**
 * Pairs a definition's document interiors with the live nodes a reopened
 * canvas holds. A node held under its own id and type pairs with itself. A
 * document node whose id a node outside this definition holds was renumbered
 * by LiteGraph on load, so it pairs by type with a live node no id claimed:
 * seeds first, then recovered additions oldest stamp first, since a saved
 * canvas holds the additions it was delivered before it was saved. Any other
 * document node is unpaired and built if it is still recovered. A live node
 * the document recorded deleting is never paired: pairing a same-type
 * replacement with it would hide the deletion from
 * {@link LiveGraphApplier.absenceFrom}.
 */
function pairRecoveredInteriors({
  docInteriors,
  recovered,
  liveNodes,
  stampOf,
  takenElsewhere,
  removed,
  evidenceOf,
}: RecoveredPairingInput): InteriorMapping {
  const docIds = new Set(docInteriors.map((interior) => interior.id))
  const deleted = (node: LGraphNode) =>
    removed.has(String(node.id)) && !docIds.has(String(node.id))
  const pairing = new InteriorPairing(
    docInteriors,
    liveNodes.filter((node) => !deleted(node)),
    evidenceOf,
    removed,
  )
  pairing.pairByLinks()
  pairing.pairByContent()
  pairing.pairSoleSeeds()
  pairing.pairHeldOwnIds()
  pairing.pairRenumbered({ recovered, stampOf, takenElsewhere })
  const mapping = pairing.result()
  for (const node of liveNodes)
    if (deleted(node)) mapping.unpaired.add(String(node.id))
  return mapping
}

interface DeletedSeedFrame {
  nodeIds: ReadonlySet<string>
  kept: ReadonlyMap<string, string | undefined> | undefined
  types: ReadonlyMap<string, string | undefined> | undefined
  /** The links the document last recorded on each deleted interior. */
  links: ReadonlyMap<string, readonly InteriorLink[]> | undefined
  /** The links the document records now, after this frame. */
  docLinks: ReadonlyMap<string, InteriorLink> | undefined
  slotNames: ReadonlyMap<string, InteriorSlotNames> | undefined
  added: ReadonlySet<string> | undefined
  recovered: ReadonlySet<string> | undefined
}

interface LinkEvidence {
  /** Document links of the definition, keyed by link id. */
  linksById: ReadonlyMap<string, InteriorLink> | undefined
  slotNames: ReadonlyMap<string, InteriorSlotNames> | undefined
  /** The live node a document interior resolves to, if any. */
  resolve: (docId: string) => LGraphNode | null
}

/**
 * Whether live node `liveId` already holds links of `evidence` that name
 * document interior `docId` and no other.
 */
function heldLinksProve(
  subgraph: LGraph,
  liveId: NodeId | undefined,
  docId: string,
  evidence: LinkEvidence,
): boolean {
  const node = liveId === undefined ? null : subgraph.getNodeById(liveId)
  if (!node) return false
  const owners = linkedInteriors(subgraph, node, evidence)
  return owners.size === 1 && owners.has(docId)
}

/**
 * The document interiors whose links live `node` holds: for each live link at
 * `node`, the document link under the same id when `node` holds one end at
 * the slot the document names and the other end is the node, or subgraph IO
 * node, the document names. Renumbering on load keeps link ids, so such a link
 * is positive evidence that `node` is that interior. Only `node`'s own links
 * are read, so this costs its degree, not the definition's link count.
 */
function linkedInteriors(
  subgraph: LGraph,
  node: LGraphNode,
  { linksById, slotNames, resolve }: LinkEvidence,
): Set<string> {
  const owners = new Set<string>()
  if (!linksById?.size) return owners
  const liveId = String(node.id)
  const linkIds = [
    ...node.inputs.map((input) => input.link),
    ...node.outputs.flatMap((output) => output.links ?? []),
  ]
  for (const linkId of linkIds) {
    if (linkId == null) continue
    const live = subgraph.links.get(linkId)
    const link = linksById.get(String(linkId))
    if (!live || !link) continue
    if (
      String(live.target_id) === liveId &&
      live.target_slot ===
        matchedDocumentInputSlot(
          node,
          slotNames?.get(link.target)?.inputs,
          link.targetSlot,
        ) &&
      isDocumentEnd(live.origin_id, link.origin, resolve)
    )
      owners.add(link.target)
    if (
      String(live.origin_id) === liveId &&
      live.origin_slot ===
        liveOutputSlot(
          node,
          slotNames?.get(link.origin)?.outputs,
          link.originSlot,
        ) &&
      isDocumentEnd(live.target_id, link.target, resolve)
    )
      owners.add(link.origin)
  }
  return owners
}

/** The endpoints of a live link, as one comparable string. */
function linkEnds(link: LLink): string {
  return JSON.stringify([
    String(link.origin_id),
    link.origin_slot,
    String(link.target_id),
    link.target_slot,
  ])
}

/** Each definition's live interior links: link id to {@link linkEnds}. */
function liveInteriorLinkEnds(
  rootGraph: LGraph,
): Map<string, Map<string, string>> {
  const held = new Map<string, Map<string, string>>()
  for (const [definitionId, subgraph] of rootGraph.subgraphs) {
    const ends = new Map<string, string>()
    for (const [id, link] of subgraph.links)
      ends.set(String(id), linkEnds(link))
    held.set(definitionId, ends)
  }
  return held
}

/**
 * The document links whose live link `subgraph` already held, between the
 * same endpoints, before this frame wrote.
 */
function linksHeldBefore(
  subgraph: LGraph,
  linksById: ReadonlyMap<string, InteriorLink>,
  held: ReadonlyMap<string, string> | undefined,
): Map<string, InteriorLink> {
  const kept = new Map<string, InteriorLink>()
  if (!held?.size) return kept
  for (const [id, link] of linksById) {
    const live = subgraph.links.get(toLinkId(link.id))
    if (live && held.get(id) === linkEnds(live)) kept.set(id, link)
  }
  return kept
}

/**
 * `linksById` without the links this applier built through a pairing without
 * proof that `subgraph` still holds between the same endpoints.
 */
function withoutUnprovenBuilt(
  subgraph: LGraph,
  linksById: ReadonlyMap<string, InteriorLink>,
  built: ReadonlyMap<string, string> | undefined,
): Map<string, InteriorLink> {
  const kept = new Map(linksById)
  if (!built?.size) return kept
  for (const id of linksById.keys()) {
    const ends = built.get(id)
    const live =
      ends === undefined ? undefined : subgraph.links.get(toLinkId(Number(id)))
    if (live && linkEnds(live) === ends) kept.delete(id)
  }
  return kept
}

/** Document links keyed by link id, the key {@link linkedInteriors} reads. */
function linksByLinkId(
  links: Iterable<InteriorLink> | undefined,
): Map<string, InteriorLink> {
  const byId = new Map<string, InteriorLink>()
  for (const link of links ?? []) byId.set(String(link.id), link)
  return byId
}

/**
 * Indexes each definition's document links by link id on first use, so a
 * frame indexes a definition once however many of its additions collide.
 */
function indexInteriorLinks(
  docLinks: ReadonlyMap<string, ReadonlyMap<string, InteriorLink>>,
): (definitionId: string) => ReadonlyMap<string, InteriorLink> {
  const indexed = new Map<string, Map<string, InteriorLink>>()
  return (definitionId) => {
    let byId = indexed.get(definitionId)
    if (!byId) {
      byId = linksByLinkId(docLinks.get(definitionId)?.values())
      indexed.set(definitionId, byId)
    }
    return byId
  }
}

/** Whether live endpoint `liveId` is document endpoint `docId`. */
function isDocumentEnd(
  liveId: NodeId,
  docId: string,
  resolve: (docId: string) => LGraphNode | null,
): boolean {
  if (
    docId === String(SUBGRAPH_INPUT_ID) ||
    docId === String(SUBGRAPH_OUTPUT_ID)
  )
    return String(liveId) === docId
  const node = resolve(docId)
  return node !== null && String(node.id) === String(liveId)
}

/** What {@link pairDeletedSeeds} pairs one definition's deletions from. */
interface DeletedSeedPairing {
  /** Deleted renumbered seeds no pairing reaches, with their types. */
  seeds: ReadonlyMap<string, string | undefined>
  /** Live nodes no surviving interior is known to hold. */
  candidates: readonly LGraphNode[]
  evidenceOf: (node: LGraphNode) => ReadonlySet<string>
}

/**
 * Pairs deleted renumbered seeds with the live nodes they left. A candidate
 * of a seed's type is that seed when its link evidence names that seed and
 * nothing else, and no other candidate's evidence names it. Link ids survive
 * renumbering, so this holds however many same-type seeds one frame deletes
 * and whichever survivors remain. Count is never evidence: a seed without
 * such a link stays on the canvas, because a same-type node the document
 * never saw, or an unsent local one, looks exactly like it.
 */
function pairDeletedSeeds({
  seeds,
  candidates,
  evidenceOf,
}: DeletedSeedPairing): Map<string, LGraphNode> {
  const named = new Map<string, LGraphNode[]>()
  for (const node of candidates) {
    const ids = evidenceOf(node)
    const [id] = ids
    if (ids.size !== 1 || !seeds.has(id) || seeds.get(id) !== node.type)
      continue
    named.set(id, [...(named.get(id) ?? []), node])
  }
  const removed = new Map<string, LGraphNode>()
  for (const [id, nodes] of named)
    if (nodes.length === 1) removed.set(id, nodes[0])
  return removed
}

/**
 * The live ids the surviving document interiors of a definition already
 * hold. A node added in this frame is new and built later, so it holds
 * nothing, not even a live node under its own id. A paired survivor holds
 * only its paired node.
 */
function survivingClaims(
  subgraph: LGraph,
  mapping: ReadonlyMap<string, NodeId> | undefined,
  { kept, added, recovered }: DeletedSeedFrame,
): Set<string> {
  const claimed = new Set([...(mapping?.values() ?? [])].map(String))
  for (const [id, type] of kept ?? []) {
    const isNew = added?.has(id) && !recovered?.has(id)
    if (isNew || mapping?.get(id) !== undefined) continue
    const live = subgraph.getNodeById(toNodeId(id))
    if (live && (type === undefined || live.type === type))
      claimed.add(String(live.id))
  }
  return claimed
}

/**
 * Whether `mapping` pairs a node `added` in this frame with a live node under
 * another id while the document has `removed` interiors of the definition.
 * That live node may be a deleted node the canvas still holds, such as a
 * renumbered seed whose deletion found no recorded pairing. Pairing them
 * would send the addition's edits to the deleted node and hide its deletion
 * from {@link LiveGraphApplier.absenceFrom}.
 */
function mayHideRemoval(
  mapping: ReadonlyMap<string, NodeId>,
  added: ReadonlySet<string> | undefined,
  removed: ReadonlySet<string>,
): boolean {
  if (!added?.size || !removed.size) return false
  for (const [docId, liveId] of mapping)
    if (added.has(docId) && String(liveId) !== docId) return true
  return false
}

/** The live node of `subgraph` under `liveId`, if any. */
function liveNodeOf(
  subgraph: LGraph,
  liveId: NodeId | undefined,
): LGraphNode | undefined {
  return liveId === undefined
    ? undefined
    : (subgraph.getNodeById(liveId) ?? undefined)
}

/** Ids of the workflow's nodes outside subgraph definition `definitionId`. */
function nodeIdsOutside(rootGraph: LGraph, definitionId: string): Set<string> {
  const ids = new Set(rootGraph.nodes.map((node) => String(node.id)))
  for (const [id, subgraph] of rootGraph.subgraphs) {
    if (id === definitionId) continue
    for (const node of subgraph.nodes) ids.add(String(node.id))
  }
  return ids
}

/** Orders two optional stamps, an unstamped key last. */
function compareOptionalStamps(
  a: StampKey | undefined,
  b: StampKey | undefined,
): number {
  if (a === undefined || b === undefined)
    return Number(a === undefined) - Number(b === undefined)
  return safeCompareStamps(a, b)
}

/**
 * Whether every document interior of the definition pairs with a live node
 * of its type and no live node is left unpaired. Pairing, not a type count,
 * decides this: a same-type replacement of a node the document deleted
 * matches type for type, yet the canvas never saw it.
 */
function pairsEveryInterior(
  subgraph: LGraph,
  types: ReadonlyMap<string, string | undefined>,
  liveOf: (key: string) => LGraphNode | undefined,
): boolean {
  if (subgraph.nodes.length !== types.size) return false
  const paired = new Set<NodeId>()
  for (const [key, type] of types) {
    const live = liveOf(key)
    if (!live || (type !== undefined && live.type !== type)) return false
    paired.add(live.id)
  }
  return paired.size === subgraph.nodes.length
}

function stampKeyOf(value: unknown): StampKey | undefined {
  if (!Array.isArray(value) || value.length < 3) return undefined
  const [counter, actor, opId] = value
  return typeof counter === 'number' &&
    typeof actor === 'string' &&
    typeof opId === 'string'
    ? (value as StampKey)
    : undefined
}

/** Orders two stamps, treating an out-of-domain counter as not after. */
function safeCompareStamps(a: StampKey, b: StampKey): -1 | 0 | 1 {
  try {
    return compareStampKeys(a, b)
  } catch {
    return 0
  }
}

function withoutKeys(
  keys: ReadonlyMap<string, ReadonlySet<string>> | undefined,
  drop: ReadonlyMap<string, ReadonlySet<string>>,
): ReadonlyMap<string, ReadonlySet<string>> | undefined {
  if (!keys || !drop.size) return keys
  const kept = new Map<string, ReadonlySet<string>>()
  for (const [definitionId, ids] of keys) {
    const dropped = drop.get(definitionId)
    const left = dropped ? [...ids].filter((id) => !dropped.has(id)) : [...ids]
    if (left.length > 0) kept.set(definitionId, new Set(left))
  }
  return kept
}

function forEachInteriorAdd<T>(
  graph: LGraph,
  adds: ReadonlyMap<string, ReadonlySet<string>>,
  entries: ReadonlyMap<string, ReadonlyMap<string, T | null>>,
  visit: (add: InteriorAdd<T>) => void,
): void {
  for (const [definitionId, keys] of adds) {
    const subgraph = graph.rootGraph.subgraphs.get(definitionId)
    const held = entries.get(definitionId)
    if (!subgraph || !held) continue
    for (const key of keys) {
      const entry = held.get(key)
      if (entry != null) visit({ subgraph, definitionId, key, entry })
    }
  }
}

function configureBuiltInterior(
  node: LGraphNode,
  info: ISerialisedNode,
  widgets: Record<string, unknown> | readonly unknown[] | undefined,
): void {
  detachSerializedLinks(info)
  if (node.has_errors) {
    if (widgets !== undefined)
      info.widgets_values = widgets as unknown as WidgetValue[]
    node.last_serialization = info
    configureRemoteNode(node, info)
  } else {
    node.configure(info)
  }
}

function isInteriorIoEndpoint(link: InteriorLink): boolean {
  return [link.origin, link.target].some(
    (id) =>
      id === String(SUBGRAPH_INPUT_ID) || id === String(SUBGRAPH_OUTPUT_ID),
  )
}

function recordPosition(
  record: Record<string, unknown>,
): [number, number] | null {
  const pos = record.pos
  if (!Array.isArray(pos) || pos.length < 2) return null
  const [x, y] = [Number(pos[0]), Number(pos[1])]
  return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null
}

function recordWidgets(
  record: Record<string, unknown>,
): Record<string, unknown> | readonly unknown[] | undefined {
  const named = record.widgets_values_named
  if (isPlainObject(named)) return named as Record<string, unknown>
  const positional = record.widgets_values
  if (Array.isArray(positional)) return positional
  return isPlainObject(positional)
    ? (positional as Record<string, unknown>)
    : undefined
}

function inputFedBy(
  graph: LGraph,
  target: LGraphNode,
  targetSlot: number,
  origin: LGraphNode,
  originSlot: number,
): boolean {
  const linkId = target.inputs[targetSlot]?.link
  if (linkId == null) return false
  const link = graph.links.get(linkId)
  return link?.origin_id === origin.id && link.origin_slot === originSlot
}

function unclaimedLiveId(
  mapping: InteriorMapping,
  nodeId: string,
): NodeId | undefined {
  if (mapping.unpaired.has(nodeId)) return
  const liveId = toNodeId(nodeId)
  for (const claimed of mapping.values()) if (claimed === liveId) return
  return liveId
}

/** The live id of document interior `nodeId` under `mapping`. */
function liveIdOfDoc(
  mapping: InteriorMapping | undefined,
  nodeId: string,
): NodeId | undefined {
  if (!mapping) return toNodeId(nodeId)
  // A document id with no mapping is, by the single-namespace contract, the
  // echo of a node this tab added itself (document id === live id). Ids a
  // mapping already claims are refused, so a renumbered node is never hit.
  // A peer reusing an unclaimed live id for a different node would break the
  // contract; edits still type-check against the live node.
  return mapping.get(nodeId) ?? unclaimedLiveId(mapping, nodeId)
}

/**
 * Whether document interior `docId` is held under its own id: recorded so, or
 * unrecorded (an echo of this tab's own add) with a live node of `type` under
 * that id that no recorded pairing claims.
 */
function keepsOwnId(
  mapping: InteriorMapping,
  subgraph: LGraph | undefined,
  docId: string,
  type: string | undefined,
): boolean {
  const paired = mapping.get(docId)
  if (paired !== undefined) return String(paired) === docId
  const liveId = unclaimedLiveId(mapping, docId)
  return (
    liveId !== undefined &&
    type !== undefined &&
    subgraph?.getNodeById(liveId)?.type === type
  )
}

function permitsInteriorTranslation(
  rootGraph: LGraph,
  definitionId: string,
  mapping: InteriorMapping,
  docId: string,
  liveId: string,
  liveType: string,
  docTypes: ReadonlyMap<string, string | undefined>,
): boolean {
  // LiteGraph renumbers an interior only when a node outside the definition
  // holds its id. Without that collision, or a pairing proven by links or by
  // the load that renumbered it, the pairing may be a guess: a count, a
  // position, or a replacement with the seed's position and widgets.
  if (
    renumberedWithoutEvidence(mapping, docId) &&
    (!heldOutsideDefinition(rootGraph, definitionId, docId) ||
      String(
        rootGraph.subgraphs
          .get(definitionId)
          ?.loadedNodeIds?.get(toNodeId(docId)),
      ) !== liveId)
  )
    return false
  const subgraph = rootGraph.subgraphs.get(definitionId)
  for (const [otherId, type] of docTypes) {
    if (otherId === docId || type !== liveType) continue
    if (!keepsOwnId(mapping, subgraph, otherId, type)) return false
  }
  return true
}

/**
 * Whether a node outside definition `definitionId` holds live id `id`. Node
 * ids are unique across the root graph and every definition, so that is the
 * collision that makes LiteGraph renumber an interior on load.
 */
function heldOutsideDefinition(
  rootGraph: LGraph,
  definitionId: string,
  id: string,
): boolean {
  const nodeId = toNodeId(id)
  if (rootGraph.getNodeById(nodeId)) return true
  for (const [otherId, subgraph] of rootGraph.subgraphs)
    if (otherId !== definitionId && subgraph.getNodeById(nodeId)) return true
  return false
}

/** The document id of live interior `liveId` under `mapping`. */
function docIdOfLive(
  mapping: InteriorMapping | undefined,
  liveId: string,
): string | undefined {
  if (!mapping) return liveId
  for (const [docId, mapped] of mapping)
    if (String(mapped) === liveId) return docId
  return mapping.has(liveId) || mapping.unpaired.has(liveId)
    ? undefined
    : liveId
}

/** Whether `live` joins the same nodes and slots as document `link`. */
function joinsInteriorLink(
  live: LLink,
  link: InteriorLink,
  slotNames: ReadonlyMap<string, InteriorSlotNames> | undefined,
  resolve: (docId: string) => LGraphNode | null,
): boolean {
  if (isInteriorIoEndpoint(link)) return false
  const origin = resolve(link.origin)
  const target = resolve(link.target)
  if (!origin || !target) return false
  return (
    live.origin_id === origin.id &&
    live.target_id === target.id &&
    live.origin_slot ===
      liveOutputSlot(
        origin,
        slotNames?.get(link.origin)?.outputs,
        link.originSlot,
      ) &&
    live.target_slot ===
      matchedDocumentInputSlot(
        target,
        slotNames?.get(link.target)?.inputs,
        link.targetSlot,
      )
  )
}

/** A definition's document-to-live pairing, and whether a frame recorded it. */
interface DefinitionPairing {
  mapping: InteriorMapping | undefined
  recorded: boolean
}

const NOTHING_REMOVED: RemovedInteriors = {
  nodes: new Set(),
  links: new Set(),
}

/**
 * Whether every live interior of `subgraph` pairs with a document interior of
 * the same type, and if not, whether the document recorded deleting one that
 * does not. A pairing no frame recorded never accepts a live interior whose
 * own id the document deleted as some other document interior.
 */
function interiorNodeAbsence(
  subgraph: LGraph,
  pairing: DefinitionPairing,
  docTypes: ReadonlyMap<string, string | undefined> | undefined,
  removed: ReadonlySet<string>,
): DocumentAbsence {
  let absence: DocumentAbsence = 'none'
  for (const node of subgraph.nodes) {
    const liveId = String(node.id)
    const docId = docIdOfLive(pairing.mapping, liveId)
    const type = docId === undefined ? undefined : docTypes?.get(docId)
    const present =
      docId !== undefined &&
      docTypes?.has(docId) === true &&
      (type === undefined || type === node.type) &&
      (pairing.recorded || docId === liveId || !removed.has(liveId))
    if (present) continue
    if (
      removed.has(docId ?? liveId) ||
      (!pairing.recorded && removed.has(liveId))
    )
      return 'removed'
    absence = 'unconfirmed'
  }
  return absence
}

/** A definition's slot names in document order: interior nodes and its IO. */
interface DefinitionSlotNames {
  nodes: ReadonlyMap<string, InteriorSlotNames> | undefined
  inputs: readonly string[]
  outputs: readonly string[]
}

/**
 * Whether every live interior link of `subgraph` joins the endpoints and
 * slots of some document link. Links are matched by what they join, not by
 * id: the canvas re-mints ids for subgraph input links and on collisions. An
 * unmatched live link counts as `removed` only when the document recorded
 * deleting a link under its id, or deleting the document link a frame of
 * this document recorded it as holding (`deletedPairings`, live id to join),
 * while it still joins the same endpoints and slots.
 */
function interiorLinkAbsence(
  subgraph: Subgraph,
  mapping: InteriorMapping | undefined,
  docLinks: ReadonlyMap<string, InteriorLink> | undefined,
  names: DefinitionSlotNames,
  removed: ReadonlySet<string>,
  deletedPairings: ReadonlyMap<string, string>,
): DocumentAbsence {
  const resolve = (docId: string) => {
    const liveId = liveIdOfDoc(mapping, docId)
    return liveId === undefined ? null : (subgraph.getNodeById(liveId) ?? null)
  }
  const joined = new Set<string>()
  for (const link of docLinks?.values() ?? []) {
    const key = liveJoinOfDocLink(link, subgraph, names, resolve)
    if (key !== undefined) joined.add(key)
  }
  let absence: DocumentAbsence = 'none'
  for (const live of subgraph.links.values()) {
    const key = liveJoinKey(live)
    if (joined.has(key)) continue
    const liveId = String(live.id)
    if (removed.has(liveId) || deletedPairings.get(liveId) === key)
      return 'removed'
    absence = 'unconfirmed'
  }
  return absence
}

/**
 * An interior link the canvas holds under another id than the document:
 * the document entry `item` under `docKey`, held by live link `liveId`
 * joining `join`.
 */
interface LinkPairing {
  definitionId: string
  docKey: string
  item: DocItemId
  liveId: LinkId
  join: string
}

function itemKeyOf(item: DocItemId): string {
  return `${item.client}:${item.clock}`
}

/** One definition of one document, as {@link LinkPairing}s are kept. */
interface PairingScope {
  doc: Y.Doc
  definitionId: string
  subgraph: Subgraph
  itemIds: ReadonlyMap<string, DocItemId>
  present: ReadonlyMap<string, InteriorLink> | undefined
}

/**
 * Whether `pairing` still proves a link: its document entry is the latest
 * under its key, and either still present or deleted by someone else while
 * the canvas holds the paired link on the recorded endpoints and slots.
 */
function pairingHolds(
  scope: PairingScope,
  pairing: LinkPairing,
  ownDeletions: DeleteSet | undefined,
): boolean {
  const current = scope.itemIds.get(pairing.docKey)
  if (!current || !sameItem(current, pairing.item)) return false
  if (scope.present?.has(pairing.docKey)) return true
  const live = scope.subgraph.links.get(pairing.liveId)
  if (!live || liveJoinKey(live) !== pairing.join) return false
  const id = Y.createID(pairing.item.client, pairing.item.clock)
  return !(ownDeletions && Y.isDeleted(ownDeletions, id))
}

/**
 * The live interior under document id `docId` itself, of the document's
 * type when it names one; never a node paired by position or type.
 */
function identityNode(
  subgraph: Subgraph,
  types: ReadonlyMap<string, string | undefined> | undefined,
  docId: string,
): LGraphNode | null {
  const node = subgraph.getNodeById(toNodeId(docId))
  if (!node || String(node.id) !== docId) return null
  const type = types?.get(docId)
  return type === undefined || type === node.type ? node : null
}

/** Whether `doc`'s history holds item `item`, live or deleted. */
function holdsItem(doc: Y.Doc, item: DocItemId): boolean {
  return Y.getState(doc.store, item.client) > item.clock
}

function sameItem(a: DocItemId, b: DocItemId): boolean {
  return a.client === b.client && a.clock === b.clock
}

function removeInteriorLink(subgraph: Subgraph, live: LLink): void {
  const output =
    live.target_id === SUBGRAPH_OUTPUT_ID
      ? subgraph.outputs.at(live.target_slot)
      : undefined
  if (output?.linkIds.includes(live.id)) output.disconnect()
  else subgraph.removeLink(live.id)
}

function liveJoinKey(live: LLink): string {
  return joinKey(
    live.origin_id,
    live.origin_slot,
    live.target_id,
    live.target_slot,
  )
}

/** Ids of every definition the root graph instances, nested ones included. */
function reachableDefinitionIds(rootGraph: LGraph): Set<string> {
  const visited = new Set<string>()
  const pending = referencedDefinitionIds(rootGraph, rootGraph.nodes)
  for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
    if (visited.has(id)) continue
    visited.add(id)
    const subgraph = rootGraph.subgraphs.get(id)
    if (subgraph)
      pending.push(...referencedDefinitionIds(rootGraph, subgraph.nodes))
  }
  return visited
}

function joinKey(
  origin: NodeId,
  originSlot: number,
  target: NodeId,
  targetSlot: number,
): string {
  return JSON.stringify([origin, originSlot, target, targetSlot])
}

/**
 * The live index of document IO slot `slot`, by name when the document names
 * it, since the canvas may order a definition's IO differently.
 */
function liveIoSlot(
  live: readonly { name: string }[],
  documentNames: readonly string[],
  slot: number,
): number {
  const name = documentNames.at(slot)
  if (name === undefined) return slot
  const matches = live.flatMap((candidate, index) =>
    candidate.name === name ? [index] : [],
  )
  const declared = documentNames.filter((candidate) => candidate === name)
  // A name declared more than once cannot pick one slot; keep the index.
  if (matches.length > 1 || declared.length > 1) return slot
  return matches.at(0) ?? -1
}

/**
 * The live endpoints and slots document `link` names, or undefined when they
 * do not resolve. Lookup only: a missing autogrow input is not grown.
 */
function liveJoinOfDocLink(
  link: InteriorLink,
  subgraph: Subgraph,
  names: DefinitionSlotNames,
  resolve: (docId: string) => LGraphNode | null,
): string | undefined {
  const slotNames = names.nodes
  const fromInput = link.origin === String(SUBGRAPH_INPUT_ID)
  const toOutput = link.target === String(SUBGRAPH_OUTPUT_ID)
  const origin = fromInput ? null : resolve(link.origin)
  const target = toOutput ? null : resolve(link.target)
  const originId = fromInput ? SUBGRAPH_INPUT_ID : origin?.id
  const targetId = toOutput ? SUBGRAPH_OUTPUT_ID : target?.id
  const originSlot = origin
    ? liveOutputSlot(
        origin,
        slotNames?.get(link.origin)?.outputs,
        link.originSlot,
      )
    : liveIoSlot(subgraph.inputs, names.inputs, link.originSlot)
  const targetSlot = target
    ? matchedDocumentInputSlot(
        target,
        slotNames?.get(link.target)?.inputs,
        link.targetSlot,
      )
    : liveIoSlot(subgraph.outputs, names.outputs, link.targetSlot)
  if (originId === undefined || targetId === undefined) return undefined
  if (originSlot < 0 || targetSlot < 0) return undefined
  return joinKey(originId, originSlot, targetId, targetSlot)
}

/** Ids of the subgraph definitions `nodes` instance. */
function referencedDefinitionIds(
  rootGraph: LGraph,
  nodes: readonly LGraphNode[],
): string[] {
  return nodes
    .filter((node) => node.isSubgraphNode())
    .map((node) => node.type)
    .filter((type) => rootGraph.subgraphs.has(type))
}

type InteriorSyncTargets = Map<string, Map<string, ReadonlySet<string> | 'all'>>

function interiorSyncTargets(
  granular: InteriorChanges | undefined,
  full: ReadonlySet<string> | undefined,
  docInteriors: ReturnType<typeof readSubgraphInteriorWidgets>,
): InteriorSyncTargets {
  const targets: InteriorSyncTargets = new Map()
  if (granular) {
    for (const [definitionId, nodes] of granular) {
      targets.set(definitionId, new Map(nodes))
    }
  }
  if (full) {
    for (const definitionId of full) {
      const nodes = targets.get(definitionId) ?? new Map()
      for (const nodeId of docInteriors.get(definitionId)?.keys() ?? []) {
        if (!nodes.has(nodeId)) nodes.set(nodeId, 'all')
      }
      targets.set(definitionId, nodes)
    }
  }
  return targets
}

function docNamesState(shape: DocPromotedWidgets | null): string {
  if (shape === null) return 'no_doc_node'
  if (shape.promotedNames === undefined) return 'no_definition'
  return shape.promotedNames === null ? 'unreadable' : 'read'
}

/** The first kinds and a `+N` omitted count, so a long array cannot exhaust the diagnostic budget. */
function hostValueKinds(values: readonly unknown[]): string[] {
  const kinds = values.slice(0, MAX_SHAPED_ELEMENTS).map(hostValueKind)
  const omitted = values.length - kinds.length
  if (omitted > 0) kinds.push(`+${omitted}`)
  return kinds
}

/** The shape of one opaque host value, never the value itself. */
function hostValueKind(value: unknown): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'array'
  if (typeof value === 'string')
    return isValueControlMode(value) ? 'control' : 'string'
  return typeof value
}

/** Legacy `properties.proxyWidgets` entries the document still carries; null when absent or unreadable. */
function legacyProxyWidgetCount(docNode: Y.Map<unknown>): number | null {
  const properties = plain(docNode.get('properties'))
  if (typeof properties !== 'object' || properties === null) return null
  let proxyWidgets: unknown = (properties as Record<string, unknown>)
    .proxyWidgets
  if (typeof proxyWidgets === 'string') {
    try {
      proxyWidgets = JSON.parse(proxyWidgets)
    } catch {
      return null
    }
  }
  return Array.isArray(proxyWidgets) ? proxyWidgets.length : null
}

function hostNameCounts(
  shape: DocPromotedWidgets | null,
  livePromotedNames: readonly string[],
  liveDeclaredNames: readonly string[],
): Record<string, unknown> {
  const counts = {
    docNames: docNamesState(shape),
    docDeclaredCount: shape?.declaredNames.length ?? null,
    livePromotedCount: livePromotedNames.length,
    liveDeclaredCount: liveDeclaredNames.length,
  }
  const docNames = shape?.promotedNames
  if (!docNames) return counts
  const livePromoted = new Set(livePromotedNames)
  const liveDeclared = new Set(liveDeclaredNames)
  const docOnly = docNames.filter((name) => !livePromoted.has(name))
  const docNameSet = new Set(docNames)
  return {
    ...counts,
    docPromotedCount: docNames.length,
    docDistinctPromotedCount: docNameSet.size,
    docOnlyCount: docOnly.length,
    docOnlyDeclaredLiveCount: docOnly.filter((name) => liveDeclared.has(name))
      .length,
    liveMissingFromDocCount: livePromotedNames.filter(
      (name) => !docNameSet.has(name),
    ).length,
  }
}

function promotedInputs(node: LGraphNode): INodeInputSlot[] {
  return promotedHostInputs(node).map(({ input }) => input)
}

function subgraphHostInstances(
  graph: LGraph,
  definitionId: string,
): LGraphNode[] {
  const hosts: LGraphNode[] = []
  const seen = new Set<LGraphNode>()
  const visit = (nodes: readonly LGraphNode[]): void => {
    for (const node of nodes) {
      if (seen.has(node)) continue
      seen.add(node)
      if (node.isSubgraphNode() && node.subgraph.id === definitionId) {
        hosts.push(node)
      }
    }
  }
  visit(graph.rootGraph.nodes)
  for (const subgraph of graph.rootGraph.subgraphs.values())
    visit(subgraph.nodes)
  return hosts
}

function promotedInputKeys(node: LGraphNode): string[] {
  return promotedInputs(node).map(
    (input) => input.widgetId ?? `host-owned:${input.name}`,
  )
}

/** Host widget values by promoted-input name; a positional list is read in promoted-input order. */
function hostWidgetEntries(
  promoted: readonly INodeInputSlot[],
  widgets: DocNode['widgets'],
): [string, unknown][] {
  if (Array.isArray(widgets))
    return promoted.map((input, index) => [input.name, widgets[index]])
  return Object.entries(widgets ?? {})
}

function captureWidgetValue(
  node: LGraphNode,
  widget: IBaseWidget,
  mirrorProperty = true,
): () => void {
  const previous = widget.value
  const property = widget.options.property
  if (!mirrorProperty || !property || node.properties[property] === undefined)
    return () => {
      widget.value = previous
    }
  const previousProperty = node.properties[property]
  return () => {
    widget.value = previous
    node.setProperty(property, previousProperty)
  }
}

function writeWidgetValue(
  node: LGraphNode,
  widget: IBaseWidget,
  value: WidgetValue,
  mirrorProperty = true,
): () => void {
  const rollback = captureWidgetValue(node, widget, mirrorProperty)
  const property = widget.options.property
  widget.value = value
  if (mirrorProperty && property && node.properties[property] !== undefined)
    node.setProperty(property, value)
  return rollback
}

function applyFlags(
  node: LGraphNode,
  flags: INodeFlags,
  keys?: ReadonlySet<string>,
): void {
  const edited = (key: string) =>
    !keys || keys.has('flags') || keys.has(`flags.${key}`)
  if (edited('collapsed') && node.collapsed !== !!flags.collapsed)
    node.collapse(true)
  if (edited('pinned') && node.pinned !== !!flags.pinned)
    node.pin(!!flags.pinned)
  for (const [key, value] of Object.entries({ ...node.flags, ...flags })) {
    if (['ghost', 'collapsed', 'pinned'].includes(key) || !edited(key)) continue
    if (key in flags) {
      Object.assign(node.flags, { [key]: value })
    } else {
      Reflect.deleteProperty(node.flags, key)
    }
  }
}

function applyProperties(
  node: LGraphNode,
  properties: ISerialisedNode['properties'],
): void {
  for (const [key, value] of Object.entries(properties ?? {})) {
    if (node.properties[key] !== value) node.setProperty(key, value)
  }
  if (node.isSubgraphNode() && !(HIDDEN_INPUTS_PROPERTY in (properties ?? {})))
    node.setProperty(HIDDEN_INPUTS_PROPERTY, [])
}

function applyAppearance(
  node: LGraphNode,
  source: ISerialisedNode,
  edited: (key: string) => boolean,
): void {
  const target = (key: 'color' | 'bgcolor') =>
    edited(key) ? (source[key] ?? node[key]) : node[key]
  const color = target('color')
  const bgcolor = target('bgcolor')
  if (node.color !== color || node.bgcolor !== bgcolor) {
    const option = Object.values(LGraphCanvas.node_colors).find(
      (option) => option.color === color && option.bgcolor === bgcolor,
    )
    if (option) node.setColorOption(option)
  }
  for (const key of SYNCED_APPEARANCE_FIELDS.filter(edited)) {
    const value = source[key]
    if (value !== undefined && node[key] !== value) {
      Object.assign(node, { [key]: value })
    }
  }
}

/**
 * Root ids the document owns. Definitions register before the frame's root
 * nodes and links exist live, so id deduplication has to be told about them
 * or it hands a definition interior an id the root graph is about to need.
 */
function docRootIds(doc: Y.Doc): { nodeIds: NodeId[]; linkIds: number[] } {
  const nodeIds: NodeId[] = []
  nodesMap(doc).forEach((_, id) => nodeIds.push(toNodeId(id)))
  const linkIds: number[] = []
  linksMap(doc).forEach((_, key) => {
    const id = parseLinkId(key)
    if (id !== undefined) linkIds.push(id)
  })
  return { nodeIds, linkIds }
}

function nestedDefinitionFailure(
  definition: ExportedSubgraph,
  failed: ReadonlySet<string>,
): Error | undefined {
  if (!definition.nodes?.some(({ type }) => failed.has(type))) return undefined
  return new Error(
    `Agent subgraph definition ${definition.id} nests a definition that failed to register`,
  )
}

function tryCreateSubgraphs(
  rootGraph: LGraph,
  definitions: ExportedSubgraph[],
  reserved: { nodeIds: NodeId[]; linkIds: number[] },
): unknown {
  try {
    withNamedValuesRestore(() =>
      rootGraph.createSubgraphs(definitions, reserved),
    )
    return undefined
  } catch (cause) {
    const halfBuilt = definitions.flatMap(
      (definition) => rootGraph.subgraphs.get(definition.id) ?? [],
    )
    if (halfBuilt.length === 0) return cause
    try {
      rootGraph.releaseSubgraphs(halfBuilt)
    } catch (rollbackCause) {
      return new AggregateError(
        [cause, rollbackCause],
        'Agent subgraph definitions failed to register and roll back',
        { cause },
      )
    }
    return cause
  }
}

/**
 * Definitions carry interior widget values by name
 * (`widgets_values_named`); `configure` only reads them while the
 * `namedValuesRestore` flag is set, so set it for the definition alone.
 */
function withNamedValuesRestore<T>(fn: () => T): T {
  const previous = LiteGraph.namedValuesRestore
  LiteGraph.namedValuesRestore = true
  try {
    return fn()
  } finally {
    LiteGraph.namedValuesRestore = previous
  }
}
