import { invariant } from 'es-toolkit'
import { isJsonValue } from './schema'
import {
  ActionBar,
  AppChrome,
  Defs,
  NodeBadge,
  NodeMeta,
  NodePresentation,
  NodePreview,
  NodeProgress,
  Selection,
  Slots,
  TopBarBadges,
  WORKSPACE,
  WidgetPresentation,
  Widgets
} from './tokens'
import type {
  ActionBarButtonSpec,
  AppChromePatch,
  ComponentTarget,
  ComponentToken,
  DeferredCommandBuffer,
  DialogSpec,
  DocumentUid,
  EditCtx,
  EditSource,
  EntityForTarget,
  EntityId,
  EntityRefForTarget,
  ExecCtx,
  GroupId,
  JsonValue,
  LinkId,
  LinkRecord,
  LoadCtx,
  NodeBadgeSpec,
  NodeDefSummary,
  NodeExecutionMode,
  NodeId,
  NodeMetaValue,
  NodePresentationSpec,
  NodePreviewValue,
  NodeProgressInput,
  NodeProgressValue,
  NodeQueryFilter,
  NodeQueryFilterBase,
  NodeRef,
  NodeSpec,
  PendingNodeId,
  PresentCtx,
  ResourceToken,
  SettingToken,
  SidebarTabSpec,
  SlotDecorationSpec,
  ToastMessage,
  TopBarBadgeSpec,
  WidgetPatchFor,
  WidgetPresentationSpec,
  WidgetValue,
  WorldReader
} from './types'

/** Maximum number of local edit re-entry passes allowed per commit before halting oscillation. */
export const MAX_LOCAL_EDIT_PASSES = 4

const NODE_SPEC_WIDGET_PREFIX = '__nodeSpec:widgets:'

const WIDGET_VISIBILITY_RANK: Readonly<
  Record<NonNullable<WidgetPresentationSpec['state']>, number>
> = {
  visible: 0,
  disabled: 1,
  hidden: 2
}

const VALID_EXECUTION_MODES = new Set<NodeExecutionMode>([
  'always',
  'mute',
  'bypass',
  'never'
])

/**
 * Runtime phase-isolation guard for ephemeral contexts (`PresentCtx.set`, `ExecCtx.set`).
 * Throws when an untyped JS caller attempts to write a persisted (`persist !== false`) token.
 */
export function assertEphemeralToken(
  token: ComponentToken<unknown>,
  contextName: string,
  packId?: string
): void {
  const persistFlag: unknown = (token as { readonly persist?: unknown }).persist
  if (persistFlag === false) return
  const packSuffix = packId ? ` (pack "${packId}")` : ''
  const hint =
    contextName === 'PresentCtx.set' ? ' Use ctx.requestEdit() instead.' : ''
  invariant(
    false,
    `[extApiEcs] ${contextName}() forbids persisted component "${token.id}"${packSuffix}.${hint}`
  )
}

function compareIds(a: string, b: string): number {
  if (a < b) return -1
  if (a > b) return 1
  return 0
}

function isNonNullObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!isNonNullObject(value) || Array.isArray(value)) {
    return false
  }
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

function arraysEqual(
  a: readonly unknown[],
  b: readonly unknown[],
  depth: number
): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (!valuesEqual(a[i], b[i], depth + 1)) return false
  }
  return true
}

function plainObjectsEqual(
  a: Record<string, unknown>,
  b: Record<string, unknown>,
  depth: number
): boolean {
  const keysA = Object.keys(a)
  const keysB = Object.keys(b)
  if (keysA.length !== keysB.length) return false
  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(b, key)) return false
    if (!valuesEqual(a[key], b[key], depth + 1)) return false
  }
  return true
}

function valuesEqual(a: unknown, b: unknown, depth = 0): boolean {
  if (Object.is(a, b)) return true
  if (depth > 16 || !isNonNullObject(a) || !isNonNullObject(b)) return false
  if (Array.isArray(a) && Array.isArray(b)) {
    return arraysEqual(a, b, depth)
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    return plainObjectsEqual(a, b, depth)
  }
  return false
}

interface NodeSpecTokenInfo {
  readonly isNodeSpecWidgets: boolean
  readonly storageId: string
  readonly specType?: string
}

function inspectToken(token: ComponentToken<unknown>): NodeSpecTokenInfo {
  if (token.id.startsWith(NODE_SPEC_WIDGET_PREFIX)) {
    return {
      isNodeSpecWidgets: true,
      storageId: Widgets.id,
      specType: token.id.slice(NODE_SPEC_WIDGET_PREFIX.length) || undefined
    }
  }
  const tagged = token as ComponentToken<unknown> & {
    readonly __nodeSpecWidgets?: boolean
    readonly __nodeSpecType?: string
  }
  if (tagged.__nodeSpecWidgets) {
    return {
      isNodeSpecWidgets: true,
      storageId: Widgets.id,
      specType:
        typeof tagged.__nodeSpecType === 'string'
          ? tagged.__nodeSpecType
          : undefined
    }
  }
  if (token.id === Widgets.id && token.schema !== undefined) {
    return {
      isNodeSpecWidgets: true,
      storageId: Widgets.id
    }
  }
  return {
    isNodeSpecWidgets: false,
    storageId: token.id
  }
}

// ---------------------------------------------------------------------------
// Component Storage & Presentation Reducer Types
// ---------------------------------------------------------------------------

interface ComponentEntry<T = unknown> {
  value: T
  addedTick: number
  changedTick: number
  persist: boolean
}

export interface ChangedPersistedEntry {
  readonly componentId: string
  readonly entity: EntityId
  readonly value: unknown
  readonly added: boolean
}

export interface ResolvedNodeBadge {
  readonly key: string
  readonly packId: string
  readonly badgeId: string
  readonly spec: NodeBadgeSpec
}

export interface MergedAppChrome {
  readonly actionBarButtons: readonly ActionBarButtonSpec[]
  readonly topBarBadges: readonly TopBarBadgeSpec[]
  readonly sidebarTabs: readonly SidebarTabSpec[]
}

interface StoredBadgeEntry {
  readonly packId: string
  readonly badgeId: string
  readonly spec: NodeBadgeSpec
  readonly source: 'present' | 'exec'
}

// ---------------------------------------------------------------------------
// Deferred Command Buffer & Preflight Validator
// ---------------------------------------------------------------------------

export type DeferredCommandOp =
  | {
      readonly type: 'spawnNode'
      readonly pendingId: PendingNodeId
      readonly nodeType: string
      readonly position?: readonly [number, number]
      readonly title?: string
      readonly widgets?: Readonly<Record<string, WidgetValue>>
    }
  | {
      readonly type: 'removeNode'
      readonly nodeId: NodeId
    }
  | {
      readonly type: 'setWidgets'
      readonly nodeId: NodeRef
      readonly patch: Readonly<Record<string, WidgetValue>>
      readonly coalesceKey?: string
    }
  | {
      readonly type: 'addInput'
      readonly nodeId: NodeRef
      readonly slot: {
        readonly name: string
        readonly type: string
        readonly label?: string
      }
    }
  | {
      readonly type: 'removeInput'
      readonly nodeId: NodeRef
      readonly slotName: string
    }
  | {
      readonly type: 'addOutput'
      readonly nodeId: NodeRef
      readonly slot: {
        readonly name: string
        readonly type: string
        readonly label?: string
      }
    }
  | {
      readonly type: 'removeOutput'
      readonly nodeId: NodeRef
      readonly slotName: string
    }
  | {
      readonly type: 'connect'
      readonly from: {
        readonly nodeId: NodeRef
        readonly slot: number | string
      }
      readonly to: { readonly nodeId: NodeRef; readonly slot: number | string }
    }
  | {
      readonly type: 'disconnect'
      readonly linkId: LinkId
    }
  | {
      readonly type: 'setMode'
      readonly nodeId: NodeRef
      readonly mode: NodeExecutionMode
    }
  | {
      readonly type: 'setNodeTitle'
      readonly nodeId: NodeRef
      readonly title: string
    }
  | {
      readonly type: 'setNodePosition'
      readonly nodeId: NodeRef
      readonly x: number
      readonly y: number
    }
  | {
      readonly type: 'setNodeSize'
      readonly nodeId: NodeRef
      readonly width: number
      readonly height: number
    }
  | {
      readonly type: 'setNodeColors'
      readonly nodeId: NodeRef
      readonly colors: {
        readonly color?: string | null
        readonly bgcolor?: string | null
      }
    }
  | {
      readonly type: 'setNodeMeta'
      readonly nodeId: NodeRef
      readonly patch: {
        readonly title?: string
        readonly color?: string | null
        readonly bgcolor?: string | null
        readonly pinned?: boolean
        readonly collapsed?: boolean
      }
    }
  | {
      readonly type: 'setComponent'
      readonly entity: EntityId | PendingNodeId
      readonly token: ComponentToken<unknown>
      readonly value: unknown
    }
  | {
      readonly type: 'deleteLegacyProperty'
      readonly nodeId: NodeId
      readonly key: string
    }
  | {
      readonly type: 'spawnGroup'
      readonly groupId: GroupId
      readonly title: string
      readonly x: number
      readonly y: number
      readonly width: number
      readonly height: number
      readonly color?: string
    }
  | {
      readonly type: 'fitGroup'
      readonly groupId: GroupId
      readonly padding?: number
    }
  | {
      readonly type: 'setGroupNodes'
      readonly groupId: GroupId
      readonly nodeIds: readonly NodeId[]
    }
  | {
      readonly type: 'centerOn'
      readonly nodeId: NodeRef
    }
  | {
      readonly type: 'selectNodes'
      readonly nodeIds: readonly NodeRef[]
    }
  | {
      readonly type: 'notify'
      readonly message: ToastMessage
    }
  | {
      readonly type: 'openDialog'
      readonly spec: DialogSpec
    }
  | {
      readonly type: 'queuePrompt'
      readonly targetNodeIds?: readonly NodeId[]
    }

export type CommandValidationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: string; readonly message: string }

/** Records deferred graph and host mutations without mutating the world mid-system. */
export class EcsCommandBuffer implements DeferredCommandBuffer {
  private readonly opsList: DeferredCommandOp[] = []
  private pendingNodeCounter = 0
  private pendingGroupCounter = 0

  get ops(): readonly DeferredCommandOp[] {
    return this.opsList
  }

  get length(): number {
    return this.opsList.length
  }

  drain(): DeferredCommandOp[] {
    return this.opsList.splice(0, this.opsList.length)
  }

  spawnNode<S extends Record<string, JsonValue> = Record<string, JsonValue>>(
    typeOrSpec: string | NodeSpec<S>,
    opts?: {
      readonly position?: readonly [number, number]
      readonly title?: string
      readonly widgets?: Partial<S>
    }
  ): PendingNodeId<S> {
    this.pendingNodeCounter += 1
    const pendingId = `pending:${this.pendingNodeCounter}` as PendingNodeId<S>
    const nodeType =
      typeof typeOrSpec === 'string' ? typeOrSpec : typeOrSpec.type
    this.opsList.push({
      type: 'spawnNode',
      pendingId,
      nodeType,
      position: opts?.position,
      title: opts?.title,
      widgets: opts?.widgets as
        | Readonly<Record<string, WidgetValue>>
        | undefined
    })
    return pendingId
  }

  removeNode(nodeId: NodeId): void {
    this.opsList.push({ type: 'removeNode', nodeId })
  }

  setWidgets<S = unknown>(
    nodeId: NodeRef<S>,
    patch: WidgetPatchFor<S>,
    opts?: { readonly coalesceKey?: string }
  ): void {
    this.opsList.push({
      type: 'setWidgets',
      nodeId,
      patch: { ...(patch as Readonly<Record<string, WidgetValue>>) },
      coalesceKey: opts?.coalesceKey
    })
  }

  addInput(
    nodeId: NodeRef,
    slot: {
      readonly name: string
      readonly type: string
      readonly label?: string
    }
  ): void {
    this.opsList.push({ type: 'addInput', nodeId, slot: { ...slot } })
  }

