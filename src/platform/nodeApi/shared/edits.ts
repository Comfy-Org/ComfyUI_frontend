import type { LGraph } from '@/lib/litegraph/src/LGraph'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import type {
  ComfyLinks,
  ComfyNodeEdits,
  ComfySlotEdits,
  ComfyWidgetEdits,
  DispatchFailureReason,
  DispatchResult,
  DocumentReader,
  DocumentUid,
  GraphOp,
  JsonValue,
  NodeId,
  NodeInit,
  NodeMode,
  Point,
  Size,
  SlotId,
  SlotInit,
  SlotPatch,
  SlotRef,
  SlotSide
} from '@/platform/extApi/types'

import {
  activeRoot,
  documentOfRoot,
  idOf,
  resolveMember,
  resolveNode
} from './identities'
import { snapshotEditInput } from '@/platform/extApi/graphOpInput'
import { isSavableJsonValue } from '@/platform/extApi/schema'

import { invalidArgumentText } from './invalidArgument'
import { nodeRecord } from './records'
import { reportWarning } from './reportWarning'
import {
  editRefusal,
  inOneStep,
  runningPack,
  remoteCheckpoint
} from './runningAs'

type Refusal = Extract<DispatchResult, { ok: false }>
type ReaderOf = (uid: DocumentUid) => DocumentReader | undefined

interface NodeTarget {
  readonly reader: DocumentReader
  readonly uid: DocumentUid
  readonly nodeId: NodeId
  readonly graph: LGraph
  readonly node: LGraphNode
}

interface SlotTarget extends NodeTarget {
  readonly side: SlotSide
  readonly ref: SlotRef
}

const NEW_NODE = 'pending:new'
const NODE_MODES: ReadonlySet<unknown> = new Set(['always', 'never', 'bypass'])
const SLOT_PATCH_KEYS: ReadonlySet<string> = new Set(['name', 'label', 'type'])
const NODE_INIT_KEYS: ReadonlySet<string> = new Set([
  'doc',
  'graphId',
  'title',
  'position'
])
const reportedArguments = new Set<string>()
let readerOf: ReaderOf = () => undefined

/** Tells the id functions how to reach the host's reader of an open document. */
export function provideDocumentReaders(of: ReaderOf): void {
  readerOf = of
}

function refusal(reason: DispatchFailureReason, message: string): Refusal {
  return {
    ok: false,
    failedIndex: 0,
    reason,
    message,
    stage: 'check',
    createdNodes: {}
  }
}