  removeInput(nodeId: NodeRef, slotName: string): void {
    this.opsList.push({ type: 'removeInput', nodeId, slotName })
  }

  addOutput(
    nodeId: NodeRef,
    slot: {
      readonly name: string
      readonly type: string
      readonly label?: string
    }
  ): void {
    this.opsList.push({ type: 'addOutput', nodeId, slot: { ...slot } })
  }

  removeOutput(nodeId: NodeRef, slotName: string): void {
    this.opsList.push({ type: 'removeOutput', nodeId, slotName })
  }

  connect(
    from: { readonly nodeId: NodeRef; readonly slot: number | string },
    to: { readonly nodeId: NodeRef; readonly slot: number | string }
  ): void {
    this.opsList.push({
      type: 'connect',
      from: { ...from },
      to: { ...to }
    })
  }

  disconnect(linkId: LinkId): void {
    this.opsList.push({ type: 'disconnect', linkId })
  }

  setMode(nodeId: NodeRef, mode: NodeExecutionMode): void {
    this.opsList.push({ type: 'setMode', nodeId, mode })
  }

  setNodeTitle(nodeId: NodeRef, title: string): void {
    this.opsList.push({ type: 'setNodeTitle', nodeId, title })
  }

  setNodePosition(nodeId: NodeRef, x: number, y: number): void {
    this.opsList.push({ type: 'setNodePosition', nodeId, x, y })
  }

  setNodeSize(nodeId: NodeRef, width: number, height: number): void {
    this.opsList.push({ type: 'setNodeSize', nodeId, width, height })
  }

  setNodeColors(
    nodeId: NodeRef,
    colors: { readonly color?: string | null; readonly bgcolor?: string | null }
  ): void {
    this.opsList.push({ type: 'setNodeColors', nodeId, colors: { ...colors } })
  }

  setNodeMeta(
    nodeId: NodeRef,
    patch: {
      readonly title?: string
      readonly color?: string | null
      readonly bgcolor?: string | null
      readonly pinned?: boolean
      readonly collapsed?: boolean
    }
  ): void {
    this.opsList.push({ type: 'setNodeMeta', nodeId, patch: { ...patch } })
  }

  setComponent<T, Target extends ComponentTarget>(
    entity: EntityRefForTarget<Target>,
    token: ComponentToken<T, boolean, Target>,
    value: T | undefined
  ): void {
    this.opsList.push({
      type: 'setComponent',
      entity,
      token,
      value
    })
  }

  deleteLegacyProperty(nodeId: NodeId, key: string): void {
    this.opsList.push({ type: 'deleteLegacyProperty', nodeId, key })
  }

  spawnGroup(opts: {
    readonly title: string
    readonly x: number
    readonly y: number
    readonly width: number
    readonly height: number
    readonly color?: string
  }): GroupId {
    this.pendingGroupCounter += 1
    const groupId = `pending-group:${this.pendingGroupCounter}` as GroupId
    this.opsList.push({
      type: 'spawnGroup',
      groupId,
      title: opts.title,
      x: opts.x,
      y: opts.y,
      width: opts.width,
      height: opts.height,
      color: opts.color
    })
    return groupId
  }

  fitGroup(groupId: GroupId, padding?: number): void {
    this.opsList.push({ type: 'fitGroup', groupId, padding })
  }

  setGroupNodes(groupId: GroupId, nodeIds: readonly NodeId[]): void {
    this.opsList.push({
      type: 'setGroupNodes',
      groupId,
      nodeIds: [...nodeIds]
    })
  }

  centerOn(nodeId: NodeRef): void {
    this.opsList.push({ type: 'centerOn', nodeId })
  }

  selectNodes(nodeIds: readonly NodeRef[]): void {
    this.opsList.push({ type: 'selectNodes', nodeIds: [...nodeIds] })
  }

  notify(msg: ToastMessage): void {
    this.opsList.push({ type: 'notify', message: msg })
  }

  openDialog(spec: DialogSpec): void {
    this.opsList.push({ type: 'openDialog', spec })
  }

  queuePrompt(opts?: { readonly targetNodeIds?: readonly NodeId[] }): void {
    this.opsList.push({
      type: 'queuePrompt',
      targetNodeIds: opts?.targetNodeIds ? [...opts.targetNodeIds] : undefined
    })
  }

  /** Returns the restricted Phase 1 (`load`) command surface. */
  asLoadCommandSurface(): LoadCtx['cmd'] {
    return {
      deleteLegacyProperty: (nodeId, key) =>
        this.deleteLegacyProperty(nodeId, key),
      setWidgets: (nodeId, patch, opts) => this.setWidgets(nodeId, patch, opts),
      addInput: (nodeId, slot) => this.addInput(nodeId, slot),
      removeInput: (nodeId, slotName) => this.removeInput(nodeId, slotName),
      addOutput: (nodeId, slot) => this.addOutput(nodeId, slot),
      removeOutput: (nodeId, slotName) => this.removeOutput(nodeId, slotName),
      connect: (from, to) => this.connect(from, to),
      disconnect: (linkId) => this.disconnect(linkId),
      setComponent: (entity, token, value) =>
        this.setComponent(entity, token, value)
    }
  }

  /** Returns the Phase 2 (`edit`) deferred command surface without exposing buffer internals. */
  asEditCommandSurface(): DeferredCommandBuffer {
    return {
      spawnNode: (typeOrSpec, opts) => this.spawnNode(typeOrSpec, opts),
      removeNode: (nodeId) => this.removeNode(nodeId),
      setWidgets: (nodeId, patch, opts) => this.setWidgets(nodeId, patch, opts),
      addInput: (nodeId, slot) => this.addInput(nodeId, slot),
      removeInput: (nodeId, slotName) => this.removeInput(nodeId, slotName),
      addOutput: (nodeId, slot) => this.addOutput(nodeId, slot),
      removeOutput: (nodeId, slotName) => this.removeOutput(nodeId, slotName),
      connect: (from, to) => this.connect(from, to),
      disconnect: (linkId) => this.disconnect(linkId),
      setMode: (nodeId, mode) => this.setMode(nodeId, mode),
      setNodeTitle: (nodeId, title) => this.setNodeTitle(nodeId, title),
      setNodePosition: (nodeId, x, y) => this.setNodePosition(nodeId, x, y),
      setNodeSize: (nodeId, width, height) =>
        this.setNodeSize(nodeId, width, height),
      setNodeColors: (nodeId, colors) => this.setNodeColors(nodeId, colors),
      setNodeMeta: (nodeId, patch) => this.setNodeMeta(nodeId, patch),
      setComponent: (entity, token, value) =>
        this.setComponent(entity, token, value),
      deleteLegacyProperty: (nodeId, key) =>
        this.deleteLegacyProperty(nodeId, key),
      spawnGroup: (opts) => this.spawnGroup(opts),
      fitGroup: (groupId, padding) => this.fitGroup(groupId, padding),
      setGroupNodes: (groupId, nodeIds) => this.setGroupNodes(groupId, nodeIds),
      centerOn: (nodeId) => this.centerOn(nodeId),
      selectNodes: (nodeIds) => this.selectNodes(nodeIds),
      notify: (msg) => this.notify(msg),
      openDialog: (spec) => this.openDialog(spec),
      queuePrompt: (opts) => this.queuePrompt(opts)
    }
  }
}

function failValidation(
  code: string,
  message: string
): CommandValidationResult {
  return { ok: false, code, message }
}

function validateWidgetsPatch(
  patch: Readonly<Record<string, WidgetValue>>
): CommandValidationResult | undefined {
  for (const [key, val] of Object.entries(patch)) {
    if (val !== undefined && !isJsonValue(val)) {
      return failValidation(
        'INVALID_WIDGET_VALUE',
        `Widget "${key}" has a non-savable JSON value`
      )
    }
  }
  return undefined
}

interface ValidationState {
  readonly liveNodes: Set<string>
  readonly liveGroups: Set<string>
  readonly liveLinks: Set<string>
  readonly liveInputSlots: Map<string, Set<string>>
  readonly liveOutputSlots: Map<string, Set<string>>
}

type OpOf<K extends DeferredCommandOp['type']> = Extract<
  DeferredCommandOp,
  { readonly type: K }
>

type OpValidator<K extends DeferredCommandOp['type']> = (
  state: ValidationState,
  op: OpOf<K>,
  index: number
) => CommandValidationResult | undefined

function createValidationState(world: EcsWorld): ValidationState {
  const liveInputSlots = new Map<string, Set<string>>()
  const liveOutputSlots = new Map<string, Set<string>>()
  for (const nodeId of world.nodes) {
    const slots = world.get(nodeId, Slots)
    liveInputSlots.set(
      nodeId,
      new Set(slots ? slots.inputs.map((s) => s.name) : [])
    )
    liveOutputSlots.set(
      nodeId,
      new Set(slots ? slots.outputs.map((s) => s.name) : [])
    )
  }
  return {
    liveNodes: new Set<string>(world.nodes),
    liveGroups: new Set<string>(world.groups),
    liveLinks: new Set<string>(world.links.keys()),
    liveInputSlots,
    liveOutputSlots
  }
}

function isFinitePoint(x: number, y: number): boolean {
  return Number.isFinite(x) && Number.isFinite(y)
}

function isPositiveFinite(value: number): boolean {
  return Number.isFinite(value) && value > 0
}

function requireLiveNode(
  state: ValidationState,
  nodeId: string,
  index: number,
  label: string
): CommandValidationResult | undefined {
  if (state.liveNodes.has(nodeId)) return undefined
  return failValidation(
    'NODE_NOT_FOUND',
    `Op[${index}] ${label} "${nodeId}" does not exist`
  )
}

function requireLiveGroup(
  state: ValidationState,
  groupId: string,
  index: number,
  label: string
): CommandValidationResult | undefined {
  if (state.liveGroups.has(groupId)) return undefined
  return failValidation(
    'GROUP_NOT_FOUND',
    `Op[${index}] ${label} "${groupId}" does not exist`
  )
}

function validateNodeListExists(
  state: ValidationState,
  nodeIds: readonly NodeRef[],
  index: number,
  opName: string
): CommandValidationResult | undefined {
  for (const nodeId of nodeIds) {
    if (!state.liveNodes.has(nodeId)) {
      return failValidation(
        'NODE_NOT_FOUND',
        `Op[${index}] ${opName} references missing node "${nodeId}"`
      )
    }
  }
  return undefined
}

function validateSpawnNodeOp(
  state: ValidationState,
  op: OpOf<'spawnNode'>,
  index: number
): CommandValidationResult | undefined {
  if (!op.nodeType || op.nodeType.trim().length === 0) {
    return failValidation(
      'INVALID_NODE_TYPE',
      `Op[${index}] spawnNode requires a non-empty nodeType`
    )
  }
  if (op.position && !isFinitePoint(op.position[0], op.position[1])) {
    return failValidation(
      'INVALID_POSITION',
      `Op[${index}] spawnNode position must contain finite numbers`
    )
  }
  if (op.widgets) {
    const invalid = validateWidgetsPatch(op.widgets)
    if (invalid) return invalid
  }
  state.liveNodes.add(op.pendingId)
  state.liveInputSlots.set(op.pendingId, new Set())
  state.liveOutputSlots.set(op.pendingId, new Set())
  return undefined
}

function validateRemoveNodeOp(
  state: ValidationState,
  op: OpOf<'removeNode'>,
  index: number
): CommandValidationResult | undefined {
  const missing = requireLiveNode(state, op.nodeId, index, 'removeNode target')
  if (missing) return missing
  state.liveNodes.delete(op.nodeId)
  state.liveInputSlots.delete(op.nodeId)
  state.liveOutputSlots.delete(op.nodeId)
  return undefined
}

function validateSetWidgetsOp(
  state: ValidationState,
  op: OpOf<'setWidgets'>,
  index: number
): CommandValidationResult | undefined {
  const missing = requireLiveNode(state, op.nodeId, index, 'setWidgets target')
  if (missing) return missing
  return validateWidgetsPatch(op.patch)
}

function validateSlotAddition(
  state: ValidationState,
  slotMap: Map<string, Set<string>>,
  nodeId: string,
  slot: { readonly name: string; readonly type: string },
  index: number,
  opName: string
): CommandValidationResult | undefined {
  const missing = requireLiveNode(state, nodeId, index, `${opName} target`)
  if (missing) return missing
  if (!slot.name.trim() || !slot.type.trim()) {
    return failValidation(
      'INVALID_SLOT',
      `Op[${index}] ${opName} requires non-empty slot name and type`
    )
  }
  let slotSet = slotMap.get(nodeId)
  if (!slotSet) {
    slotSet = new Set()
    slotMap.set(nodeId, slotSet)
  }
  if (slotSet.has(slot.name)) {
    return failValidation(
      'DUPLICATE_SLOT',
      `Op[${index}] ${opName} slot "${slot.name}" already exists on "${nodeId}"`
    )
  }
  slotSet.add(slot.name)
  return undefined
}

function validateSlotRemoval(
  state: ValidationState,
  slotMap: Map<string, Set<string>>,
  nodeId: string,
  slotName: string,
  index: number,
  opName: string
): CommandValidationResult | undefined {
  const missing = requireLiveNode(state, nodeId, index, `${opName} target`)
  if (missing) return missing
  if (!slotName.trim()) {
    return failValidation(
      'INVALID_SLOT',
      `Op[${index}] ${opName} requires a non-empty slotName`
    )
  }
  const slotSet = slotMap.get(nodeId)
  if (!slotSet || !slotSet.has(slotName)) {
    return failValidation(
      'SLOT_NOT_FOUND',
      `Op[${index}] ${opName} slot "${slotName}" does not exist on "${nodeId}"`
    )
  }
  slotSet.delete(slotName)
  return undefined
}

function validateAddInputOp(
  state: ValidationState,
  op: OpOf<'addInput'>,
  index: number
): CommandValidationResult | undefined {
  return validateSlotAddition(
    state,
    state.liveInputSlots,
    op.nodeId,
    op.slot,
    index,
    'addInput'
  )
}

function validateRemoveInputOp(
  state: ValidationState,
  op: OpOf<'removeInput'>,
  index: number
): CommandValidationResult | undefined {
  return validateSlotRemoval(
    state,
    state.liveInputSlots,
    op.nodeId,
    op.slotName,
    index,
    'removeInput'
  )
}

function validateAddOutputOp(
  state: ValidationState,
  op: OpOf<'addOutput'>,
  index: number
): CommandValidationResult | undefined {
  return validateSlotAddition(
    state,
    state.liveOutputSlots,
    op.nodeId,
    op.slot,
    index,
    'addOutput'
  )
}

function validateRemoveOutputOp(
  state: ValidationState,
  op: OpOf<'removeOutput'>,
  index: number
): CommandValidationResult | undefined {
  return validateSlotRemoval(
    state,
    state.liveOutputSlots,
    op.nodeId,
    op.slotName,
    index,
    'removeOutput'
  )
}

function validateConnectOp(
  state: ValidationState,
  op: OpOf<'connect'>,
  index: number
): CommandValidationResult | undefined {
  const missingOrigin = requireLiveNode(
    state,
    op.from.nodeId,
    index,
    'connect origin'
  )
  if (missingOrigin) return missingOrigin
  const missingTarget = requireLiveNode(
    state,
    op.to.nodeId,
    index,
    'connect target'
  )
  if (missingTarget) return missingTarget
  if (op.from.nodeId === op.to.nodeId) {
    return failValidation(
      'SELF_CONNECTION',
      `Op[${index}] connect cannot connect node "${op.from.nodeId}" to itself`
    )
  }
  return undefined
}

function validateDisconnectOp(
  state: ValidationState,
  op: OpOf<'disconnect'>,
  index: number
): CommandValidationResult | undefined {
  if (!state.liveLinks.has(op.linkId)) {
    return failValidation(
      'LINK_NOT_FOUND',
      `Op[${index}] disconnect link "${op.linkId}" does not exist`
    )
  }
  state.liveLinks.delete(op.linkId)
  return undefined
}

function validateSetModeOp(
  state: ValidationState,
  op: OpOf<'setMode'>,
  index: number
): CommandValidationResult | undefined {
  const missing = requireLiveNode(state, op.nodeId, index, 'setMode target')
  if (missing) return missing
  if (!VALID_EXECUTION_MODES.has(op.mode)) {
    return failValidation(
      'INVALID_MODE',
      `Op[${index}] setMode received unsupported mode "${op.mode}"`
    )
  }
  return undefined
}

function validateSetNodePositionOp(
  state: ValidationState,
  op: OpOf<'setNodePosition'>,
  index: number
): CommandValidationResult | undefined {
  const missing = requireLiveNode(
    state,
    op.nodeId,
    index,
    'setNodePosition target'
  )
  if (missing) return missing
  if (!isFinitePoint(op.x, op.y)) {
    return failValidation(
      'INVALID_POSITION',
      `Op[${index}] setNodePosition requires finite x and y coordinates`
    )
  }
  return undefined
}

function validateSetNodeSizeOp(
  state: ValidationState,
  op: OpOf<'setNodeSize'>,
  index: number
): CommandValidationResult | undefined {
  const missing = requireLiveNode(state, op.nodeId, index, 'setNodeSize target')
  if (missing) return missing
  if (!isPositiveFinite(op.width) || !isPositiveFinite(op.height)) {
    return failValidation(
      'INVALID_SIZE',
      `Op[${index}] setNodeSize requires positive finite width and height`
    )
  }
  return undefined
}

function validateComponentTarget(
  state: ValidationState,
  op: OpOf<'setComponent'>,
  index: number
): CommandValidationResult | undefined {
  if (op.token.target === 'node') {
    return requireLiveNode(state, op.entity, index, 'setComponent target node')
  }
  if (op.token.target === 'group') {
    return requireLiveGroup(
      state,
      op.entity,
      index,
      'setComponent target group'
    )
  }
  if (op.entity !== WORKSPACE) {
    return failValidation(
      'INVALID_WORKSPACE_ENTITY',
      `Op[${index}] setComponent workspace token "${op.token.id}" requires WORKSPACE entity`
    )
  }
  return undefined
}

function validateSetComponentOp(
  state: ValidationState,
  op: OpOf<'setComponent'>,
  index: number
): CommandValidationResult | undefined {
  const targetFailure = validateComponentTarget(state, op, index)
  if (targetFailure) return targetFailure
  if (op.value !== undefined && op.token.schema) {
    const parsed = op.token.schema.parse(op.value)
    if (!parsed.ok) {
      return failValidation(
        'SCHEMA_VALIDATION_FAILED',
        `Op[${index}] setComponent "${op.token.id}" failed schema validation: ${parsed.error}`
      )
    }
  }
  return undefined
}

function validateDeleteLegacyPropertyOp(
  state: ValidationState,
  op: OpOf<'deleteLegacyProperty'>,
  index: number
): CommandValidationResult | undefined {
  const missing = requireLiveNode(
    state,
    op.nodeId,
    index,
    'deleteLegacyProperty target'
  )
  if (missing) return missing
  if (!op.key.trim()) {
    return failValidation(
      'INVALID_LEGACY_KEY',
      `Op[${index}] deleteLegacyProperty requires a non-empty key`
    )
  }
  return undefined
}

function validateSpawnGroupOp(
  state: ValidationState,
  op: OpOf<'spawnGroup'>,
  index: number
): CommandValidationResult | undefined {
  if (
    !isFinitePoint(op.x, op.y) ||
    !isPositiveFinite(op.width) ||
    !isPositiveFinite(op.height)
  ) {
    return failValidation(
      'INVALID_GROUP_BOUNDS',
      `Op[${index}] spawnGroup requires finite coordinates and positive dimensions`
    )
  }
  state.liveGroups.add(op.groupId)
  return undefined
}

function validateFitGroupOp(
  state: ValidationState,
  op: OpOf<'fitGroup'>,
  index: number
): CommandValidationResult | undefined {
  const missing = requireLiveGroup(state, op.groupId, index, 'fitGroup target')
  if (missing) return missing
  if (op.padding !== undefined && !Number.isFinite(op.padding)) {
    return failValidation(
      'INVALID_PADDING',
      `Op[${index}] fitGroup padding must be a finite number`
    )
  }
  return undefined
}

function validateSetGroupNodesOp(
  state: ValidationState,
  op: OpOf<'setGroupNodes'>,
  index: number
): CommandValidationResult | undefined {
  const missing = requireLiveGroup(
    state,
    op.groupId,
    index,
    'setGroupNodes target'
  )
  if (missing) return missing
  return validateNodeListExists(state, op.nodeIds, index, 'setGroupNodes')
}

function validateQueuePromptOp(
  state: ValidationState,
  op: OpOf<'queuePrompt'>,
  index: number
): CommandValidationResult | undefined {
  if (!op.targetNodeIds) return undefined
  return validateNodeListExists(state, op.targetNodeIds, index, 'queuePrompt')
}

const OP_VALIDATORS: { [K in DeferredCommandOp['type']]: OpValidator<K> } = {
  spawnNode: validateSpawnNodeOp,
  removeNode: validateRemoveNodeOp,
  setWidgets: validateSetWidgetsOp,
  addInput: validateAddInputOp,
  removeInput: validateRemoveInputOp,
  addOutput: validateAddOutputOp,
  removeOutput: validateRemoveOutputOp,
  connect: validateConnectOp,
  disconnect: validateDisconnectOp,
  setMode: validateSetModeOp,
  setNodeTitle: (state, op, i) =>
    requireLiveNode(state, op.nodeId, i, 'setNodeTitle target'),
  setNodePosition: validateSetNodePositionOp,
  setNodeSize: validateSetNodeSizeOp,
  setNodeColors: (state, op, i) =>
    requireLiveNode(state, op.nodeId, i, 'setNodeColors target'),
  setNodeMeta: (state, op, i) =>
    requireLiveNode(state, op.nodeId, i, 'setNodeMeta target'),
  setComponent: validateSetComponentOp,
  deleteLegacyProperty: validateDeleteLegacyPropertyOp,
  spawnGroup: validateSpawnGroupOp,
  fitGroup: validateFitGroupOp,
  setGroupNodes: validateSetGroupNodesOp,
  centerOn: (state, op, i) =>
    requireLiveNode(state, op.nodeId, i, 'centerOn target'),
  selectNodes: (state, op, i) =>
    validateNodeListExists(state, op.nodeIds, i, 'selectNodes'),
  queuePrompt: validateQueuePromptOp,
  notify: () => undefined,
  openDialog: () => undefined
}

function validateSingleOp(
  state: ValidationState,
  op: DeferredCommandOp,
  index: number
): CommandValidationResult | undefined {
  const validator = OP_VALIDATORS[op.type] as (
    state: ValidationState,
    op: DeferredCommandOp,
    index: number
  ) => CommandValidationResult | undefined
  return validator(state, op, index)
}

/**
 * Preflight validation for a deferred command buffer prior to flushing into the host.
 * Simulates pending spawns/removals sequentially so atomic all-or-nothing rollback is guaranteed.
 */
export function validateCommandBuffer(
  world: EcsWorld,
  ops: readonly DeferredCommandOp[]
): CommandValidationResult {
  const state = createValidationState(world)
  for (let i = 0; i < ops.length; i++) {
    const failure = validateSingleOp(state, ops[i], i)
    if (failure) return failure
  }
  return { ok: true }
}

// ---------------------------------------------------------------------------
// Pure Overlap Reducer Helpers
// ---------------------------------------------------------------------------

interface WidgetMergeAcc {
  winningState: WidgetPresentationSpec['state'] | undefined
  winningRank: number
  winningReason: string | undefined
  fallbackReason: string | undefined
  label: string | undefined
  tooltip: string | undefined
  readonly normalizers: ((raw: WidgetValue) => WidgetValue)[]
}