function badArgument(
  member: string,
  needed: string,
  received: unknown
): Refusal {
  const message = invalidArgumentText(member, needed, received)
  const key = `${runningPack() ?? ''}\u0000${member}`
  if (!reportedArguments.has(key)) {
    reportedArguments.add(key)
    reportWarning('node_api_invalid_edit', message)
  }
  return refusal('invalid_edit', message)
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isPoint(value: unknown): value is Point {
  return isRecord(value) && Number.isFinite(value.x) && Number.isFinite(value.y)
}

function isSize(value: unknown): value is Size {
  return (
    isRecord(value) &&
    Number.isFinite(value.width) &&
    Number.isFinite(value.height) &&
    Number(value.width) >= 0 &&
    Number(value.height) >= 0
  )
}

function isOptional(value: unknown, test: (field: unknown) => boolean) {
  return value === undefined || test(value)
}

function isString(value: unknown): value is string {
  return typeof value === 'string'
}

function isNodeInit(value: unknown): value is NodeInit {
  return (
    isRecord(value) &&
    Object.keys(value).every((key) => NODE_INIT_KEYS.has(key)) &&
    isOptional(value.doc, isString) &&
    isOptional(value.graphId, isString) &&
    isOptional(value.title, isString) &&
    isOptional(value.position, isPoint)
  )
}

function nodeTarget(member: string, id: unknown): NodeTarget | Refusal {
  if (!isString(id)) return badArgument(member, 'a NodeId', id)
  const found = resolveNode(id)
  const nodeId = found && idOf(found.node)
  if (!found || !nodeId) {
    return refusal('entity_not_found', `${member}: node "${id}" is gone.`)
  }
  const uid = documentOfRoot(found.graph.rootGraph)
  const reader = readerOf(uid)
  return reader
    ? { reader, uid, nodeId, ...found }
    : refusal('document_closed', `${member}: the node's document is closed.`)
}

function memberTarget(
  member: string,
  id: unknown,
  kind: 'widget' | 'slot'
):
  | (NodeTarget & { readonly owner: ReturnType<typeof resolveMember> })
  | Refusal {
  const needed = kind === 'widget' ? 'a WidgetId' : 'a SlotId'
  if (!isString(id)) return badArgument(member, needed, id)
  const owner = resolveMember(id)
  if (owner?.member.kind !== kind) {
    return refusal('entity_not_found', `${member}: ${kind} "${id}" is gone.`)
  }
  const target = nodeTarget(member, owner.nodeId)
  return 'reason' in target ? target : { ...target, owner }
}

function widgetTarget(
  member: string,
  id: unknown
): (NodeTarget & { readonly name: string }) | Refusal {
  const target = memberTarget(member, id, 'widget')
  if ('reason' in target) return target
  const found = target.owner?.member
  return found?.kind === 'widget'
    ? { ...target, name: found.name }
    : refusal('entity_not_found', `${member}: widget "${String(id)}" is gone.`)
}

function slotTarget(member: string, id: unknown): SlotTarget | Refusal {
  const target = memberTarget(member, id, 'slot')
  if ('reason' in target) return target
  const found = target.owner?.member
  return found?.kind === 'slot'
    ? { ...target, side: found.side, ref: found.ref }
    : refusal('entity_not_found', `${member}: slot "${String(id)}" is gone.`)
}

function gated<Value>(
  member: string,
  run: (...args: unknown[]) => DispatchResult<Value>
): (...args: unknown[]) => DispatchResult<Value> {
  return (...args) => {
    const locked = !remoteCheckpoint() && editRefusal(member)
    if (locked) return refusal(locked.reason, locked.message)
    let values: unknown[]
    try {
      values = args.map(snapshotEditInput)
    } catch {
      return badArgument(member, 'readable arguments', undefined)
    }
    return run(...values)
  }
}

function onNode(
  member: string,
  id: unknown,
  ops: (target: NodeTarget) => readonly GraphOp[] | Refusal
): DispatchResult {
  const target = nodeTarget(member, id)
  if ('reason' in target) return target
  const list = ops(target)
  return 'reason' in list ? list : target.reader.dispatch(list)
}

function setFields(
  member: string,
  id: unknown,
  fields: Omit<Extract<GraphOp, { op: 'setNodeFields' }>, 'op' | 'nodeId'>
): DispatchResult {
  return onNode(member, id, ({ nodeId }) => [
    { op: 'setNodeFields', nodeId, ...fields }
  ])
}

function checkedField<T>(
  member: string,
  needed: string,
  value: unknown,
  test: (value: unknown) => value is T,
  write: (value: T) => DispatchResult
): DispatchResult {
  return test(value) ? write(value) : badArgument(member, needed, value)
}

function isTextOrNull(value: unknown): value is string | null {
  return value === null || isString(value)
}

function isBoolean(value: unknown): value is boolean {
  return typeof value === 'boolean'
}

function isNodeMode(value: unknown): value is NodeMode {
  return NODE_MODES.has(value)
}

function activeDocument(): DocumentUid | undefined {
  const root = activeRoot()
  return root && documentOfRoot(root)
}

function addNode(type: unknown, init?: unknown): DispatchResult<NodeId> {
  if (!isString(type)) return badArgument('nodes.add', 'a node type', type)
  if (init !== undefined && !isNodeInit(init)) {
    return badArgument(
      'nodes.add',
      'an init of doc, graphId, title and position',
      init
    )
  }
  const uid = init?.doc ?? activeDocument()
  const reader = uid && readerOf(uid)
  if (!reader)
    return refusal('document_closed', 'nodes.add: no document is open.')
  const result = reader.dispatch([
    {
      op: 'addNode',
      type,
      graphId: init?.graphId,
      title: init?.title,
      position: init?.position,
      tempId: NEW_NODE
    }
  ])
  const { [NEW_NODE]: value, ...createdNodes } = result.createdNodes
  return result.ok
    ? { ...result, createdNodes, value }
    : { ...result, createdNodes }
}

function fittedHeight({ nodeId, node }: NodeTarget): readonly GraphOp[] {
  const size = { width: node.size[0], height: node.computeSize()[1] }
  return [{ op: 'resizeNodes', resizes: [{ nodeId, size }] }]
}

/** `comfy.nodes` edits: each one dispatch on the node's document, refusals as data. */
export const nodeEdits: ComfyNodeEdits = Object.freeze({
  add: gated('nodes.add', addNode),
  remove: gated('nodes.remove', (id: unknown) =>
    onNode('nodes.remove', id, ({ nodeId }) => [{ op: 'removeNode', nodeId }])
  ),
  setTitle: gated('nodes.setTitle', (id: unknown, title: unknown) =>
    checkedField('nodes.setTitle', 'a title string', title, isString, (t) =>
      setFields('nodes.setTitle', id, { title: t })
    )
  ),
  setMode: gated('nodes.setMode', (id: unknown, mode: unknown) =>
    checkedField(
      'nodes.setMode',
      'always, never or bypass',
      mode,
      isNodeMode,
      (m) => setFields('nodes.setMode', id, { mode: m })
    )
  ),
  setCollapsed: gated('nodes.setCollapsed', (id: unknown, collapsed: unknown) =>
    checkedField(
      'nodes.setCollapsed',
      'true or false',
      collapsed,
      isBoolean,
      (c) => setFields('nodes.setCollapsed', id, { collapsed: c })
    )
  ),
  setColor: gated('nodes.setColor', (id: unknown, color: unknown) =>
    checkedField(
      'nodes.setColor',
      'a colour or null',
      color,
      isTextOrNull,
      (c) => setFields('nodes.setColor', id, { color: c })
    )
  ),
  setBgColor: gated('nodes.setBgColor', (id: unknown, color: unknown) =>
    checkedField(
      'nodes.setBgColor',
      'a colour or null',
      color,
      isTextOrNull,
      (c) => setFields('nodes.setBgColor', id, { bgColor: c })
    )
  ),
  setPosition: gated('nodes.setPosition', (id: unknown, position: unknown) =>
    checkedField(
      'nodes.setPosition',
      'a point { x, y }',
      position,
      isPoint,
      (p) =>
        onNode('nodes.setPosition', id, ({ nodeId }) => [
          { op: 'moveNodes', moves: [{ nodeId, position: p }] }
        ])
    )
  ),
  setSize: gated('nodes.setSize', (id: unknown, size: unknown) =>
    checkedField(
      'nodes.setSize',
      'a size { width, height }',
      size,
      isSize,
      (s) =>
        onNode('nodes.setSize', id, ({ nodeId }) => [
          { op: 'resizeNodes', resizes: [{ nodeId, size: s }] }
        ])
    )
  ),
  fitHeight: gated('nodes.fitHeight', (id: unknown) =>
    onNode('nodes.fitHeight', id, fittedHeight)
  ),
  setProperty: gated(
    'nodes.setProperty',
    (id: unknown, name: unknown, value: unknown) =>
      checkedField(
        'nodes.setProperty',
        'a property name',
        name,
        isString,
        (n) =>
          checkedField(
            'nodes.setProperty',
            'a savable value',
            value,
            isSavableJsonValue,
            (v) =>
              onNode('nodes.setProperty', id, ({ nodeId }) => [
                { op: 'setProperty', nodeId, name: n, value: v }
              ])
          )
      )
  ),
  deleteLegacyProperty: gated(
    'nodes.deleteLegacyProperty',
    (id: unknown, key: unknown) =>
      checkedField(
        'nodes.deleteLegacyProperty',
        'a property key',
        key,
        isString,
        (k) =>
          onNode('nodes.deleteLegacyProperty', id, ({ nodeId }) => [
            { op: 'deleteLegacyProperty', nodeId, key: k }
          ])
      )
  )
})

function onWidget(
  member: string,
  id: unknown,
  op: (target: NodeTarget & { readonly name: string }) => GraphOp
): DispatchResult {
  const target = widgetTarget(member, id)
  return 'reason' in target ? target : target.reader.dispatch([op(target)])
}

function setWidgetOptions(
  member: string,
  id: unknown,
  patch: Readonly<Record<string, JsonValue>>
): DispatchResult {
  return onWidget(member, id, ({ nodeId, name }) => ({
    op: 'setWidgetOptions',
    nodeId,
    name,
    patch
  }))
}

/** `comfy.widgets` edits: each one dispatch on the widget's document. */
export const widgetEdits: ComfyWidgetEdits = Object.freeze({
  setValue: gated('widgets.setValue', (id: unknown, value: unknown) =>
    checkedField(
      'widgets.setValue',
      'a savable value',
      value,
      isSavableJsonValue,
      (v) =>
        onWidget('widgets.setValue', id, ({ nodeId, name }) => ({
          op: 'setWidgetValues',
          nodeId,
          values: { [name]: v }
        }))
    )
  ),
  setLabel: gated('widgets.setLabel', (id: unknown, label: unknown) =>
    checkedField(
      'widgets.setLabel',
      'a label or null',
      label,
      isTextOrNull,
      (l) => setWidgetOptions('widgets.setLabel', id, { label: l })
    )
  ),
  setOption: gated(
    'widgets.setOption',
    (id: unknown, key: unknown, value: unknown) =>
      checkedField('widgets.setOption', 'an option key', key, isString, (k) =>
        checkedField(
          'widgets.setOption',
          'a savable value',
          value,
          isSavableJsonValue,
          (v) => setWidgetOptions('widgets.setOption', id, { [k]: v })
        )
      )
  ),
  remove: gated('widgets.remove', (id: unknown) =>
    onWidget('widgets.remove', id, ({ nodeId, name }) => ({
      op: 'removeWidget',
      nodeId,
      name
    }))
  )
})

function isSide(value: unknown): value is SlotSide {
  return value === 'input' || value === 'output'
}

function isSlotInit(value: unknown): value is SlotInit {
  return isRecord(value) && isString(value.name) && isString(value.type)
}

function isSlotPatch(value: unknown): value is SlotPatch {
  return (
    isRecord(value) &&
    Object.keys(value).every((key) => SLOT_PATCH_KEYS.has(key)) &&
    isOptional(value.name, isString) &&
    isOptional(value.label, isTextOrNull) &&
    isOptional(value.type, isString)
  )
}

function addSlot(
  nodeId: unknown,
  side: unknown,
  slot: unknown
): DispatchResult<SlotId> {
  if (!isSide(side)) return badArgument('slots.add', 'input or output', side)
  if (!isSlotInit(slot)) {
    return badArgument('slots.add', 'a slot { name, type }', slot)
  }
  const target = nodeTarget('slots.add', nodeId)
  if ('reason' in target) return target
  const op = side === 'input' ? 'addInput' : 'addOutput'
  const index = (side === 'input' ? target.node.inputs : target.node.outputs)
    .length
  const result = target.reader.dispatch([
    { op, nodeId: target.nodeId, name: slot.name, type: slot.type }
  ])
  if (!result.ok) return result
  const record = nodeRecord(target.graph, target.node)
  const slots = side === 'input' ? record?.inputs : record?.outputs
  return { ...result, value: slots?.[index]?.id }
}

function onSlot(
  member: string,
  id: unknown,
  op: (target: SlotTarget) => GraphOp
): DispatchResult {
  const target = slotTarget(member, id)
  return 'reason' in target ? target : target.reader.dispatch([op(target)])
}

/** `comfy.slots` edits: each one dispatch on the slot's document. */
export const slotEdits: ComfySlotEdits = Object.freeze({
  add: gated('slots.add', addSlot),
  remove: gated('slots.remove', (id: unknown) =>
    onSlot('slots.remove', id, ({ nodeId, side, ref }) => ({
      op: side === 'input' ? 'removeInput' : 'removeOutput',
      nodeId,
      slot: ref
    }))
  ),
  patch: gated('slots.patch', (id: unknown, patch: unknown) =>
    checkedField(
      'slots.patch',
      'a patch of name, label and type',
      patch,
      isSlotPatch,
      (p) =>
        onSlot('slots.patch', id, ({ nodeId, side, ref }) => ({
          op: 'patchSlot',
          nodeId,
          side,
          slot: ref,
          patch: p
        }))
    )
  )
})

function sidedSlot(
  member: string,
  id: unknown,
  side: SlotSide
): SlotTarget | Refusal {
  const target = slotTarget(member, id)
  if ('reason' in target || target.side === side) return target
  return badArgument(member, `the SlotId of an ${side}`, id)
}

function connect(outputSlotId: unknown, inputSlotId: unknown): DispatchResult {
  const output = sidedSlot('links.connect', outputSlotId, 'output')
  if ('reason' in output) return output
  const input = sidedSlot('links.connect', inputSlotId, 'input')
  if ('reason' in input) return input
  if (output.uid !== input.uid) {
    return badArgument(
      'links.connect',
      'two slots of one document',
      inputSlotId
    )
  }
  return output.reader.dispatch([
    {
      op: 'connect',
      source: { nodeId: output.nodeId, slot: output.ref },
      target: { nodeId: input.nodeId, slot: input.ref }
    }
  ])
}

/** `comfy.links` edits: LiteGraph decides whether a link may be made. */
export const linkEdits: ComfyLinks = Object.freeze({
  connect: gated('links.connect', connect),
  disconnect: gated('links.disconnect', (inputSlotId: unknown) => {
    const input = sidedSlot('links.disconnect', inputSlotId, 'input')
    if ('reason' in input) return input
    return input.reader.dispatch([
      {
        op: 'disconnect',
        target: { nodeId: input.nodeId, slot: input.ref }
      }
    ])
  })
})

function isSyncCallback(fn: unknown): boolean {
  try {
    return (
      typeof fn === 'function' &&
      Object.prototype.toString.call(fn) !== '[object AsyncFunction]'
    )
  } catch {
    return false
  }
}

/**
 * A batch opens a local undo step. Refuse it during remote updates and restores
 * before calling user code. Only direct dispatch can validate a complete list of
 * remote layout operations against the affected document and checkpoint.
 */
export function batch<T>(fn: () => T): T | undefined {
  const candidate: unknown = fn
  if (!isSyncCallback(candidate)) {
    badArgument('batch', 'a synchronous function', candidate)
    return undefined
  }
  if (editRefusal('batch')) return undefined
  return inOneStep(fn)
}