function applyWidgetVisibility(
  acc: WidgetMergeAcc,
  spec: WidgetPresentationSpec
): void {
  if (spec.state === undefined) return
  const rank = WIDGET_VISIBILITY_RANK[spec.state]
  if (rank > acc.winningRank) {
    acc.winningRank = rank
    acc.winningState = spec.state
    acc.winningReason = spec.reason
  } else if (rank === acc.winningRank && spec.reason !== undefined) {
    acc.winningReason = spec.reason
  }
}

function applyWidgetSpecToAcc(
  acc: WidgetMergeAcc,
  spec: WidgetPresentationSpec
): void {
  applyWidgetVisibility(acc, spec)
  if (spec.reason !== undefined) acc.fallbackReason = spec.reason
  if (spec.label !== undefined) acc.label = spec.label
  if (spec.tooltip !== undefined) acc.tooltip = spec.tooltip
  if (typeof spec.normalize === 'function') acc.normalizers.push(spec.normalize)
}

function composeNormalizers(
  normalizers: readonly ((raw: WidgetValue) => WidgetValue)[]
): ((raw: WidgetValue) => WidgetValue) | undefined {
  if (normalizers.length === 0) return undefined
  if (normalizers.length === 1) return normalizers[0]
  return (raw: WidgetValue): WidgetValue => {
    let current = raw
    for (const fn of normalizers) {
      current = fn(current)
    }
    return current
  }
}

function finalizeWidgetSpec(acc: WidgetMergeAcc): WidgetPresentationSpec {
  const result: {
    state?: WidgetPresentationSpec['state']
    reason?: string
    label?: string
    tooltip?: string
    normalize?: (raw: WidgetValue) => WidgetValue
  } = {}
  const reason = acc.winningReason ?? acc.fallbackReason
  const normalize = composeNormalizers(acc.normalizers)
  if (acc.winningState !== undefined) result.state = acc.winningState
  if (reason !== undefined) result.reason = reason
  if (acc.label !== undefined) result.label = acc.label
  if (acc.tooltip !== undefined) result.tooltip = acc.tooltip
  if (normalize !== undefined) result.normalize = normalize
  return result
}

function mergeWidgetSpecsForPacks(
  byPack: ReadonlyMap<string, WidgetPresentationSpec>
): WidgetPresentationSpec {
  const acc: WidgetMergeAcc = {
    winningState: undefined,
    winningRank: -1,
    winningReason: undefined,
    fallbackReason: undefined,
    label: undefined,
    tooltip: undefined,
    normalizers: []
  }
  const packIds = [...byPack.keys()].sort(compareIds)
  for (const packId of packIds) {
    const spec = byPack.get(packId)
    if (spec) applyWidgetSpecToAcc(acc, spec)
  }
  return finalizeWidgetSpec(acc)
}

interface NodePresentationAcc {
  fitHeight: boolean | undefined
  hideOutputImages: boolean | undefined
  resizable: boolean | undefined
  minW: number | undefined
  minH: number | undefined
  tint: string | undefined
  previewText: string | null | undefined
  readonly slotDecorations: SlotDecorationSpec[]
}

function collectSortedPackIds(
  a?: ReadonlyMap<string, unknown>,
  b?: ReadonlyMap<string, unknown>
): string[] {
  const packIdSet = new Set<string>()
  if (a) {
    for (const id of a.keys()) packIdSet.add(id)
  }
  if (b) {
    for (const id of b.keys()) packIdSet.add(id)
  }
  return [...packIdSet].sort(compareIds)
}

function mergeNodePresentationFlags(
  acc: NodePresentationAcc,
  spec: NodePresentationSpec
): void {
  if (spec.fitHeight !== undefined) {
    acc.fitHeight = (acc.fitHeight ?? false) || spec.fitHeight
  }
  if (spec.hideOutputImages !== undefined) {
    acc.hideOutputImages =
      (acc.hideOutputImages ?? false) || spec.hideOutputImages
  }
}

function mergeNodePresentationResizable(
  acc: NodePresentationAcc,
  spec: NodePresentationSpec
): void {
  if (spec.resizable === undefined) return
  acc.resizable =
    acc.resizable === undefined
      ? spec.resizable
      : acc.resizable && spec.resizable
}

function mergeNodePresentationSize(
  acc: NodePresentationAcc,
  minSize: readonly [number, number] | undefined
): void {
  if (minSize === undefined) return
  acc.minW =
    acc.minW === undefined ? minSize[0] : Math.max(acc.minW, minSize[0])
  acc.minH =
    acc.minH === undefined ? minSize[1] : Math.max(acc.minH, minSize[1])
}

function mergeNodePresentationDetails(
  acc: NodePresentationAcc,
  spec: NodePresentationSpec
): void {
  mergeNodePresentationSize(acc, spec.minSize)
  if (spec.tint !== undefined) {
    acc.tint = spec.tint
  }
  if (spec.previewText !== undefined) {
    if (spec.previewText !== null || acc.previewText === undefined) {
      acc.previewText = spec.previewText
    }
  }
  if (spec.slotDecorations && spec.slotDecorations.length > 0) {
    acc.slotDecorations.push(...spec.slotDecorations)
  }
}

function appendPackSlotDecorations(
  target: SlotDecorationSpec[],
  packDecs: ReadonlyMap<string, SlotDecorationSpec> | undefined
): void {
  if (!packDecs || packDecs.size === 0) return
  const slotKeys = [...packDecs.keys()].sort(compareIds)
  for (const key of slotKeys) {
    const dec = packDecs.get(key)
    if (dec) target.push(dec)
  }
}

function finalizeNodePresentation(
  acc: NodePresentationAcc
): NodePresentationSpec {
  const result: {
    fitHeight?: boolean
    hideOutputImages?: boolean
    resizable?: boolean
    minSize?: readonly [number, number]
    tint?: string
    slotDecorations?: readonly SlotDecorationSpec[]
    previewText?: string | null
  } = {}
  if (acc.fitHeight !== undefined) result.fitHeight = acc.fitHeight
  if (acc.hideOutputImages !== undefined) {
    result.hideOutputImages = acc.hideOutputImages
  }
  if (acc.resizable !== undefined) result.resizable = acc.resizable
  if (acc.minW !== undefined && acc.minH !== undefined) {
    result.minSize = [acc.minW, acc.minH] as const
  }
  if (acc.tint !== undefined) result.tint = acc.tint
  if (acc.slotDecorations.length > 0) {
    result.slotDecorations = acc.slotDecorations
  }
  if (acc.previewText !== undefined) result.previewText = acc.previewText
  return result
}

function buildNodePreviewResult(
  text: string | undefined,
  markdown: boolean | undefined,
  images: readonly string[]
): NodePreviewValue {
  const result: {
    text?: string
    markdown?: boolean
    images?: readonly string[]
  } = {}
  if (text !== undefined) result.text = text
  if (markdown !== undefined) result.markdown = markdown
  if (images.length > 0) result.images = images
  return result
}

function mergePreviewEntries(
  byPack: ReadonlyMap<string, NodePreviewValue>
): NodePreviewValue {
  const packIds = [...byPack.keys()].sort(compareIds)
  let text: string | undefined
  let markdown: boolean | undefined
  const images: string[] = []
  for (const packId of packIds) {
    const entry = byPack.get(packId)
    if (!entry) continue
    if (entry.text !== undefined) text = entry.text
    if (entry.markdown !== undefined) markdown = entry.markdown
    if (entry.images && entry.images.length > 0) {
      images.push(...entry.images)
    }
  }
  return buildNodePreviewResult(text, markdown, images)
}

function resolveAllowedTypes(
  typeFilter: string | readonly string[] | undefined
): ReadonlySet<string> | undefined {
  if (typeFilter === undefined) return undefined
  return typeof typeFilter === 'string'
    ? new Set([typeFilter])
    : new Set(typeFilter)
}

function normalizeProgressInput(
  progress: Exclude<NodeProgressInput, null>
): NodeProgressValue {
  if (typeof progress === 'number') {
    const clamped = Number.isFinite(progress)
      ? Math.max(0, Math.min(1, progress))
      : 0
    return { value: clamped, max: 1 }
  }
  const value = Number.isFinite(progress.value) ? progress.value : 0
  const max =
    Number.isFinite(progress.max) && progress.max > 0 ? progress.max : 1
  return progress.label !== undefined
    ? { value, max, label: progress.label }
    : { value, max }
}

function diffChangedWidgetNames(
  prev: Readonly<Record<string, WidgetValue>> | undefined,
  next: Readonly<Record<string, WidgetValue>>
): string[] {
  const keys = new Set<string>(Object.keys(next))
  if (prev) {
    for (const key of Object.keys(prev)) keys.add(key)
  }
  const changed: string[] = []
  for (const key of keys) {
    if (!valuesEqual(prev?.[key], next[key])) {
      changed.push(key)
    }
  }
  return changed.sort(compareIds)
}

function deletePackFromNodeMap(
  map: Map<NodeId, Map<string, unknown>>,
  packId: string,
  affected: Set<NodeId>
): void {
  for (const [nodeId, byPack] of map) {
    if (byPack.delete(packId)) {
      affected.add(nodeId)
      if (byPack.size === 0) map.delete(nodeId)
    }
  }
}

// ---------------------------------------------------------------------------
// Bevy-Inspired ECS World Engine
// ---------------------------------------------------------------------------

/**
 * Core ECS World storing entities, sparse component tables, change ticks,
 * singleton resources, settings, and deterministic pack-keyed overlap reducers.
 */
export class EcsWorld {
  docUid: DocumentUid
  tick = 0

  readonly nodes = new Set<NodeId>()
  readonly groups = new Set<GroupId>()
  readonly links = new Map<LinkId, LinkRecord>()

  private readonly components = new Map<string, Map<EntityId, ComponentEntry>>()
  private readonly removedThisTick = new Map<string, Set<EntityId>>()
  private readonly removedNodeMetaThisTick = new Map<NodeId, NodeMetaValue>()
  private readonly removedWidgetsThisTick = new Map<
    NodeId,
    Readonly<Record<string, WidgetValue>>
  >()
  private readonly changedWidgetsThisTick = new Map<NodeId, Set<string>>()

  private readonly resources = new Map<string, unknown>()
  private readonly settings = new Map<string, unknown>()
  private readonly changedSettings = new Set<string>()

  // Overlap Reducer 1: Monotone Widget Visibility Lattice
  // NodeId -> widgetName -> packId -> WidgetPresentationSpec
  private readonly widgetPresentationByPack = new Map<
    NodeId,
    Map<string, Map<string, WidgetPresentationSpec>>
  >()

  // Overlap Reducer 2: Pack-Keyed Multi-Badge Tray
  // NodeId -> `${packId}:${badgeId}` -> StoredBadgeEntry
  private readonly badgesByNode = new Map<
    NodeId,
    Map<string, StoredBadgeEntry>
  >()

  // Overlap Reducer 3: Node Presentation Merge
  // NodeId -> packId -> NodePresentationSpec
  private readonly nodePresentationByPack = new Map<
    NodeId,
    Map<string, NodePresentationSpec>
  >()
  // NodeId -> packId -> `${direction}:${name}` -> SlotDecorationSpec
  private readonly slotDecorationsByPack = new Map<
    NodeId,
    Map<string, Map<string, SlotDecorationSpec>>
  >()

  // Overlap Reducer 4: App Chrome Merge
  // packId -> AppChromePatch
  private readonly appChromeByPack = new Map<string, AppChromePatch>()

  // Execution preview outputs owned per pack (for clean teardown)
  // NodeId -> packId -> NodePreviewValue
  private readonly previewsByPack = new Map<
    NodeId,
    Map<string, NodePreviewValue>
  >()

  // Execution/presentation progress owned per pack
  // NodeId -> packId -> NodeProgressValue
  private readonly progressByPack = new Map<
    NodeId,
    Map<string, NodeProgressValue>
  >()

  // Overlap Reducer 5: Bounded Re-entry Counter
  private localEditPassCount = 0
  readonly maxLocalEditPasses = MAX_LOCAL_EDIT_PASSES

  constructor(docUid: DocumentUid = 'doc:default' as DocumentUid) {
    this.docUid = docUid
  }

  // -------------------------------------------------------------------------
  // Tick & Document Lifecycle
  // -------------------------------------------------------------------------

  /** Increments monotonic world tick and clears per-tick removal/setting change logs. */
  beginTick(): number {
    this.tick += 1
    this.removedThisTick.clear()
    this.removedNodeMetaThisTick.clear()
    this.removedWidgetsThisTick.clear()
    this.changedWidgetsThisTick.clear()
    this.changedSettings.clear()
    return this.tick
  }

  /** Resets graph entities, components, and presentation reducers for a new document. */
  resetDocument(docUid: DocumentUid): void {
    this.docUid = docUid
    this.tick = 0
    this.nodes.clear()
    this.groups.clear()
    this.links.clear()
    this.components.clear()
    this.removedThisTick.clear()
    this.removedNodeMetaThisTick.clear()
    this.removedWidgetsThisTick.clear()
    this.changedWidgetsThisTick.clear()
    this.changedSettings.clear()
    this.widgetPresentationByPack.clear()
    this.badgesByNode.clear()
    this.nodePresentationByPack.clear()
    this.slotDecorationsByPack.clear()
    this.appChromeByPack.clear()
    this.previewsByPack.clear()
    this.progressByPack.clear()
    this.localEditPassCount = 0
  }

  // -------------------------------------------------------------------------
  // Overlap Reducer 5: Bounded Re-entry Guard
  // -------------------------------------------------------------------------

  resetLocalEditPassCount(): void {
    this.localEditPassCount = 0
  }

  getLocalEditPassCount(): number {
    return this.localEditPassCount
  }

  /**
   * Attempts to enter another local edit pass within a commit.
   * Halts oscillation and logs a warning once `MAX_LOCAL_EDIT_PASSES` (4) is exceeded.
   */
  tryEnterLocalEditPass(): boolean {
    if (this.localEditPassCount >= this.maxLocalEditPasses) {
      console.warn(
        `[extApiEcs] Bounded re-entry limit (${this.maxLocalEditPasses}) reached during local edit commit; halting oscillation.`
      )
      return false
    }
    this.localEditPassCount += 1
    return true
  }

  // -------------------------------------------------------------------------
  // Entity & Link Management
  // -------------------------------------------------------------------------

  addNode(nodeId: NodeId, meta?: NodeMetaValue): void {
    this.nodes.add(nodeId)
    if (meta) {
      this.set(nodeId, NodeMeta, meta)
    }
  }

  removeNode(nodeId: NodeId): void {
    if (!this.nodes.delete(nodeId)) return

    const prevMeta = this.get(nodeId, NodeMeta)
    if (prevMeta) {
      this.removedNodeMetaThisTick.set(nodeId, prevMeta)
    }
    const prevWidgets = this.get(nodeId, Widgets)
    if (prevWidgets) {
      this.removedWidgetsThisTick.set(nodeId, prevWidgets)
    }

    for (const [componentId, table] of this.components) {
      if (table.delete(nodeId)) {
        this.recordRemoval(componentId, nodeId)
      }
    }

    for (const [linkId, link] of this.links) {
      if (link.originId === nodeId || link.targetId === nodeId) {
        this.links.delete(linkId)
      }
    }

    this.widgetPresentationByPack.delete(nodeId)
    this.badgesByNode.delete(nodeId)
    this.nodePresentationByPack.delete(nodeId)
    this.slotDecorationsByPack.delete(nodeId)
    this.previewsByPack.delete(nodeId)
    this.progressByPack.delete(nodeId)
    this.changedWidgetsThisTick.delete(nodeId)
  }

  addGroup(groupId: GroupId): void {
    this.groups.add(groupId)
  }

  removeGroup(groupId: GroupId): void {
    if (!this.groups.delete(groupId)) return
    for (const [componentId, table] of this.components) {
      if (table.delete(groupId)) {
        this.recordRemoval(componentId, groupId)
      }
    }
  }

  setLink(link: LinkRecord): void {
    this.links.set(link.id, link)
  }

  replaceLinks(links: readonly LinkRecord[]): void {
    this.links.clear()
    for (const link of links) {
      this.links.set(link.id, link)
    }
  }

  getLinks(): readonly LinkRecord[] {
    return [...this.links.values()]
  }

  getLinksFrom(nodeId: NodeId): readonly LinkRecord[] {
    const out: LinkRecord[] = []
    for (const link of this.links.values()) {
      if (link.originId === nodeId) out.push(link)
    }
    return out
  }

  getLinksTo(nodeId: NodeId): readonly LinkRecord[] {
    const out: LinkRecord[] = []
    for (const link of this.links.values()) {
      if (link.targetId === nodeId) out.push(link)
    }
    return out
  }

  // -------------------------------------------------------------------------
  // Sparse Component Storage & Change Detection
  // -------------------------------------------------------------------------

  private getOrCreateTable(componentId: string): Map<EntityId, ComponentEntry> {
    let table = this.components.get(componentId)
    if (!table) {
      table = new Map<EntityId, ComponentEntry>()
      this.components.set(componentId, table)
    }
    return table
  }

  private recordRemoval(componentId: string, entity: EntityId): void {
    let set = this.removedThisTick.get(componentId)
    if (!set) {
      set = new Set<EntityId>()
      this.removedThisTick.set(componentId, set)
    }
    set.add(entity)
  }

  private clearRemoval(componentId: string, entity: EntityId): void {
    this.removedThisTick.get(componentId)?.delete(entity)
  }

  private getNodeMetaWithRemoved(nodeId: NodeId): NodeMetaValue | undefined {
    return (
      (this.components.get(NodeMeta.id)?.get(nodeId)?.value as
        | NodeMetaValue
        | undefined) ?? this.removedNodeMetaThisTick.get(nodeId)
    )
  }

  private getNodeSpecWidgets<
    T,
    P extends boolean,
    Target extends ComponentTarget
  >(
    nodeId: NodeId,
    info: NodeSpecTokenInfo,
    token: ComponentToken<T, P, Target>
  ): Readonly<T> | undefined {
    if (info.specType !== undefined) {
      const meta = this.components.get(NodeMeta.id)?.get(nodeId)?.value as
        | NodeMetaValue
        | undefined
      if (!meta || meta.type !== info.specType) return undefined
    }
    const entry = this.components.get(info.storageId)?.get(nodeId)
    if (!entry) return undefined
    if (token.schema) {
      const parsed = token.schema.parse(entry.value)
      return parsed.ok ? parsed.value : undefined
    }
    return entry.value as Readonly<T>
  }

  get<T, P extends boolean, Target extends ComponentTarget>(
    entity: EntityForTarget<Target>,
    token: ComponentToken<T, P, Target>
  ): Readonly<T> | undefined {
    const info = inspectToken(token)
    if (info.isNodeSpecWidgets) {
      return this.getNodeSpecWidgets(entity as NodeId, info, token)
    }
    const entry = this.components.get(info.storageId)?.get(entity)
    return entry ? (entry.value as Readonly<T>) : undefined
  }

  has(entity: EntityId, token: ComponentToken<unknown>): boolean {
    const info = inspectToken(token)
    if (info.isNodeSpecWidgets) {
      return (
        this.get(
          entity as NodeId,
          token as ComponentToken<unknown, boolean, 'node'>
        ) !== undefined
      )
    }
    return this.components.get(info.storageId)?.has(entity) ?? false
  }

  private deleteComponentValue(storageId: string, entity: EntityId): boolean {
    const table = this.components.get(storageId)
    const prev = table?.get(entity)
    if (!prev) return false
    if (storageId === NodeMeta.id) {
      this.removedNodeMetaThisTick.set(
        entity as NodeId,
        prev.value as NodeMetaValue
      )
    } else if (storageId === Widgets.id) {
      this.removedWidgetsThisTick.set(
        entity as NodeId,
        prev.value as Readonly<Record<string, WidgetValue>>
      )
    }
    table?.delete(entity)
    this.recordRemoval(storageId, entity)
    return true
  }

  private validateSchemaComponentValue<T, Target extends ComponentTarget>(
    token: ComponentToken<T, boolean, Target>,
    value: T
  ): { readonly ok: true; readonly value: unknown } | { readonly ok: false } {
    if (!token.schema) return { ok: true, value }
    const parsed = token.schema.parse(value)
    if (!parsed.ok) {
      const pathSuffix =
        parsed.path && parsed.path.length > 0
          ? ` at "${parsed.path.join('.')}"`
          : ''
      console.warn(
        `[extApiEcs] Component "${token.id}" failed schema validation${pathSuffix}: ${parsed.error}`
      )
      return { ok: false }
    }
    return { ok: true, value: parsed.value }
  }

  private validateComponentValue<T, Target extends ComponentTarget>(
    token: ComponentToken<T, boolean, Target>,
    storageId: string,
    value: T,
    opts?: { readonly validateSchema?: boolean }
  ): { readonly ok: true; readonly value: unknown } | { readonly ok: false } {
    if (opts?.validateSchema !== false && token.schema) {
      return this.validateSchemaComponentValue(token, value)
    }
    if (
      token.persist &&
      !storageId.startsWith('comfy:') &&
      !isJsonValue(value)
    ) {
      console.warn(
        `[extApiEcs] Persisted component "${token.id}" value must be savable JSON`
      )
      return { ok: false }
    }
    return { ok: true, value }
  }

  private registerTargetEntity(
    target: ComponentTarget,
    entity: EntityId
  ): void {
    if (target === 'node') {
      this.nodes.add(entity as NodeId)
    } else if (target === 'group') {
      this.groups.add(entity as GroupId)
    }
  }

  private recordChangedWidgetKeys(
    nodeId: NodeId,
    prev: Readonly<Record<string, WidgetValue>> | undefined,
    next: Readonly<Record<string, WidgetValue>>
  ): void {
    const names = diffChangedWidgetNames(prev, next)
    if (names.length === 0) return
    let set = this.changedWidgetsThisTick.get(nodeId)
    if (!set) {
      set = new Set<string>()
      this.changedWidgetsThisTick.set(nodeId, set)
    }
    for (const name of names) {
      set.add(name)
    }
  }

  private maybeRecordWidgetDiff(
    storageId: string,
    entity: EntityId,
    prev: unknown,
    next: unknown
  ): void {
    if (storageId !== Widgets.id || !isPlainObject(next)) return
    const prevRecord = isPlainObject(prev)
      ? (prev as Readonly<Record<string, WidgetValue>>)
      : undefined
    this.recordChangedWidgetKeys(
      entity as NodeId,
      prevRecord,
      next as Readonly<Record<string, WidgetValue>>
    )
  }

  set<T, Target extends ComponentTarget>(
    entity: EntityForTarget<Target>,
    token: ComponentToken<T, boolean, Target>,
    value: T | undefined,
    opts?: {
      readonly allowPersisted?: boolean
      readonly validateSchema?: boolean
    }
  ): boolean {
    if (opts?.allowPersisted === false) {
      assertEphemeralToken(token, 'EcsWorld.set')
    }

    const storageId = inspectToken(token).storageId
    if (value === undefined) {
      return this.deleteComponentValue(storageId, entity)
    }

    const validated = this.validateComponentValue(token, storageId, value, opts)
    if (!validated.ok) return false

    this.registerTargetEntity(token.target, entity)
    const table = this.getOrCreateTable(storageId)
    const existing = table.get(entity)
    this.clearRemoval(storageId, entity)

    if (!existing) {
      table.set(entity, {
        value: validated.value,
        addedTick: this.tick,
        changedTick: this.tick,
        persist: token.persist
      })
      this.maybeRecordWidgetDiff(storageId, entity, undefined, validated.value)
      return true
    }

    if (valuesEqual(existing.value, validated.value)) {
      return false
    }

    const prevValue = existing.value
    existing.value = validated.value
    existing.changedTick = this.tick
    existing.persist = token.persist
    this.maybeRecordWidgetDiff(storageId, entity, prevValue, validated.value)
    return true
  }

  private matchesNodeSpecEntity(
    entity: EntityId,
    info: NodeSpecTokenInfo,
    token: ComponentToken<unknown>,
    value: unknown
  ): boolean {
    if (!info.isNodeSpecWidgets) return true
    const nodeId = entity as NodeId
    if (info.specType !== undefined) {
      const meta = this.getNodeMetaWithRemoved(nodeId)
      if (!meta || meta.type !== info.specType) return false
    }
    if (token.schema) {
      return token.schema.is(value)
    }
    return true
  }

  private matchesRemovedNodeSpec(
    nodeId: NodeId,
    info: NodeSpecTokenInfo,
    token: ComponentToken<unknown>
  ): boolean {
    if (info.specType !== undefined) {
      const meta = this.getNodeMetaWithRemoved(nodeId)
      return meta !== undefined && meta.type === info.specType
    }
    if (token.schema) {
      const prevWidgets = this.removedWidgetsThisTick.get(nodeId)
      return prevWidgets !== undefined && token.schema.is(prevWidgets)
    }
    return true
  }

  added<T, P extends boolean, Target extends ComponentTarget>(
    token: ComponentToken<T, P, Target>
  ): readonly EntityForTarget<Target>[] {
    const info = inspectToken(token)
    const table = this.components.get(info.storageId)
    if (!table) return []
    const out: EntityForTarget<Target>[] = []
    for (const [entity, entry] of table) {
      if (entry.addedTick !== this.tick) continue
      if (!this.matchesNodeSpecEntity(entity, info, token, entry.value)) {
        continue
      }
      out.push(entity as EntityForTarget<Target>)
    }
    return out
  }

  changed<T, P extends boolean, Target extends ComponentTarget>(
    token: ComponentToken<T, P, Target>
  ): readonly EntityForTarget<Target>[] {
    const info = inspectToken(token)
    const table = this.components.get(info.storageId)
    if (!table) return []
    const out: EntityForTarget<Target>[] = []
    for (const [entity, entry] of table) {
      if (entry.changedTick !== this.tick) continue
      if (!this.matchesNodeSpecEntity(entity, info, token, entry.value)) {
        continue
      }
      out.push(entity as EntityForTarget<Target>)
    }
    return out
  }

  removed<T, P extends boolean, Target extends ComponentTarget>(
    token: ComponentToken<T, P, Target>
  ): readonly EntityForTarget<Target>[] {
    const info = inspectToken(token)
    const removedSet = this.removedThisTick.get(info.storageId)
    if (!removedSet) return []
    const out: EntityForTarget<Target>[] = []
    for (const entity of removedSet) {
      if (
        info.isNodeSpecWidgets &&
        !this.matchesRemovedNodeSpec(entity as NodeId, info, token)
      ) {
        continue
      }
      out.push(entity as EntityForTarget<Target>)
    }
    return out
  }

  /** Returns all persisted component entries added or changed on the current tick. */
  getChangedPersistedEntries(): readonly ChangedPersistedEntry[] {
    const out: ChangedPersistedEntry[] = []
    for (const [componentId, table] of this.components) {
      for (const [entity, entry] of table) {
        if (!entry.persist || entry.changedTick !== this.tick) continue
        out.push({
          componentId,
          entity,
          value: entry.value,
          added: entry.addedTick === this.tick
        })
      }
    }
    return out
  }

  /** Returns widget names whose value changed on `nodeId` during the current tick. */
  changedWidgets(nodeId: NodeId): readonly string[] {
    const set = this.changedWidgetsThisTick.get(nodeId)
    return set ? [...set].sort(compareIds) : []
  }

  /** Looks up read-only node definition metadata from the `Defs` resource, if registered. */
  getNodeDef(type: string): NodeDefSummary | undefined {
    if (!this.hasResource(Defs)) return undefined
    return this.resource(Defs).get(type)
  }

  /** Returns all entity IDs removed from a given component ID on the current tick. */
  getRemovedEntities(componentId: string): readonly EntityId[] {
    const set = this.removedThisTick.get(componentId)
    return set ? [...set] : []
  }

  // -------------------------------------------------------------------------
  // Queries
  // -------------------------------------------------------------------------

  private matchesTypeFilter(
    meta: NodeMetaValue | undefined,
    specType: string | undefined,
    allowedTypes: ReadonlySet<string> | undefined
  ): boolean {
    if (specType !== undefined && meta?.type !== specType) return false
    if (allowedTypes && (!meta || !allowedTypes.has(meta.type))) return false
    return true
  }

  private matchesSelectionFilter(
    nodeId: NodeId,
    meta: NodeMetaValue | undefined,
    selectedFilter: boolean | undefined,
    selectedSet: ReadonlySet<NodeId> | undefined
  ): boolean {
    if (selectedFilter === undefined) return true
    const isSelected = meta?.selected ?? selectedSet?.has(nodeId) ?? false
    return isSelected === selectedFilter
  }

  private hasAllComponents(
    nodeId: NodeId,
    tokens: readonly ComponentToken<unknown>[] | undefined
  ): boolean {
    if (!tokens || tokens.length === 0) return true
    for (const token of tokens) {
      if (!this.has(nodeId, token)) return false
    }
    return true
  }

  private hasNoneOfComponents(
    nodeId: NodeId,
    tokens: readonly ComponentToken<unknown>[] | undefined
  ): boolean {
    if (!tokens || tokens.length === 0) return true
    for (const token of tokens) {
      if (this.has(nodeId, token)) return false
    }
    return true
  }

  private isComponentChangedForNode(
    nodeId: NodeId,
    token: ComponentToken<unknown>
  ): boolean {
    const info = inspectToken(token)
    const entry = this.components.get(info.storageId)?.get(nodeId)
    return (
      entry !== undefined &&
      entry.changedTick === this.tick &&
      this.matchesNodeSpecEntity(nodeId, info, token, entry.value)
    )
  }

  private hasAnyChangedComponent(
    nodeId: NodeId,
    tokens: readonly ComponentToken<unknown>[] | undefined
  ): boolean {
    if (!tokens || tokens.length === 0) return true
    for (const token of tokens) {
      if (this.isComponentChangedForNode(nodeId, token)) return true
    }
    return false
  }

  private matchesNodeQuery(
    nodeId: NodeId,
    filter: NodeQueryFilter | undefined,
    allowedTypes: ReadonlySet<string> | undefined,
    selectedSet: ReadonlySet<NodeId> | undefined
  ): boolean {
    if (!filter) return true
    const meta = this.get(nodeId, NodeMeta)
    if (!this.matchesTypeFilter(meta, filter.spec?.type, allowedTypes)) {
      return false
    }
    if (
      !this.matchesSelectionFilter(nodeId, meta, filter.selected, selectedSet)
    ) {
      return false
    }
    return (
      this.hasAllComponents(nodeId, filter.with) &&
      this.hasNoneOfComponents(nodeId, filter.without) &&
      this.hasAnyChangedComponent(nodeId, filter.changed)
    )
  }

  query<S extends Record<string, JsonValue>>(
    filter: NodeQueryFilterBase & { readonly spec: NodeSpec<S> }
  ): readonly NodeId<S>[]
  query<S = unknown>(filter?: NodeQueryFilter<S>): readonly NodeId<S>[]
  query<S = unknown>(filter?: NodeQueryFilter<S>): readonly NodeId<S>[] {
    const out: NodeId<S>[] = []
    const selectionValue = this.get(WORKSPACE, Selection)
    const selectedSet = selectionValue
      ? new Set(selectionValue.nodeIds)
      : undefined
    const allowedTypes = resolveAllowedTypes(filter?.type)

    for (const nodeId of this.nodes) {
      if (this.matchesNodeQuery(nodeId, filter, allowedTypes, selectedSet)) {
        out.push(nodeId as NodeId<S>)
      }
    }
    return out
  }

  queryGroups(): readonly GroupId[] {
    return [...this.groups]
  }

  // -------------------------------------------------------------------------
  // Resources & Settings
  // -------------------------------------------------------------------------

  setResource<T>(token: ResourceToken<T>, value: T): void {
    this.resources.set(token.id, value)
  }

  hasResource(token: ResourceToken<unknown>): boolean {
    return this.resources.has(token.id)
  }

  resource<T>(token: ResourceToken<T>): Readonly<T> {
    if (this.resources.has(token.id)) {
      return this.resources.get(token.id) as Readonly<T>
    }
    if (token.defaultValue) {
      const created = token.defaultValue()
      this.resources.set(token.id, created)
      return created
    }
    invariant(
      false,
      `[extApiEcs] Resource "${token.id}" is not registered in EcsWorld.`
    )
  }

  setSettingValue<T>(
    tokenOrId: SettingToken<T> | string,
    value: T,
    opts?: { readonly markChanged?: boolean }
  ): boolean {
    const id = typeof tokenOrId === 'string' ? tokenOrId : tokenOrId.id
    let validated: unknown = value
    if (typeof tokenOrId !== 'string') {
      const parsed = tokenOrId.schema.parse(value)
      if (!parsed.ok) {
        console.warn(
          `[extApiEcs] Setting "${id}" failed schema validation: ${parsed.error}`
        )
        return false
      }
      validated = parsed.value
    }
    const prev = this.settings.get(id)
    const changed = !this.settings.has(id) || !valuesEqual(prev, validated)
    this.settings.set(id, validated)
    if (opts?.markChanged ?? changed) {
      this.changedSettings.add(id)
    }
    return true
  }

  setting<T>(token: SettingToken<T>): T {
    if (this.settings.has(token.id)) {
      const raw = this.settings.get(token.id)
      const parsed = token.schema.parse(raw)
      if (parsed.ok) return parsed.value
    }
    return token.defaultValue
  }

  settingChanged<T>(token: SettingToken<T>): boolean {
    return this.changedSettings.has(token.id)
  }

  // -------------------------------------------------------------------------
  // Overlap Reducer 1: Monotone Widget Visibility Lattice
  // -------------------------------------------------------------------------

  setPackWidgetUI(
    packId: string,
    nodeId: NodeId,
    widgetName: string,
    patch: WidgetPresentationSpec | null
  ): void {
    let byWidget = this.widgetPresentationByPack.get(nodeId)
    if (patch === null) {
      const byPack = byWidget?.get(widgetName)
      if (!byPack || !byPack.delete(packId)) return
      if (byPack.size === 0) byWidget?.delete(widgetName)
      if (byWidget && byWidget.size === 0) {
        this.widgetPresentationByPack.delete(nodeId)
      }
      this.syncMergedWidgetPresentation(nodeId)
      return
    }

    if (!byWidget) {
      byWidget = new Map<string, Map<string, WidgetPresentationSpec>>()
      this.widgetPresentationByPack.set(nodeId, byWidget)
    }
    let byPack = byWidget.get(widgetName)
    if (!byPack) {
      byPack = new Map<string, WidgetPresentationSpec>()
      byWidget.set(widgetName, byPack)
    }
    byPack.set(packId, { ...patch })
    this.syncMergedWidgetPresentation(nodeId)
  }

  getMergedWidgetPresentation(
    nodeId: NodeId
  ): Readonly<Record<string, WidgetPresentationSpec>> {
    const byWidget = this.widgetPresentationByPack.get(nodeId)
    if (!byWidget || byWidget.size === 0) return {}

    const merged: Record<string, WidgetPresentationSpec> = {}
    const widgetNames = [...byWidget.keys()].sort(compareIds)
    for (const widgetName of widgetNames) {
      const byPack = byWidget.get(widgetName)
      if (!byPack || byPack.size === 0) continue
      merged[widgetName] = mergeWidgetSpecsForPacks(byPack)
    }
    return merged
  }

  getMergedWidgetPresentationFor(
    nodeId: NodeId,
    widgetName: string
  ): WidgetPresentationSpec | undefined {
    return this.getMergedWidgetPresentation(nodeId)[widgetName]
  }

  private syncMergedWidgetPresentation(nodeId: NodeId): void {
    const merged = this.getMergedWidgetPresentation(nodeId)
    if (Object.keys(merged).length === 0) {
      this.set(nodeId, WidgetPresentation, undefined, {
        allowPersisted: false,
        validateSchema: false
      })
    } else {
      this.set(nodeId, WidgetPresentation, merged, {
        allowPersisted: false,
        validateSchema: false
      })
    }
  }

  // -------------------------------------------------------------------------
  // Overlap Reducer 2: Pack-Keyed Multi-Badge Tray
  // -------------------------------------------------------------------------

  setPackBadge(
    packId: string,
    nodeId: NodeId,
    badgeId: string,
    spec: NodeBadgeSpec | null,
    source: 'present' | 'exec' = 'present'
  ): void {
    const compositeKey = `${packId}:${badgeId}`
    let nodeBadges = this.badgesByNode.get(nodeId)
    if (spec === null) {
      if (!nodeBadges || !nodeBadges.delete(compositeKey)) return
      if (nodeBadges.size === 0) this.badgesByNode.delete(nodeId)
      this.syncMergedNodeBadges(nodeId)
      return
    }

    if (!nodeBadges) {
      nodeBadges = new Map<string, StoredBadgeEntry>()
      this.badgesByNode.set(nodeId, nodeBadges)
    }
    nodeBadges.set(compositeKey, {
      packId,
      badgeId,
      spec: { ...spec },
      source
    })
    this.syncMergedNodeBadges(nodeId)
  }

  getMergedNodeBadges(nodeId: NodeId): readonly ResolvedNodeBadge[] {
    const nodeBadges = this.badgesByNode.get(nodeId)
    if (!nodeBadges || nodeBadges.size === 0) return []

    const entries: ResolvedNodeBadge[] = []
    for (const [key, entry] of nodeBadges) {
      entries.push({
        key,
        packId: entry.packId,
        badgeId: entry.badgeId,
        spec: entry.spec
      })
    }

    entries.sort((a, b) => {
      const slotA = a.spec.slot ?? 'header'
      const slotB = b.spec.slot ?? 'header'
      const slotDiff = compareIds(slotA, slotB)
      if (slotDiff !== 0) return slotDiff

      const prioA = a.spec.priority ?? 0
      const prioB = b.spec.priority ?? 0
      if (prioA !== prioB) return prioA - prioB

      const packDiff = compareIds(a.packId, b.packId)
      if (packDiff !== 0) return packDiff

      return compareIds(a.badgeId, b.badgeId)
    })

    return entries
  }

  private syncMergedNodeBadges(nodeId: NodeId): void {
    const sorted = this.getMergedNodeBadges(nodeId)
    if (sorted.length === 0) {
      this.set(nodeId, NodeBadge, undefined, {
        allowPersisted: false,
        validateSchema: false
      })
      return
    }
    const record: Record<string, NodeBadgeSpec> = {}
    for (const entry of sorted) {
      record[entry.key] = entry.spec
    }
    this.set(nodeId, NodeBadge, record, {
      allowPersisted: false,
      validateSchema: false
    })
  }

  // -------------------------------------------------------------------------
  // Overlap Reducer 3: Node Presentation Merge
  // -------------------------------------------------------------------------

  private clearPackNodeUI(packId: string, nodeId: NodeId): void {
    const byPack = this.nodePresentationByPack.get(nodeId)
    const deletedUi = byPack?.delete(packId) ?? false
    if (byPack && byPack.size === 0) {
      this.nodePresentationByPack.delete(nodeId)
    }
    const decsByPack = this.slotDecorationsByPack.get(nodeId)
    const deletedDecs = decsByPack?.delete(packId) ?? false
    if (decsByPack && decsByPack.size === 0) {
      this.slotDecorationsByPack.delete(nodeId)
    }
    if (deletedUi || deletedDecs) {
      this.syncMergedNodePresentation(nodeId)
    }
  }

  private applyEmbeddedNodeUIPatches(
    packId: string,
    nodeId: NodeId,
    patch: NodePresentationSpec
  ): void {
    if (patch.badges) {
      for (const [badgeId, badgeSpec] of Object.entries(patch.badges)) {
        this.setPackBadge(packId, nodeId, badgeId, badgeSpec, 'present')
      }
    }
    if (patch.widgets) {
      for (const [widgetName, widgetSpec] of Object.entries(patch.widgets)) {
        this.setPackWidgetUI(packId, nodeId, widgetName, widgetSpec)
      }
    }
  }

  setPackNodeUI(
    packId: string,
    nodeId: NodeId,
    patch: NodePresentationSpec | null
  ): void {
    if (patch === null) {
      this.clearPackNodeUI(packId, nodeId)
      return
    }

    this.applyEmbeddedNodeUIPatches(packId, nodeId, patch)

    let byPack = this.nodePresentationByPack.get(nodeId)
    if (!byPack) {
      byPack = new Map<string, NodePresentationSpec>()
      this.nodePresentationByPack.set(nodeId, byPack)
    }
    const prev = byPack.get(packId)
    const { badges: _b, widgets: _w, ...nodeOnlyPatch } = patch
    byPack.set(packId, { ...prev, ...nodeOnlyPatch })
    this.syncMergedNodePresentation(nodeId)
  }

  setPackSlotDecoration(
    packId: string,
    nodeId: NodeId,
    decoration: SlotDecorationSpec
  ): void {
    let byPack = this.slotDecorationsByPack.get(nodeId)
    if (!byPack) {
      byPack = new Map<string, Map<string, SlotDecorationSpec>>()
      this.slotDecorationsByPack.set(nodeId, byPack)
    }
    let bySlot = byPack.get(packId)
    if (!bySlot) {
      bySlot = new Map<string, SlotDecorationSpec>()
      byPack.set(packId, bySlot)
    }
    const slotKey = `${decoration.direction}:${decoration.name}`
    bySlot.set(slotKey, { ...decoration })
    this.syncMergedNodePresentation(nodeId)
  }

  getMergedNodePresentation(nodeId: NodeId): NodePresentationSpec {
    const byPack = this.nodePresentationByPack.get(nodeId)
    const decsByPack = this.slotDecorationsByPack.get(nodeId)
    const packIds = collectSortedPackIds(byPack, decsByPack)
    if (packIds.length === 0) return {}

    const acc: NodePresentationAcc = {
      fitHeight: undefined,
      hideOutputImages: undefined,
      resizable: undefined,
      minW: undefined,
      minH: undefined,
      tint: undefined,
      previewText: undefined,
      slotDecorations: []
    }

    for (const packId of packIds) {
      const spec = byPack?.get(packId)
      if (spec) {
        mergeNodePresentationFlags(acc, spec)
        mergeNodePresentationResizable(acc, spec)
        mergeNodePresentationDetails(acc, spec)
      }
      appendPackSlotDecorations(acc.slotDecorations, decsByPack?.get(packId))
    }

    return finalizeNodePresentation(acc)
  }

  private syncMergedNodePresentation(nodeId: NodeId): void {
    const merged = this.getMergedNodePresentation(nodeId)
    if (Object.keys(merged).length === 0) {
      this.set(nodeId, NodePresentation, undefined, {
        allowPersisted: false,
        validateSchema: false
      })
    } else {
      this.set(nodeId, NodePresentation, merged, {
        allowPersisted: false,
        validateSchema: false
      })
    }
  }

  // -------------------------------------------------------------------------
  // Overlap Reducer 4: App Chrome Merge
  // -------------------------------------------------------------------------

  setPackAppChrome(packId: string, patch: AppChromePatch | null): void {
    if (patch === null) {
      if (!this.appChromeByPack.delete(packId)) return
      this.syncMergedAppChrome()
      return
    }
    const prev = this.appChromeByPack.get(packId)
    this.appChromeByPack.set(packId, {
      ...prev,
      ...(patch.actionBarButtons !== undefined
        ? { actionBarButtons: [...patch.actionBarButtons] }
        : {}),
      ...(patch.topBarBadges !== undefined
        ? { topBarBadges: [...patch.topBarBadges] }
        : {}),
      ...(patch.sidebarTabs !== undefined
        ? { sidebarTabs: [...patch.sidebarTabs] }
        : {})
    })
    this.syncMergedAppChrome()
  }

  getMergedAppChrome(): MergedAppChrome {
    if (this.appChromeByPack.size === 0) {
      return {
        actionBarButtons: [],
        topBarBadges: [],
        sidebarTabs: []
      }
    }

    const packIds = [...this.appChromeByPack.keys()].sort(compareIds)
    const actionBarButtons: ActionBarButtonSpec[] = []
    const topBarBadges: TopBarBadgeSpec[] = []
    const sidebarTabs: SidebarTabSpec[] = []

    for (const packId of packIds) {
      const patch = this.appChromeByPack.get(packId)
      if (!patch) continue
      if (patch.actionBarButtons) {
        actionBarButtons.push(...patch.actionBarButtons)
      }
      if (patch.topBarBadges) {
        topBarBadges.push(...patch.topBarBadges)
      }
      if (patch.sidebarTabs) {
        sidebarTabs.push(...patch.sidebarTabs)
      }
    }

    return { actionBarButtons, topBarBadges, sidebarTabs }
  }

  private syncMergedAppChrome(): void {
    const merged = this.getMergedAppChrome()
    this.set(WORKSPACE, AppChrome, merged, {
      allowPersisted: false,
      validateSchema: false
    })
    this.set(WORKSPACE, ActionBar, merged.actionBarButtons, {
      allowPersisted: false,
      validateSchema: false
    })
    this.set(WORKSPACE, TopBarBadges, merged.topBarBadges, {
      allowPersisted: false,
      validateSchema: false
    })
  }

  // -------------------------------------------------------------------------
  // Execution Preview Outputs (Pack-Keyed)
  // -------------------------------------------------------------------------

  setPackPreview(
    packId: string,
    nodeId: NodeId,
    preview: NodePreviewValue | null
  ): void {
    let byPack = this.previewsByPack.get(nodeId)
    if (preview === null) {
      if (!byPack || !byPack.delete(packId)) return
      if (byPack.size === 0) this.previewsByPack.delete(nodeId)
      this.syncMergedPreview(nodeId)
      return
    }
    if (!byPack) {
      byPack = new Map<string, NodePreviewValue>()
      this.previewsByPack.set(nodeId, byPack)
    }
    byPack.set(packId, {
      ...(preview.text !== undefined ? { text: preview.text } : {}),
      ...(preview.markdown !== undefined ? { markdown: preview.markdown } : {}),
      ...(preview.images !== undefined ? { images: [...preview.images] } : {})
    })
    this.syncMergedPreview(nodeId)
  }

  getMergedNodePreview(nodeId: NodeId): NodePreviewValue | undefined {
    const byPack = this.previewsByPack.get(nodeId)
    if (!byPack || byPack.size === 0) return undefined
    return mergePreviewEntries(byPack)
  }

  private syncMergedPreview(nodeId: NodeId): void {
    const merged = this.getMergedNodePreview(nodeId)
    this.set(nodeId, NodePreview, merged, {
      allowPersisted: false,
      validateSchema: false
    })
  }

  setPackProgress(
    packId: string,
    nodeId: NodeId,
    progress: NodeProgressInput
  ): void {
    let byPack = this.progressByPack.get(nodeId)
    if (progress === null) {
      if (!byPack || !byPack.delete(packId)) return
      if (byPack.size === 0) this.progressByPack.delete(nodeId)
      this.syncMergedProgress(nodeId)
      return
    }
    if (!byPack) {
      byPack = new Map<string, NodeProgressValue>()
      this.progressByPack.set(nodeId, byPack)
    }
    byPack.set(packId, normalizeProgressInput(progress))
    this.syncMergedProgress(nodeId)
  }

  getMergedNodeProgress(nodeId: NodeId): NodeProgressValue | undefined {
    const byPack = this.progressByPack.get(nodeId)
    if (!byPack || byPack.size === 0) return undefined
    const packIds = [...byPack.keys()].sort(compareIds)
    return byPack.get(packIds[packIds.length - 1])
  }

  private syncMergedProgress(nodeId: NodeId): void {
    const merged = this.getMergedNodeProgress(nodeId)
    this.set(nodeId, NodeProgress, merged, {
      allowPersisted: false,
      validateSchema: false
    })
  }

  // -------------------------------------------------------------------------
  // Zero-Leak Pack Teardown
  // -------------------------------------------------------------------------

  private deletePackFromWidgetNode(
    byWidget: Map<string, Map<string, WidgetPresentationSpec>>,
    packId: string
  ): boolean {
    let touched = false
    for (const [widgetName, byPack] of byWidget) {
      if (byPack.delete(packId)) {
        touched = true
        if (byPack.size === 0) byWidget.delete(widgetName)
      }
    }
    return touched
  }

  private clearPackWidgetPresentations(packId: string): void {
    const affectedWidgetNodes: NodeId[] = []
    for (const [nodeId, byWidget] of this.widgetPresentationByPack) {
      const touched = this.deletePackFromWidgetNode(byWidget, packId)
      if (byWidget.size === 0) {
        this.widgetPresentationByPack.delete(nodeId)
      }
      if (touched) affectedWidgetNodes.push(nodeId)
    }
    for (const nodeId of affectedWidgetNodes) {
      this.syncMergedWidgetPresentation(nodeId)
    }
  }

  private deleteMatchingNodeBadges(
    nodeBadges: Map<string, StoredBadgeEntry>,
    packId: string,
    source?: 'present' | 'exec'
  ): boolean {
    let touched = false
    for (const [key, entry] of nodeBadges) {
      if (
        entry.packId === packId &&
        (source === undefined || entry.source === source)
      ) {
        nodeBadges.delete(key)
        touched = true
      }
    }
    return touched
  }

  private clearPackBadges(packId: string, source?: 'present' | 'exec'): void {
    const affectedBadgeNodes: NodeId[] = []
    for (const [nodeId, nodeBadges] of this.badgesByNode) {
      const touched = this.deleteMatchingNodeBadges(nodeBadges, packId, source)
      if (nodeBadges.size === 0) {
        this.badgesByNode.delete(nodeId)
      }
      if (touched) affectedBadgeNodes.push(nodeId)
    }
    for (const nodeId of affectedBadgeNodes) {
      this.syncMergedNodeBadges(nodeId)
    }
  }

  private clearPackNodePresentations(packId: string): void {
    const affectedNodeUi = new Set<NodeId>()
    deletePackFromNodeMap(this.nodePresentationByPack, packId, affectedNodeUi)
    deletePackFromNodeMap(this.slotDecorationsByPack, packId, affectedNodeUi)
    for (const nodeId of affectedNodeUi) {
      this.syncMergedNodePresentation(nodeId)
    }
  }

  private clearPackPreviews(packId: string): void {
    const affectedPreviewNodes = new Set<NodeId>()
    deletePackFromNodeMap(this.previewsByPack, packId, affectedPreviewNodes)
    for (const nodeId of affectedPreviewNodes) {
      this.syncMergedPreview(nodeId)
    }
  }

  private clearPackProgress(packId: string): void {
    const affectedProgressNodes = new Set<NodeId>()
    deletePackFromNodeMap(this.progressByPack, packId, affectedProgressNodes)
    for (const nodeId of affectedProgressNodes) {
      this.syncMergedProgress(nodeId)
    }
  }

  /**
   * Removes all presentation contributions (widgets, badges, node UI, chrome) owned by `packId`.
   * Invoked by `EcsRegistries.unregisterPack` via a type-only `EcsWorld` reference.
   */
  clearPackPresentation(packId: string): void {
    this.clearPackWidgetPresentations(packId)
    this.clearPackBadges(packId)
    this.clearPackNodePresentations(packId)
    this.clearPackProgress(packId)
    if (this.appChromeByPack.delete(packId)) {
      this.syncMergedAppChrome()
    }
  }

  /**
   * Removes all execution-phase outputs (previews, progress, and exec badges) owned by `packId`.
   * Invoked by `EcsRegistries.unregisterPack` via a type-only `EcsWorld` reference.
   */
  clearPackExecutionOutputs(packId: string): void {
    this.clearPackPreviews(packId)
    this.clearPackProgress(packId)
    this.clearPackBadges(packId, 'exec')
  }

  // -------------------------------------------------------------------------
  // Phase-Locked Context Factories
  // -------------------------------------------------------------------------

  createWorldReader(): WorldReader {
    const getDocUid = () => this.docUid
    const getTick = () => this.tick
    const queryFn = <S = unknown>(
      filter?: NodeQueryFilter<S>
    ): readonly NodeId<S>[] => this.query(filter)
    return {
      get docUid() {
        return getDocUid()
      },
      get tick() {
        return getTick()
      },
      query: queryFn,
      queryGroups: () => this.queryGroups(),
      get: (entity, token) => this.get(entity, token),
      has: (entity, token) => this.has(entity, token),
      added: (token) => this.added(token),
      changed: (token) => this.changed(token),
      removed: (token) => this.removed(token),
      resource: (token) => this.resource(token),
      setting: (token) => this.setting(token),
      settingChanged: (token) => this.settingChanged(token),
      getNodeDef: (type) => this.getNodeDef(type),
      changedWidgets: (nodeId) => this.changedWidgets(nodeId),
      links: () => this.getLinks(),
      linksFrom: (nodeId) => this.getLinksFrom(nodeId),
      linksTo: (nodeId) => this.getLinksTo(nodeId)
    }
  }

  createLoadCtx(cmdBuffer: EcsCommandBuffer = new EcsCommandBuffer()): LoadCtx {
    const reader = this.createWorldReader()
    return {
      ...reader,
      get docUid() {
        return reader.docUid
      },
      get tick() {
        return reader.tick
      },
      set: (entity, token, value) => {
        this.set(entity, token, value, { allowPersisted: true })
      },
      cmd: cmdBuffer.asLoadCommandSurface()
    }
  }

  createEditCtx(
    source: EditSource,
    cmdBuffer: EcsCommandBuffer = new EcsCommandBuffer()
  ): EditCtx {
    const reader = this.createWorldReader()
    return {
      ...reader,
      get docUid() {
        return reader.docUid
      },
      get tick() {
        return reader.tick
      },
      source,
      set: (entity, token, value) => {
        this.set(entity, token, value, { allowPersisted: true })
      },
      cmd: cmdBuffer.asEditCommandSurface()
    }
  }

  private setPackWidgetPresentationMap(
    packId: string,
    nodeId: NodeId,
    map: Readonly<Record<string, WidgetPresentationSpec>> | undefined
  ): void {
    if (!map) {
      const existing = this.widgetPresentationByPack.get(nodeId)
      if (!existing) return
      for (const widgetName of existing.keys()) {
        this.setPackWidgetUI(packId, nodeId, widgetName, null)
      }
      return
    }
    for (const [widgetName, spec] of Object.entries(map)) {
      this.setPackWidgetUI(packId, nodeId, widgetName, spec)
    }
  }

  private clearPackNodeBadgesForSource(
    packId: string,
    nodeId: NodeId,
    source: 'present' | 'exec'
  ): void {
    const nodeBadges = this.badgesByNode.get(nodeId)
    if (!nodeBadges) return
    for (const entry of nodeBadges.values()) {
      if (entry.packId === packId && entry.source === source) {
        this.setPackBadge(packId, nodeId, entry.badgeId, null, source)
      }
    }
  }

  private setPackBadgeMap(
    packId: string,
    nodeId: NodeId,
    source: 'present' | 'exec',
    map: Readonly<Record<string, NodeBadgeSpec>> | undefined
  ): void {
    if (!map) {
      this.clearPackNodeBadgesForSource(packId, nodeId, source)
      return
    }
    for (const [badgeId, spec] of Object.entries(map)) {
      this.setPackBadge(packId, nodeId, badgeId, spec, source)
    }
  }

  private setPresentComponent(
    packId: string,
    entity: EntityId,
    token: ComponentToken<unknown>,
    value: unknown
  ): void {
    assertEphemeralToken(token, 'PresentCtx.set', packId)
    if (token.id === NodePresentation.id) {
      this.setPackNodeUI(
        packId,
        entity as NodeId,
        (value as NodePresentationSpec | undefined) ?? null
      )
      return
    }
    if (token.id === WidgetPresentation.id) {
      this.setPackWidgetPresentationMap(
        packId,
        entity as NodeId,
        value as Readonly<Record<string, WidgetPresentationSpec>> | undefined
      )
      return
    }
    if (token.id === NodeBadge.id) {
      this.setPackBadgeMap(
        packId,
        entity as NodeId,
        'present',
        value as Readonly<Record<string, NodeBadgeSpec>> | undefined
      )
      return
    }
    if (token.id === AppChrome.id) {
      this.setPackAppChrome(
        packId,
        (value as AppChromePatch | undefined) ?? null
      )
      return
    }
    if (token.id === NodeProgress.id) {
      this.setPackProgress(
        packId,
        entity as NodeId,
        (value as NodeProgressValue | undefined) ?? null
      )
      return
    }
    this.set(entity, token, value, { allowPersisted: false })
  }

  private setExecComponent(
    packId: string,
    entity: EntityId,
    token: ComponentToken<unknown>,
    value: unknown
  ): void {
    assertEphemeralToken(token, 'ExecCtx.set', packId)
    if (token.id === NodePreview.id) {
      this.setPackPreview(
        packId,
        entity as NodeId,
        (value as NodePreviewValue | undefined) ?? null
      )
      return
    }
    if (token.id === NodeProgress.id) {
      this.setPackProgress(
        packId,
        entity as NodeId,
        (value as NodeProgressValue | undefined) ?? null
      )
      return
    }
    if (token.id === NodeBadge.id) {
      this.setPackBadgeMap(
        packId,
        entity as NodeId,
        'exec',
        value as Readonly<Record<string, NodeBadgeSpec>> | undefined
      )
      return
    }
    this.set(entity, token, value, { allowPersisted: false })
  }

  createPresentCtx(
    packId: string,
    onRequestEdit?: (
      reason: string,
      fn: (cmd: DeferredCommandBuffer) => void
    ) => void
  ): PresentCtx {
    const reader = this.createWorldReader()
    return {
      ...reader,
      get docUid() {
        return reader.docUid
      },
      get tick() {
        return reader.tick
      },
      set: (entity, token, value) => {
        this.setPresentComponent(packId, entity, token, value)
      },
      setBadge: (nodeId, badgeId, spec) => {
        this.setPackBadge(packId, nodeId, badgeId, spec, 'present')
      },
      setWidgetUI: (nodeId, widgetName, patch) => {
        this.setPackWidgetUI(packId, nodeId, widgetName, patch)
      },
      setNodeUI: (nodeId, patch) => {
        this.setPackNodeUI(packId, nodeId, patch)
      },
      setSlotDecoration: (nodeId, decoration) => {
        this.setPackSlotDecoration(packId, nodeId, decoration)
      },
      setProgress: (nodeId, progress) => {
        this.setPackProgress(packId, nodeId, progress)
      },
      setAppChrome: (patch) => {
        this.setPackAppChrome(packId, patch)
      },
      requestEdit: (reason, fn) => {
        onRequestEdit?.(reason, fn)
      }
    }
  }

  createExecCtx(
    packId: string,
    onNotify?: (msg: ToastMessage) => void
  ): ExecCtx {
    const reader = this.createWorldReader()
    return {
      ...reader,
      get docUid() {
        return reader.docUid
      },
      get tick() {
        return reader.tick
      },
      set: (entity, token, value) => {
        this.setExecComponent(packId, entity, token, value)
      },
      setBadge: (nodeId, badgeId, spec) => {
        this.setPackBadge(packId, nodeId, badgeId, spec, 'exec')
      },
      setPreview: (nodeId, preview) => {
        this.setPackPreview(packId, nodeId, preview)
      },
      setProgress: (nodeId, progress) => {
        this.setPackProgress(packId, nodeId, progress)
      },
      notify: (msg) => {
        onNotify?.(msg)
      }
    }
  }
}
