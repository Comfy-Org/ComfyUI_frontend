/** Preview stability flag; remains `false` until flagship packs port and pass QA. */
export const STABLE = false as const

/** A version as three whole numbers, compared in order. */
export type ApiVersion = readonly [major: number, minor: number, patch: number]

export type PackId = string & { readonly __brand: 'PackId' }
export type DocumentUid = string & { readonly __brand: 'DocumentUid' }
export type GraphScopeId = string & { readonly __brand: 'GraphScopeId' }
/** One node for its whole life in its open document, kept across undo and redo; retired by a load or a close. Opaque, never saved. */
export type NodeId = string & { readonly __brand: 'comfy.NodeId' }
export type PendingNodeId = `pending:${string}`
export type LinkId = string & { readonly __brand: 'comfy.LinkId' }
/**
 * Identifies a widget name on one node through undo and redo. If legacy code
 * replaces that widget under the same name, the id resolves to its replacement.
 * Read the current record before relying on the widget's type or value.
 */
export type WidgetId = string & { readonly __brand: 'comfy.WidgetId' }
/** A slot, by its node, side and name and occurrence, or by index for an unnamed slot; it lives as long as its node's `NodeId`. */
export type SlotId = string & { readonly __brand: 'comfy.SlotId' }
/** A group, by its saved id in its graph, for as long as its document stays open and unloaded. */
export type GroupId = string & { readonly __brand: 'comfy.GroupId' }
export type SlotSide = 'input' | 'output'
export type SlotName = string

/** Addresses a node slot safely across duplicate promoted names and unnamed slots. */
export type SlotRef =
  | { readonly slot: SlotName; readonly occurrence?: number }
  | { readonly index: number }

/** Ends one registration. Safe to call more than once. */
export type Unsubscribe = () => void

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue }

export interface Point {
  readonly x: number
  readonly y: number
}

export interface Size {
  readonly width: number
  readonly height: number
}

export interface Bounds extends Point, Size {}

/** `'never'` mutes the node and `'bypass'` passes its inputs through. */
export type NodeMode = 'always' | 'never' | 'bypass'

/** The reason a refused context's signal is aborted with. */
export interface PackRefusedReason {
  readonly reason: 'pack_refused'
  readonly message: string
}

export interface ComfyExtensionContext {
  /** The pack of this context: the backend's record of its folder, or `folder:<segment>` with no version; shared by every module of the folder, and empty on a refused context. */
  readonly pack: { readonly id: PackId; readonly version: string | undefined }
  /** Aborts when the pack is deactivated, ending every registration made through this context; a refused context's is aborted with a `PackRefusedReason`. */
  readonly signal: AbortSignal

  readonly documents: DocumentsService
  readonly defs: DefinitionsService
  readonly components: ComponentsService
  readonly present: PresentService
  readonly widgets: WidgetsService
  readonly editors: EditorsService
  readonly assets: AssetsService
  readonly menus: MenusService
  readonly rules: InteractionRulesService
  readonly nodes: NodeOverlayService
  readonly queue: QueueService
  readonly ui: UiService
  readonly commands: CommandsService
  readonly settings: SettingsService
  readonly storage: StorageService
  readonly backend: BackendService
  readonly models: ModelsService
}

export type DocumentLifecyclePhase =
  | 'open'
  | 'activate'
  | 'deactivate'
  | 'close'

export interface DocumentInfo {
  readonly uid: DocumentUid
  readonly name: string | undefined
  readonly path: string | undefined
  readonly rootGraphId: GraphScopeId
}

export interface DocumentsService {
  createEdit(build: (tx: EditBuilder) => void): GraphEditResult
  active(): DocumentReader | undefined
  get(uid: DocumentUid): DocumentReader | undefined
  all(): readonly DocumentInfo[]
  open(
    workflow: Readonly<Record<string, JsonValue>>
  ): Promise<DocumentUid | undefined>
  registerImporter(importer: WorkflowImporter): Unsubscribe
  /**
   * Fires only on local edits, never on undo, redo, remote or load.
   * Re-entrant follow-up commits are capped at 4 passes.
   */
  onLocalCommit(
    listener: (
      event: DocumentCommitEvent & { readonly source: 'local' }
    ) => void
  ): Unsubscribe
  /** Per ADR-GRAPH-DOCUMENT-0026 D3; undo/redo and reloads never fire these. */
  onLifecycle(
    listener: (event: {
      readonly phase: DocumentLifecyclePhase
      readonly doc: DocumentInfo
    }) => void
  ): Unsubscribe
}

export interface NodeRecord {
  readonly id: NodeId
  /** The LiteGraph id the file, the prompt and backend messages use. */
  readonly savedId: string
  readonly graphId: GraphScopeId
  readonly type: string
  readonly title: string
  readonly mode: NodeMode
  readonly collapsed: boolean
  readonly pinned: boolean
  readonly color: string | undefined
  readonly bgColor: string | undefined
  /** Durable requested layout intent (ADR-CRDT-LAYOUT-0003), never DOM measurement. */
  readonly position: Point
  readonly size: Size
  readonly inputs: readonly SlotRecord[]
  readonly outputs: readonly SlotRecord[]
  readonly widgets: readonly WidgetRecord[]
}

export interface SlotRecord {
  readonly id: SlotId
  readonly nodeId: NodeId
  readonly side: SlotSide
  readonly index: number
  readonly name: SlotName
  readonly occurrence: number
  readonly label: string
  readonly type: string
  readonly isWidgetInput: boolean
  readonly isConnected: boolean
}

export interface WidgetRecord {
  readonly id: WidgetId
  readonly nodeId: NodeId
  readonly name: string
  readonly type: string
  readonly label: string | undefined
  readonly value: JsonValue
  readonly disabled: boolean
  readonly hidden: boolean
}

export interface LinkRecord {
  readonly id: LinkId
  readonly graphId: GraphScopeId
  readonly source: { readonly nodeId: NodeId; readonly slot: SlotRef }
  readonly target: { readonly nodeId: NodeId; readonly slot: SlotRef }
  readonly type: string
  readonly isFloating: boolean
}

export interface GroupRecord {
  readonly id: GroupId
  readonly graphId: GraphScopeId
  readonly title: string
  readonly color: string | undefined
  readonly bounds: Bounds
  readonly nodeIds: readonly NodeId[]
}

export interface NodeQuery {
  readonly scope?: 'active' | 'all' | GraphScopeId
  readonly type?: string | readonly string[]
}

export interface DocumentReader {
  readonly info: DocumentInfo
  activeGraphId(): GraphScopeId
  subgraphs(): readonly { readonly id: GraphScopeId; readonly name: string }[]

  queryNodes(query?: NodeQuery): readonly NodeRecord[]
  getLinks(filter?: {
    readonly graphId?: GraphScopeId
    readonly sourceNodeId?: NodeId
    readonly targetNodeId?: NodeId
  }): readonly LinkRecord[]
  getGroups(graphId?: GraphScopeId): readonly GroupRecord[]
  measureNodesBounds(
    nodeIds: readonly NodeId[],
    options?: { readonly padding?: number }
  ): Bounds | undefined
  getSelection(): readonly NodeId[]
  getComponent<T = JsonValue>(
    ref: ComponentRef<T>,
    targetId: NodeId | WidgetId | DocumentUid
  ): T | undefined

  select(nodeIds: readonly NodeId[]): boolean
  snapshot(): Readonly<Record<string, JsonValue>>

  edit(
    build: (tx: EditBuilder) => void,
    options?: { readonly coalesceKey?: string }
  ): DispatchResult
  /** Checks the list before applying it as one undo step. See DispatchResult for partial application. */
  dispatch(
    ops: readonly GraphOp[],
    options?: { readonly coalesceKey?: string }
  ): DispatchResult
  /** Each commit of this document, its load's included; a pass's edits join the change's undo step, and an undo or redo update may not edit the saved document. */
  onCommit(listener: (event: DocumentCommitEvent) => void): Unsubscribe
}

export interface NodeDraft {
  readonly id: NodeId | PendingNodeId
  title(value: string): NodeDraft
  mode(value: NodeMode): NodeDraft
  collapsed(value: boolean): NodeDraft
  pinned(value: boolean): NodeDraft
  color(value: string | null): NodeDraft
  bgColor(value: string | null): NodeDraft
  move(position: Point): NodeDraft
  resize(size: Size): NodeDraft
  widgets(values: Readonly<Record<string, JsonValue>>): NodeDraft
  addInput(slot: { readonly name: string; readonly type: string }): NodeDraft
  removeInput(slot: SlotRef | string): NodeDraft
  addOutput(slot: { readonly name: string; readonly type: string }): NodeDraft
  removeOutput(slot: SlotRef | string): NodeDraft
  set<T = JsonValue>(ref: ComponentRef<T>, value: T | undefined): NodeDraft
  /** Removes a migrated legacy key from `node.properties` / top-level legacy fields. */
  deleteLegacyProperty(key: string): NodeDraft
  remove(): void
}

export interface GroupDraft {
  readonly id: GroupId
  bounds(
    bounds: Bounds,
    patch?: { readonly title?: string; readonly color?: string | null }
  ): GroupDraft
  remove(): void
}

export interface EditBuilder {
  addNode(
    type: string,
    options?: Pick<
      Extract<GraphOp, { op: 'addNode' }>,
      'graphId' | 'title' | 'position'
    >
  ): NodeDraft
  node(id: NodeId | PendingNodeId): NodeDraft
  addGroup(group: Omit<Extract<GraphOp, { op: 'addGroup' }>, 'op'>): EditBuilder
  group(groupId: GroupId): GroupDraft
  connect(
    source: { readonly nodeId: NodeId | PendingNodeId; readonly slot: SlotRef },
    target: { readonly nodeId: NodeId | PendingNodeId; readonly slot: SlotRef }
  ): EditBuilder
  disconnect(
    target: Omit<Extract<GraphOp, { op: 'disconnect' }>, 'op'>
  ): EditBuilder
}

export type GraphOp =
  | {
      readonly op: 'addNode'
      readonly graphId?: GraphScopeId
      readonly type: string
      readonly title?: string
      readonly position?: Point
      readonly tempId?: string
    }
  | { readonly op: 'removeNode'; readonly nodeId: NodeId | PendingNodeId }
  | {
      readonly op: 'setNodeFields'
      readonly nodeId: NodeId | PendingNodeId
      readonly title?: string
      readonly mode?: NodeMode
      readonly collapsed?: boolean
      readonly pinned?: boolean
      readonly color?: string | null
      readonly bgColor?: string | null
    }
  | {
      readonly op: 'moveNodes'
      readonly moves: readonly {
        readonly nodeId: NodeId | PendingNodeId
        readonly position: Point
      }[]
    }
  | {
      readonly op: 'resizeNodes'
      readonly resizes: readonly {
        readonly nodeId: NodeId | PendingNodeId
        readonly size: Size
      }[]
    }
  | {
      readonly op: 'setWidgetValues'
      readonly nodeId: NodeId | string
      readonly values: Readonly<Record<string, JsonValue>>
    }
  | {
      readonly op: 'addInput'
      readonly nodeId: NodeId | PendingNodeId
      readonly name: string
      readonly type: string
    }
  | {
      readonly op: 'removeInput'
      readonly nodeId: NodeId | PendingNodeId
      readonly slot: SlotRef
    }
  | {
      readonly op: 'addOutput'
      readonly nodeId: NodeId | PendingNodeId
      readonly name: string
      readonly type: string
    }
  | {
      readonly op: 'removeOutput'
      readonly nodeId: NodeId | PendingNodeId
      readonly slot: SlotRef
    }
  | {
      readonly op: 'connect'
      readonly source: {
        readonly nodeId: NodeId | string
        readonly slot: SlotRef
      }
      readonly target: {
        readonly nodeId: NodeId | string
        readonly slot: SlotRef
      }
    }
  | {
      readonly op: 'disconnect'
      readonly linkId?: LinkId
      readonly target?: {
        readonly nodeId: NodeId | PendingNodeId
        readonly slot: SlotRef
      }
    }
  | {
      readonly op: 'addGroup'
      readonly graphId?: GraphScopeId
      readonly title: string
      readonly bounds: Bounds
      readonly color?: string
    }
  | { readonly op: 'removeGroup'; readonly groupId: GroupId }
  | {
      readonly op: 'setGroupBounds'
      readonly groupId: GroupId
      readonly bounds: Bounds
      readonly title?: string
      readonly color?: string | null
    }
  | {
      readonly op: 'setComponent'
      readonly componentKey: string
      readonly targetId: NodeId | PendingNodeId | WidgetId | DocumentUid
      readonly value: unknown
    }
  | {
      readonly op: 'deleteLegacyProperty'
      readonly nodeId: NodeId | PendingNodeId
      readonly key: string
    }
  | {
      readonly op: 'setProperty'
      readonly nodeId: NodeId | PendingNodeId
      readonly name: string
      readonly value: JsonValue
    }
  | {
      readonly op: 'removeWidget'
      readonly nodeId: NodeId | PendingNodeId
      readonly name: string
    }
  | {
      readonly op: 'setWidgetOptions'
      readonly nodeId: NodeId | PendingNodeId
      readonly name: string
      readonly patch: WidgetOptionsPatch
    }
  | {
      readonly op: 'patchSlot'
      readonly nodeId: NodeId | PendingNodeId
      readonly side: SlotSide
      readonly slot: SlotRef
      readonly patch: SlotPatch
    }

/** A widget's shown `label`, and any of its options by key. */
export type WidgetOptionsPatch = Readonly<Record<string, JsonValue>>

/** What `patchSlot` changes on a slot; a field left out stays as it is. */
export interface SlotPatch {
  readonly name?: string
  readonly label?: string | null
  readonly type?: string
}

export type DispatchFailureReason =
  | 'invalid_edit'
  | 'edit_not_allowed'
  | 'document_closed'
  | 'document_inactive'
  | 'unknown_node_type'
  | 'entity_not_found'
  | 'ambiguous_slot'
  | 'name_taken'
  | 'not_editable'
  | 'incompatible_connection'
  | 'connection_vetoed'
  | 'property_vetoed'
  | 'invalid_component_value'
  | 'unsupported_in_shared_doc'
  | 'node_creation_failed'
  | 'apply_failed'

/**
 * A failure at `check` leaves the document untouched. At `apply`, an earlier
 * operation may already have changed it. For example, a legacy node may veto
 * the link after a title change. Use `failedIndex` and `createdNodes` to inspect
 * partial progress. One undo reverts the step. Retrying every op can duplicate work.
 */
export type DispatchResult<Value = never> =
  | {
      readonly ok: true
      readonly createdNodes: Readonly<Record<string, NodeId>>
      readonly value?: Value
    }
  | {
      readonly ok: false
      readonly failedIndex: number
      readonly reason: DispatchFailureReason
      readonly message: string
      readonly stage: 'check' | 'apply'
      readonly createdNodes: Readonly<Record<string, NodeId>>
      readonly value?: undefined
    }

export type GraphEditResult =
  | { readonly ok: true; readonly ops: readonly GraphOp[] }
  | Extract<DispatchResult, { ok: false }>

export type CommitSource = 'local' | 'remote' | 'load' | 'undo' | 'redo'

/** A widget value a change wrote: the value before the change and after it. */
export interface WidgetChange {
  readonly nodeId: NodeId
  readonly widgetId: WidgetId
  readonly name: string
  readonly value: JsonValue | undefined
  readonly previous: JsonValue | undefined
}

/** One change of a document's saved state; the node lists are disjoint, and a node added and removed in one change is in none. */
export interface CommitEvent {
  readonly documentUid: DocumentUid
  /** Rises by one with each commit of the document. */
  readonly version: number
  readonly source: CommitSource
  readonly ops: readonly GraphOp[]
  readonly addedNodeIds: readonly NodeId[]
  readonly changedNodeIds: readonly NodeId[]
  readonly removedNodeIds: readonly NodeId[]
  /** Widget writes in a local or remote change, one entry per widget; `[]` for a load, an undo or a redo. */
  readonly changedWidgets: readonly WidgetChange[]
  readonly changedLinks: readonly LinkId[]
  /** Only on a load's own commit. */
  readonly reloaded?: true
}

/** A commit delivered to a listener: `pass` 1 with the change, then one pass for each change the passes before it made, at most 4. */
export interface DocumentCommitEvent extends CommitEvent {
  readonly doc: DocumentReader
  readonly pass: number
}

export type ComponentTarget = 'node' | 'widget' | 'document'

export interface ComponentRef<T = JsonValue> {
  readonly key: string
  readonly target: ComponentTarget
  readonly __type?: T
}

export interface ComponentsService {
  define<T = JsonValue>(def: {
    readonly key: string
    readonly target: ComponentTarget
    readonly parse: (raw: unknown) => T | undefined
    /** One-way read-only migration from legacy V1 top-level fields or node.properties. */
    readonly migrateLegacy?: (
      legacy: Readonly<Record<string, unknown>>
    ) => T | undefined
    readonly persist?: boolean
  }): ComponentRef<T>
  /** Typed token registration (single schema -> TS type + runtime parse). */
  register<T, Target extends ComponentTarget, Persist extends boolean>(
    token: ComponentToken<T, Target, Persist>
  ): ComponentToken<T, Target, Persist>
}

export interface DefinitionsService {
  get(type: string): NodeDefInfo | undefined
  has(type: string): boolean
  all(): readonly NodeDefInfo[]
  isTypeCompatible(outputType: string, inputType: string): boolean
  /**
   * Registers a custom slot type color: single owner per custom type,
   * refuses overriding core built-in ComfyUI slot types.
   */
  setTypeColor(slotType: string, color: string): Unsubscribe
  getTypeColor(slotType: string): string | undefined
  /** Saves, or stops saving, the widget values of each node of `nodeTypes` that joins a graph after this call; refused for a type whose widget values are the user's content. */
  setSerializeWidgets(
    nodeTypes: string | readonly string[],
    serialize: boolean
  ): Unsubscribe
  /** Re-fetches node definitions and combo lists after model or file changes. */
  refresh(): Promise<boolean>
  onRefreshed(listener: () => void): Unsubscribe
}

export interface NodeDefInfo {
  readonly type: string
  readonly title: string
  readonly category: string
  readonly description: string
  readonly isOutputNode: boolean
  readonly inputs: readonly {
    readonly name: string
    readonly type: string
    readonly options: Readonly<Record<string, JsonValue>>
  }[]
  readonly outputs: readonly { readonly name: string; readonly type: string }[]
}

export interface WidgetSizingSpec {
  readonly minHeight?: number
  readonly maxHeight?: number
  readonly grow?: boolean
}

export interface WidgetInteractionSpec {
  readonly captureDrag?: boolean
  readonly captureWheel?: boolean
}

export interface WidgetTypeDefinition {
  /** Declarative sizing per ADR-WIDGET-LAYOUT-0054. */
  readonly sizing?: WidgetSizingSpec
  /** Declarative pointer/wheel isolation for scrubbers, point canvases, and 3D viewports. */
  readonly interaction?: WidgetInteractionSpec
  /** Set `false` for transient widgets so they never leak into saved workflows. */
  readonly serialize?: boolean
  readonly defaultValue?: JsonValue
  render(
    container: HTMLElement,
    binding: WidgetBinding,
    signal: AbortSignal
  ): void
}

export interface AttachedWidgetDefinition {
  readonly id: string
  readonly sizing?: WidgetSizingSpec
  readonly interaction?: WidgetInteractionSpec
  /** Companion widgets attached at runtime are always non-serialized. */
  readonly serialize?: false
  render(
    container: HTMLElement,
    binding: WidgetBinding,
    signal: AbortSignal
  ): void
}

export interface WidgetsService {
  defineType(type: string, def: WidgetTypeDefinition): Unsubscribe
  /** Mounts a non-serialized companion preview widget onto existing node types. */
  attachToNodeTypes(
    nodeTypes: readonly string[],
    def: AttachedWidgetDefinition
  ): Unsubscribe
}

export interface WidgetBinding {
  readonly documentUid: DocumentUid
  readonly nodeId: NodeId
  readonly widgetId: WidgetId
  readonly name: string
  readonly options: Readonly<Record<string, JsonValue>>
  readonly theme: ThemeTokens
  /** Pack-scoped ephemeral presentation writer for updating previews without caching. */
  readonly ephemeral?: EphemeralPresentWriter
  getValue(): JsonValue | undefined
  getSiblingValue?(widgetName: string): JsonValue | undefined
  setValue(
    value: JsonValue,
    options?: { readonly coalesceKey?: string }
  ): boolean
  onChange(listener: (next: JsonValue | undefined) => void): Unsubscribe
  onThemeChange(listener: (theme: ThemeTokens) => void): Unsubscribe
}

export interface ThemeTokens {
  readonly surface: string
  readonly surfaceHover: string
  readonly border: string
  readonly text: string
  readonly textMuted: string
  readonly accent: string
}

export interface CompletionQuery {
  readonly text: string
  readonly cursor: number
  readonly trigger: string
  readonly nodeType: string
  readonly widgetName?: string
}

export interface CompletionProvider {
  readonly id: string
  readonly triggers: readonly string[]
  readonly triggerOnWord?: boolean
  readonly inputTypes?: readonly string[]
  provideCompletions(
    query: CompletionQuery,
    signal: AbortSignal
  ): Promise<readonly CompletionItem[]>
}

export interface TextCommandInput {
  readonly text: string
  readonly selectionStart: number
  readonly selectionEnd: number
  readonly nodeType: string
  readonly widgetName?: string
}

export interface TextCommandEdit {
  readonly text: string
  readonly selectionStart: number
  readonly selectionEnd: number
}

export interface TextCommandDefinition {
  readonly id: string
  readonly keybinding: string
  readonly inputTypes?: readonly string[]
  apply(input: TextCommandInput): TextCommandEdit | undefined
}

export interface EditorsService {
  registerCompletionProvider(provider: CompletionProvider): Unsubscribe
  /** Single-winner host keymap text command with surfaced conflict warnings. */
  registerTextCommand(command: TextCommandDefinition): Unsubscribe
}

export interface CompletionItem {
  readonly label: string
  readonly insertText: string
  readonly detail?: string
  readonly previewUrl?: string
  readonly replaceRange?: readonly [start: number, end: number]
}

export interface AssetMetadataProvider {
  readonly id: string
  readonly folders: readonly string[]
  getMetadata(
    folder: string,
    filename: string,
    signal: AbortSignal
  ): Promise<AssetMetadata | undefined>
}

export interface AssetsService {
  registerMetadataProvider(provider: AssetMetadataProvider): Unsubscribe
  upload: PromptAssetsHelper['upload']
}

export interface AssetMetadata {
  readonly previewUrl?: string
  readonly description?: string
  readonly triggerWords?: readonly string[]
  readonly baseModel?: string
  readonly badges?: readonly string[]
}

export type MenuTarget = 'node' | 'selection' | 'group' | 'canvas' | 'link'

export type MenuActionDefinition = {
  readonly target: MenuTarget
  readonly group?: string
  /** Deterministic sort key within a pack or group across multi-file packs. */
  readonly order?: number
  readonly when?: (ctx: MenuContext) => boolean
  readonly run?: (ctx: MenuContext) => void | Promise<void>
  readonly children?: (ctx: MenuContext) => readonly {
    readonly id: string
    readonly label: string
    readonly run: () => void
  }[]
} & (
  | {
      readonly id: string
      readonly label: string | ((ctx: MenuContext) => string)
      readonly command?: undefined
    }
  | {
      readonly command: CommandToken
      readonly id?: string
      readonly label?: string | ((ctx: MenuContext) => string)
    }
)

export interface MenusService {
  addAction(action: MenuActionDefinition): Unsubscribe
}

export interface MenuContext {
  readonly doc: DocumentReader
  readonly nodeId?: NodeId
  readonly selectedNodeIds: readonly NodeId[]
  readonly groupId?: GroupId
  /** Present for link actions. Resolve against the active graph at invocation. */
  readonly linkId?: LinkId
  /** Pack-scoped ephemeral presentation writer for updating previews from menu actions. */
  readonly ephemeral?: EphemeralPresentWriter
}

export interface ConnectionCandidate {
  readonly doc: DocumentReader
  readonly source: {
    readonly nodeId: NodeId
    readonly type: string
    readonly slot: SlotRef
    readonly slotType: string
  }
  readonly target: {
    readonly nodeId: NodeId
    readonly type: string
    readonly slot: SlotRef
    readonly slotType: string
  }
}

export interface NodeDropHandler {
  readonly nodeTypes: readonly string[]
  readonly canDrop: (file: {
    readonly name?: string
    readonly type: string
  }) => boolean
  /** Return `true` if claimed, or `false` to fall through. */
  readonly onDrop: (
    doc: DocumentReader,
    nodeId: NodeId,
    file: File
  ) => boolean | Promise<boolean>
}

export interface WidgetPresentation {
  readonly hidden?: boolean
  readonly disabled?: boolean
}

export interface WidgetNormalizeEvent {
  readonly doc: DocumentReader
  readonly nodeId: NodeId
  readonly nodeType: string
  readonly widgetName: string
  readonly value: JsonValue
}

export interface InteractionRulesService {
  registerConnectionRule(
    rule: (candidate: ConnectionCandidate) => boolean
  ): Unsubscribe
  registerNodeDropHandler(handler: NodeDropHandler): Unsubscribe
  /** Read-only UI visibility/disabled rule; never mutates `widgets_values` or serialization. */
  registerWidgetPresentationRule(
    rule: (
      node: NodeRecord,
      widget: WidgetRecord
    ) => WidgetPresentation | undefined
  ): Unsubscribe
  /** Node double-click notification. */
  onNodeDoubleClick(
    listener: (event: {
      readonly doc: DocumentReader
      readonly nodeId: NodeId
    }) => void
  ): Unsubscribe
  /**
   * Pre-commit widget value normalizer. Runs inside the same edit commit so
   * normalization never creates a 2nd undo step.
   */
  registerWidgetNormalizer(
    rule: (event: WidgetNormalizeEvent) => JsonValue | undefined
  ): Unsubscribe
}

export interface NodeStatusOverlay {
  readonly level: 'info' | 'warning' | 'error'
  readonly text: string
}

export interface NodeOverlayService {
  setStatus(
    docUid: DocumentUid,
    nodeId: NodeId,
    status: NodeStatusOverlay | null
  ): void
  setProgress(
    docUid: DocumentUid,
    nodeId: NodeId,
    fraction: number | null
  ): void
  /** A pack's memory per node, kept across undo and redo; never saved, cloned or sent. */
  createState<T>(): NodeState<T>
}

/** Values kept per node. An entry goes when a load or a close retires its node's id, and all go when the pack's signal aborts. */
export interface NodeState<T> {
  get(nodeId: NodeId): T | undefined
  /** `false`, and nothing kept, for an id no open workflow knows. */
  set(nodeId: NodeId, value: T): boolean
  has(nodeId: NodeId): boolean
  delete(nodeId: NodeId): boolean
}

export interface ExecutionStartEvent {
  readonly docUid: DocumentUid
  readonly promptId?: string
}

export interface NodeExecutingEvent {
  readonly docUid: DocumentUid
  readonly nodeId: NodeId
  readonly nodeType?: string
  readonly at: number
}

export interface NodeExecutedEvent {
  readonly docUid: DocumentUid
  readonly nodeId: NodeId
  readonly nodeType?: string
  readonly at?: number
  readonly output: Readonly<Record<string, JsonValue>>
}

export interface QueueService {
  run(
    docUid: DocumentUid,
    options?: { readonly targetNodeIds?: readonly NodeId[] }
  ): Promise<boolean>
  interrupt(): Promise<void>
  pending(): number
  onAfterRun(
    listener: (event: {
      readonly docUid: DocumentUid
      readonly promptIds: readonly string[]
    }) => void
  ): Unsubscribe
  onRejected(listener: (docUid: DocumentUid) => void): Unsubscribe
  onPendingChanged(listener: (pending: number) => void): Unsubscribe
  /** Fires when a queued prompt begins executing, providing an ephemeral writer for run-start resets. */
  onExecutionStart(
    listener: (
      event: ExecutionStartEvent,
      present: EphemeralPresentWriter
    ) => void
  ): Unsubscribe
  onNodeExecuting(
    listener: (
      event: NodeExecutingEvent,
      present: EphemeralPresentWriter
    ) => void
  ): Unsubscribe
  onNodeExecuted(
    listener: (
      event: NodeExecutedEvent,
      present: EphemeralPresentWriter
    ) => void
  ): Unsubscribe
  onNodePreview(
    listener: (event: {
      readonly docUid: DocumentUid
      readonly nodeId: NodeId
      readonly blob: Blob
    }) => void
  ): Unsubscribe
  /** Staged prompt transform pipeline: `'prepare' -> 'expand' -> 'template'`. */
  registerPromptTransform(def: PromptTransformDefinition): Unsubscribe
  /**
   * @deprecated Legacy virtual-graph bridge for top packs until Python V3 expansion lands.
   */
  registerLegacyVirtualResolver(
    def: LegacyVirtualResolverDefinition
  ): Unsubscribe
}

export interface TopBarBadgePatch {
  readonly text?: string
  readonly label?: string
  readonly variant?: 'info' | 'warning' | 'error'
  readonly tooltip?: string
}

export interface UiService {
  addSidebarTab(tab: {
    readonly id: string
    readonly title: string
    readonly icon?: string
    render(el: HTMLElement, signal: AbortSignal): void
  }): Unsubscribe
  addBottomPanel(panel: {
    readonly id: string
    readonly title: string
    render(el: HTMLElement, signal: AbortSignal): void
  }): Unsubscribe
  addTopBarBadge(badge: {
    readonly id: string
    readonly text: string
    readonly label?: string
    readonly variant?: 'info' | 'warning' | 'error'
    readonly tooltip?: string
  }): {
    update(patch: TopBarBadgePatch): void
    remove(): void
  }
  addActionBarButton(button: {
    readonly id: string
    readonly icon: string
    readonly label?: string
    readonly tooltip?: string
    run(): void
  }): { remove(): void }
  openDialog(dialog: {
    readonly key: string
    readonly title?: string
    render(el: HTMLElement, signal: AbortSignal): void
  }): { close(): void }
  prompt(opts: {
    readonly label: string
    readonly value?: string
    readonly placeholder?: string
  }): Promise<string | undefined>
  notify(opts: {
    readonly severity?: 'success' | 'info' | 'warn' | 'error'
    readonly summary: string
    readonly detail?: string
    readonly life?: number
  }): void
}

export interface CommandsService {
  register(cmd: {
    readonly id: string
    readonly label: string
    readonly keybinding?: string
    readonly scope?: 'global' | 'canvas'
    run(): void | Promise<void>
  }): Unsubscribe
  register(token: CommandToken, run: () => void | Promise<void>): Unsubscribe
  /** Runs a command; `false`, running nothing, inside a callback that may not edit. */
  run(id: string | CommandToken): Promise<boolean>
}

export interface SettingDefinition {
  readonly id: string
  readonly name: string
  readonly type: 'boolean' | 'number' | 'slider' | 'combo' | 'text' | 'color'
  readonly defaultValue: string | number | boolean
  readonly tooltip?: string
  readonly category?: readonly string[]
  readonly options?: readonly (
    | string
    | { readonly value: string | number; readonly label: string }
  )[]
  readonly attrs?: {
    readonly min?: number
    readonly max?: number
    readonly step?: number
  }
}

export interface SettingsService {
  declare(def: SettingDefinition): void
  register<T extends string | number | boolean>(token: SettingToken<T>): void
  get<T extends string | number | boolean>(token: SettingToken<T>): T
  get(id: string): JsonValue | undefined
  set<T extends string | number | boolean>(
    token: SettingToken<T>,
    value: T
  ): Promise<void>
  set(id: string, value: JsonValue): Promise<void>
  onChange<T extends string | number | boolean>(
    token: SettingToken<T>,
    listener: (value: T, previous: T) => void
  ): Unsubscribe
  onChange(
    id: string,
    listener: (
      value: JsonValue | undefined,
      previous: JsonValue | undefined
    ) => void
  ): Unsubscribe
}

export interface StorageService {
  get<T>(token: StorageToken<T>): Promise<T>
  get(relativePath: string): Promise<string | undefined>
  set<T>(token: StorageToken<T>, value: T): Promise<boolean>
  set(relativePath: string, text: string): Promise<boolean>
  remove(relativePath: string): Promise<boolean>
  list(folder?: string): Promise<readonly string[] | undefined>
}

export interface BackendService {
  url(route: string): string
  assetUrl(route: string): string
  fetch(route: string, init?: RequestInit): Promise<Response>
  on(event: string, listener: (payload: JsonValue) => void): Unsubscribe
  /** Resolves the backend's node API version, such as `'4.0.0'`, or `undefined` on a ComfyUI without the V4 API. */
  getApiVersion(): Promise<string | undefined>
  /** Resolves whether the backend ships the additive feature `name`; an unknown name, or a backend that lists none, gives `false`. */
  hasFeature(name: string): Promise<boolean>
}

export interface ModelsService {
  list(folder: string): Promise<readonly string[] | undefined>
}

export interface WorkflowImporter {
  readonly id: string
  readonly mimeTypes?: readonly string[]
  readonly extensions?: readonly string[]
  readonly maxBytes: number
  parse(
    bytes: Uint8Array,
    meta: { readonly name: string; readonly type: string }
  ): Promise<
    | { readonly workflow: Record<string, JsonValue> | string }
    | { readonly prompt: Record<string, JsonValue> | string }
    | undefined
  >
}

export interface SettingSchemaMeta {
  readonly name?: string
  readonly tooltip?: string
  readonly category?: readonly string[]
  readonly min?: number
  readonly max?: number
  readonly step?: number
  readonly options?: readonly (
    | string
    | { readonly value: string | number; readonly label: string }
  )[]
}

/**
 * Standard-Schema-compatible schema descriptor: one schema drives TypeScript
 * inference (`InferSchema<S>`) and runtime validation of savable JSON.
 */
export interface ExtSchema<T = unknown> {
  readonly kind:
    | 'string'
    | 'number'
    | 'boolean'
    | 'enum'
    | 'literal'
    | 'array'
    | 'object'
    | 'optional'
    | 'nullable'
    | 'custom'
  readonly defaultValue?: T
  readonly meta?: SettingSchemaMeta
  parse(raw: unknown): T | undefined
}

export type InferSchema<S> = S extends ExtSchema<infer T> ? T : never

export interface StringSchemaOptions extends SettingSchemaMeta {
  readonly default?: string
  readonly minLength?: number
  readonly maxLength?: number
}

export interface NumberSchemaOptions extends SettingSchemaMeta {
  readonly default?: number
  readonly int?: boolean
}

export interface BooleanSchemaOptions extends SettingSchemaMeta {
  readonly default?: boolean
}

export interface EnumSchemaOptions<V extends string> extends SettingSchemaMeta {
  readonly default?: V
}

type OptionalKeys<Shape extends Record<string, ExtSchema>> = {
  [K in keyof Shape]: undefined extends InferSchema<Shape[K]> ? K : never
}[keyof Shape]

type RequiredKeys<Shape extends Record<string, ExtSchema>> = Exclude<
  keyof Shape,
  OptionalKeys<Shape>
>

/** What an object schema of `Shape` parses to; a member whose schema allows `undefined` is optional. */
export type ShapeOutput<Shape extends Record<string, ExtSchema>> = {
  readonly [K in RequiredKeys<Shape>]: InferSchema<Shape[K]>
} & {
  readonly [K in OptionalKeys<Shape>]?: Exclude<
    InferSchema<Shape[K]>,
    undefined
  >
}

/** How `comfy.defineCommand` labels a command, binds a key to it and scopes that key. */
export interface DefineCommandOptions {
  readonly label: string
  readonly keybinding?: string
  readonly scope?: 'global' | 'canvas'
}

/** How the settings panel shows a setting from `comfy.defineSetting`, over what its schema names. */
export interface DefineSettingOptions {
  readonly name?: string
  readonly tooltip?: string
  readonly category?: readonly string[]
}

/** The value `ctx.storage` reads for a `comfy.defineStorage` file that is missing or fails its schema. */
export interface DefineStorageOptions<T> {
  readonly default: T
}

/** A node type's typed widgets and its input and output names, for `comfy.defineNodeSpec`. */
export interface DefineNodeSpecOptions<
  TWidgets extends Record<string, ExtSchema>
> {
  readonly widgets: TWidgets
  readonly inputs?: readonly string[]
  readonly outputs?: readonly string[]
}

/** How `comfy.defineComponent` stores a component and checks its value. */
export interface DefineComponentOptions<
  T,
  Target extends ComponentTarget,
  Persist extends boolean
> {
  readonly target: Target
  readonly persist?: Persist
  readonly schema: ExternalSchema<T>
  readonly migrateLegacy?: (
    legacy: Readonly<Record<string, unknown>>
  ) => T | undefined
}

/** The schema builder `comfy.t`. */
export interface SchemaBuilder {
  string(options?: StringSchemaOptions): ExtSchema<string>
  number(options?: NumberSchemaOptions): ExtSchema<number>
  boolean(options?: BooleanSchemaOptions): ExtSchema<boolean>
  enum<const Values extends readonly [string, ...string[]]>(
    values: Values,
    options?: EnumSchemaOptions<Values[number]>
  ): ExtSchema<Values[number]>
  literal<const V extends string | number | boolean>(value: V): ExtSchema<V>
  array<Item>(
    itemSchema: ExtSchema<Item>,
    options?: { readonly default?: readonly Item[] }
  ): ExtSchema<readonly Item[]>
  object<Shape extends Record<string, ExtSchema>>(
    shape: Shape
  ): ExtSchema<ShapeOutput<Shape>>
  optional<T>(inner: ExtSchema<T>): ExtSchema<T | undefined>
  nullable<T>(inner: ExtSchema<T>): ExtSchema<T | null>
  custom<T>(parse: (raw: unknown) => T | undefined): ExtSchema<T>
}

/** Duck-typed Standard Schema v1 (`~standard.validate`) or Zod-style `{ safeParse }`. */
export type ExternalSchema<T = unknown> =
  | ExtSchema<T>
  | {
      readonly safeParse: (
        raw: unknown
      ) =>
        | { readonly success: true; readonly data: T }
        | { readonly success: false }
    }
  | {
      readonly '~standard': {
        readonly validate: (
          raw: unknown
        ) => { readonly value: T } | { readonly issues: readonly unknown[] }
      }
    }

/**
 * Typed component token returned by `defineComponent()`.
 * Compatible with `ComponentRef<T>` while carrying its schema and legacy migrator.
 */
export interface ComponentToken<
  T = JsonValue,
  Target extends ComponentTarget = ComponentTarget,
  Persist extends boolean = boolean
> extends ComponentRef<T> {
  readonly target: Target
  readonly persist: Persist
  readonly schema: ExternalSchema<T>
  readonly migrateLegacy?: (
    legacy: Readonly<Record<string, unknown>>
  ) => T | undefined
  parse(raw: unknown): T | undefined
}

/** Typed command token shared cleanly between `commands.register` and `menus.addAction`. */
export interface CommandToken {
  readonly __tokenKind: 'CommandToken'
  readonly id: string
  readonly label: string
  readonly keybinding?: string
  readonly scope?: 'global' | 'canvas'
}

/** Typed setting token returned by `defineSetting()`. */
export interface SettingToken<T extends string | number | boolean> {
  readonly __tokenKind: 'SettingToken'
  readonly id: string
  readonly defaultValue: T
  readonly definition: SettingDefinition
  readonly schema: ExtSchema<T>
}

/** Typed pack-scoped storage token returned by `defineStorage()`. */
export interface StorageToken<T = unknown> {
  readonly __tokenKind: 'StorageToken'
  readonly path: string
  readonly defaultValue: T
  readonly schema: ExternalSchema<T>
  parse(raw: unknown): T | undefined
}

/**
 * Optional typed node specification mirroring Python V3 `io.Schema`; infers
 * widget value types and catches widget-name typos at compile time.
 */
export interface NodeSpec<
  TWidgets extends Record<string, ExtSchema> = Record<string, ExtSchema>,
  TType extends string = string
> {
  readonly __tokenKind: 'NodeSpec'
  readonly type: TType
  readonly widgets: TWidgets
  readonly inputs?: readonly string[]
  readonly outputs?: readonly string[]
}

export type NodeSpecWidgets<S extends NodeSpec> = {
  readonly [K in keyof S['widgets']]: InferSchema<S['widgets'][K]>
}

export type TypedNodeId<S extends NodeSpec> = NodeId & {
  readonly __nodeSpec?: S['type']
}

export interface TypedNodeView<S extends NodeSpec> {
  readonly id: TypedNodeId<S>
  readonly record: NodeRecord
  readonly widgets: NodeSpecWidgets<S>
}

/** Monotone visibility state (`hidden > disabled > visible`). */
export type WidgetVisibilityState = 'visible' | 'disabled' | 'hidden'

export interface WidgetStateDirective {
  readonly state: WidgetVisibilityState
  readonly reason?: string
}

export type WidgetDirectiveMap<WidgetNames extends string = string> = {
  readonly [K in WidgetNames]?: WidgetStateDirective
}

export interface NodeSizeConstraints {
  readonly minSize?: readonly [width: number, height: number]
  readonly maxSize?: readonly [width: number, height: number]
  readonly resizable?: boolean
  readonly fitHeight?: boolean
  readonly hideOutputImages?: boolean
}

export interface SlotDecoration {
  readonly color?: string
  readonly shape?: 'circle' | 'box' | 'arrow' | 'grid'
  readonly label?: string
}

export interface NodePresentationResult<WidgetNames extends string = string> {
  readonly widgets?: WidgetDirectiveMap<WidgetNames>
  readonly node?: NodeSizeConstraints
  readonly slots?: Readonly<Record<string, SlotDecoration>>
}

export interface AppChromeEnv {
  readonly isCloud: boolean
  readonly themeName?: string
}

export interface AppChromePresentation {
  readonly topBarBadges?: readonly {
    readonly id: string
    readonly text: string
    readonly tone?: 'info' | 'warning' | 'error'
    readonly tooltip?: string
  }[]
  readonly actionBarButtons?: readonly {
    readonly id: string
    readonly commandId: string
    readonly icon: string
    readonly label?: string
    readonly tooltip?: string
  }[]
}

export interface EphemeralMediaPreviewItem {
  readonly url: string
  readonly kind: 'image' | 'video' | 'audio'
}

export interface EphemeralTextPreviewItem {
  readonly kind: 'text'
  readonly lines: readonly string[]
}

export type EphemeralPreviewItem =
  | EphemeralMediaPreviewItem
  | EphemeralTextPreviewItem

export type EphemeralPreviewInput =
  | readonly EphemeralPreviewItem[]
  | EphemeralTextPreviewItem
  | { readonly text: string | readonly string[] }
  | null

export interface AuditedEditRequest {
  readonly packId: PackId
  readonly docUid: DocumentUid
  readonly reason: string
}

/**
 * Ephemeral presentation writer for execution hooks and prompt stages; persisted
 * edits go only through the audited `requestEdit()` escape hatch.
 */
export interface EphemeralPresentWriter {
  setStatus(nodeId: NodeId, status: NodeStatusOverlay | null): void
  setProgress(nodeId: NodeId, fraction: number | null): void
  setPreview(nodeId: NodeId, preview: EphemeralPreviewInput): void
  setNodeData(nodeId: NodeId, key: string, value: JsonValue | null): void
  /** Restricted at compile time AND runtime to `persist: false` ephemeral components. */
  setComponent<T = JsonValue>(
    nodeId: NodeId,
    token: ComponentToken<T, 'node', false>,
    value: T | undefined
  ): boolean
  /** Runs `build` on a microtask as its own undo step and records why; refused, running nothing, inside an undo or redo update. */
  requestEdit(
    docUid: DocumentUid,
    reason: string,
    build: (tx: EditBuilder) => void
  ): void
}

export interface PresentService {
  /**
   * Declarative read-only presentation rule for a typed `NodeSpec<S>` (with inferred
   * widget types and typo checking) or a string node type.
   */
  forNode<S extends NodeSpec>(
    spec: S,
    rule: (
      node: TypedNodeView<S>
    ) =>
      | NodePresentationResult<Extract<keyof S['widgets'], string>>
      | WidgetDirectiveMap<Extract<keyof S['widgets'], string>>
      | undefined
  ): Unsubscribe
  forNode(
    nodeType: string,
    rule: (
      node: NodeRecord
    ) => NodePresentationResult | WidgetDirectiveMap | undefined
  ): Unsubscribe
  /** Wildcard rule across all nodes; always runs AFTER type-targeted & owning-pack rules. */
  forAllNodes(
    rule: (node: NodeRecord) => NodePresentationResult | undefined
  ): Unsubscribe
  /** Preview only. The host stores these rules but does not yet apply them to the top bar. */
  appChrome(
    rule: (env: AppChromeEnv) => AppChromePresentation | undefined
  ): Unsubscribe
  /** Obtains a pack-scoped ephemeral writer for a live document (e.g. from settings.onChange). */
  getEphemeralWriter(docUid: DocumentUid): EphemeralPresentWriter | undefined
}

export interface MergedNodePresentation {
  readonly widgets: Readonly<Record<string, WidgetStateDirective>>
  readonly node: NodeSizeConstraints
  readonly slots: Readonly<Record<string, SlotDecoration>>
}

/**
 * Prompt stages in run order: `prepare` (async capture or upload), `expand`
 * (text expansion), `template` (`%Node.widget%` save-path templates).
 */
export type PromptTransformStage = 'prepare' | 'expand' | 'template'

export interface UploadedAssetResult {
  readonly name: string
  readonly subfolder: string
  readonly type: 'input' | 'temp' | 'output'
  readonly url: string
}

export interface PromptAssetsHelper {
  upload(
    blob: Blob,
    options: {
      readonly type: 'input' | 'temp'
      readonly filename: string
      readonly subfolder?: string
    }
  ): Promise<UploadedAssetResult | undefined>
}

export interface PromptAbortSignal {
  readonly __abortPrompt: true
  readonly reason: string
}

export interface PromptTransformInput {
  readonly doc: DocumentReader
  readonly node: NodeRecord
  readonly widget: WidgetRecord
  /** Reserved for widget metadata. The host currently supplies an empty object. */
  readonly widgetMeta: Readonly<Record<string, JsonValue>>
  readonly value: JsonValue
}

export interface PromptTransformContext {
  readonly assets: PromptAssetsHelper
  readonly present: EphemeralPresentWriter
  readonly signal: AbortSignal
}

export interface PromptTransformDefinition {
  readonly id: string
  readonly stage: PromptTransformStage
  /**
   * Optional list of target node types. Within a stage, node-targeted transforms
   * always execute before wildcard transforms (empty/omitted `nodeTypes`).
   */
  readonly nodeTypes?: readonly string[]
  transform(
    input: PromptTransformInput,
    runtime: PromptTransformContext
  ): JsonValue | PromptAbortSignal | Promise<JsonValue | PromptAbortSignal>
}

/**
 * @deprecated Bridge for packs that rewrite virtual nodes at prompt time;
 * migrate to Python V3 graph expansion.
 */
export interface LegacyVirtualResolverDefinition {
  readonly id: string
  readonly nodeTypes: readonly string[]
  /** Synchronous resolution returning omitted input names or rewritten prompt entries. */
  resolve(input: { readonly doc: DocumentReader; readonly nodeId: NodeId }):
    | {
        readonly omitFromPrompt?: boolean
        readonly overrides?: Readonly<Record<string, JsonValue>>
      }
    | undefined
}

export interface PromptPipelineResult {
  readonly ok: true
  readonly value: JsonValue
}

export interface PromptPipelineAbort {
  readonly ok: false
  readonly failedTransformId: string
  readonly stage: PromptTransformStage
  readonly cause: unknown
}

/** What `/comfy/api/v4.js` exports as `comfy`: one frozen object for the life of the module. */
export interface Comfy {
  /** Whether this API is stable; `false` until the flagship packs port and pass QA. */
  readonly STABLE: typeof STABLE
  /** The frozen version of this API, `[4, 0, 0]` at 4.0.0. */
  getApiVersion(): ApiVersion
  /** Whether this API is at least `version`, written `'v4.0.1'` or `'4.0.1'`; any other text gives `undefined`, reported once. */
  isApiVersionAtLeast(version: string): boolean | undefined
  /** Whether this API ships the additive feature `name`; an unknown name gives `false`. */
  hasFeature(name: string): boolean
  /** The context of the pack whose module `meta` is, one per served pack folder; it never throws, and a refused module gets a context whose signal is already aborted. */
  registerPack(meta: { readonly url: string }): ComfyExtensionContext
  /** True during a link drag, node resize or widget drag on the active canvas. */
  isInteracting(): boolean
  /** Builds schemas that type and check settings, storage, components and node widgets. */
  readonly t: SchemaBuilder
  /** A setting token, for `ctx.settings.register`. */
  defineSetting<T extends string | number | boolean>(
    id: string,
    schema: ExtSchema<T> & { readonly defaultValue?: T },
    extra?: DefineSettingOptions
  ): SettingToken<T>
  /** A command token, for `ctx.commands.register` and `ctx.menus.addAction`. */
  defineCommand(id: string, options: DefineCommandOptions): CommandToken
  /** A token for one file under the pack's storage folder, read and written through `ctx.storage`. */
  defineStorage<T>(
    path: string,
    schema: ExternalSchema<T>,
    options: DefineStorageOptions<T>
  ): StorageToken<T>
  /** A node type's widgets, typed, for `ctx.present.forNode` and the other node rules. */
  defineNodeSpec<
    const TType extends string,
    TWidgets extends Record<string, ExtSchema>
  >(
    type: TType,
    spec: DefineNodeSpecOptions<TWidgets>
  ): NodeSpec<TWidgets, TType>
  /** A component token: data a pack keeps on a node, group or document, checked by one schema. */
  defineComponent<
    T = JsonValue,
    Target extends ComponentTarget = 'node',
    Persist extends boolean = true
  >(
    key: string,
    options: DefineComponentOptions<T, Target, Persist>
  ): ComponentToken<T, Target, Persist>
  /** What a prompt transform returns to stop the prompt, with the reason shown to the user. */
  abortPrompt(reason: string): PromptAbortSignal
  /** Calls about one document, named by its `DocumentUid`; frozen, and owned by no pack. */
  readonly documents: ComfyDocuments
  /** Calls about one node, named by its `NodeId`; frozen, and owned by no pack. */
  readonly nodes: ComfyNodes
  /** Calls about one widget, named by its `WidgetId`; frozen, and owned by no pack. */
  readonly widgets: ComfyWidgets
  /** Calls about one slot, named by its `SlotId`; frozen, and owned by no pack. */
  readonly slots: ComfySlots
  /** Calls that make or break a link; frozen, and owned by no pack. */
  readonly links: ComfyLinks
  /** Calls about one group, named by its `GroupId`; frozen, and owned by no pack. */
  readonly groups: ComfyGroups
  /**
   * Groups synchronous edits in one undo step. Each edit is dispatched separately.
   * Check each result and stop on failure. Earlier edits remain until undone.
   * If `fn` throws, the step closes and the error propagates.
   * Returns `undefined` without calling `fn` for async functions, locked phases,
   * or reactions to undo, redo or remote changes. For remote layout, dispatch
   * only layout operations directly on the affected document at its checkpoint.
   */
  batch<T>(fn: () => T): T | undefined
}

/** Calls about one document, named by its `DocumentUid`; none in this preview. */
export interface ComfyDocuments {}
/** Calls about one node, named by its `NodeId`, from any module. */
export interface ComfyNodes extends ComfyNodeReads, ComfyNodeEdits {
  /** Runs `fn` for each id whose node type is in `nodeTypes`; an id a commit lists as removed keeps its type while that update runs, and is skipped after. A throw is reported once per pack and call site, and the next id runs. */
  forEach(
    ids: readonly NodeId[],
    nodeTypes: string | readonly string[],
    fn: (id: NodeId) => void
  ): void
  /** Runs `fn` for each widget change on a node whose type is in `nodeTypes`, as for ids. */
  forEach(
    changes: readonly WidgetChange[],
    nodeTypes: string | readonly string[],
    fn: (change: WidgetChange) => void
  ): void
}
/** Reads of one node; each a frozen snapshot built at the call, `undefined` for an absent, retired or bad id. */
export interface ComfyNodeReads {
  get(id: NodeId | undefined): NodeRecord | undefined
  /** The node saved as `savedId` in the open document `doc`, in its root graph or in `graphId`. */
  find(
    doc: DocumentUid | undefined,
    savedId: string,
    graphId?: GraphScopeId
  ): NodeId | undefined
  /** The node an execution id such as `'12:5'` names, in `doc` or the document on screen. */
  findByExecutionId(executionId: string, doc?: DocumentUid): NodeId | undefined
  getProperty(id: NodeId | undefined, name: string): JsonValue | undefined
  getProperties(
    id: NodeId | undefined
  ): Readonly<Record<string, JsonValue>> | undefined
  /** The node's rect on screen, while its graph is the one shown. */
  getScreenRect(id: NodeId | undefined): Bounds | undefined
  /** Centers the canvas on the node; `false` if its graph is not the one shown. */
  centerOn(id: NodeId | undefined): boolean
}
/** Calls about one widget, named by its `WidgetId`, from any module. */
export interface ComfyWidgets extends ComfyWidgetReads, ComfyWidgetEdits {}
/** Reads of one widget by its `WidgetId`. */
export interface ComfyWidgetReads {
  /** The id of the widget `name` on the node, if the node has one by that name now. */
  find(nodeId: NodeId | undefined, name: string): WidgetId | undefined
  get(id: WidgetId | undefined): WidgetRecord | undefined
  getValue(id: WidgetId | undefined): JsonValue | undefined
}
/** Calls about one slot, named by its `SlotId`, from any module. */
export interface ComfySlots extends ComfySlotReads, ComfySlotEdits {}
/** Finds one slot's `SlotId`. */
export interface ComfySlotReads {
  /** The id of the slot `name` on the node's `side`; `occurrence` picks among slots that share the name, the first by default. */
  find(
    nodeId: NodeId | undefined,
    side: SlotSide,
    name: string,
    occurrence?: number
  ): SlotId | undefined
}
/** Calls that make or break a link, from any module. */
export interface ComfyLinks {
  /** Links the output `outputSlotId` to the input `inputSlotId`; LiteGraph decides whether it may. */
  connect(outputSlotId: SlotId, inputSlotId: SlotId): DispatchResult
  /** Breaks the link into the input `inputSlotId`; no link is no change. */
  disconnect(inputSlotId: SlotId): DispatchResult
}
/** Where `comfy.nodes.add` puts the node: the document on screen and its graph shown, unless named. */
export interface NodeInit {
  readonly doc?: DocumentUid
  readonly graphId?: GraphScopeId
  readonly title?: string
  readonly position?: Point
}
/** Edits of one node; each is one dispatch, and refuses as data. */
export interface ComfyNodeEdits {
  /** Adds a node of a type LiteGraph has registered; `value` is its `NodeId`. */
  add(type: string, init?: NodeInit): DispatchResult<NodeId>
  /** Removes the node; `entity_not_found` for a node gone. */
  remove(id: NodeId): DispatchResult
  /** Sets the node's title; `invalid_edit` for a title that is not a string. */
  setTitle(id: NodeId, title: string): DispatchResult
  /** Sets the node's mode; `invalid_edit` for a mode other than always, never or bypass. */
  setMode(id: NodeId, mode: NodeMode): DispatchResult
  /** Collapses or expands the node; `invalid_edit` for a value that is not a boolean. */
  setCollapsed(id: NodeId, collapsed: boolean): DispatchResult
  /** Sets the node's color. Use `null` to clear it. Shared documents return `unsupported_in_shared_doc`. */
  setColor(id: NodeId, color: string | null): DispatchResult
  /** Sets the node's background color. Use `null` to clear it. Shared documents return `unsupported_in_shared_doc`. */
  setBgColor(id: NodeId, color: string | null): DispatchResult
  /** Moves the node; `invalid_edit` for a point with a coordinate that is not finite. */
  setPosition(id: NodeId, position: Point): DispatchResult
  /** Resizes the node; `invalid_edit` for a negative or non-finite size. */
  setSize(id: NodeId, size: Size): DispatchResult
  /** Sets the node's height to the one its contents need, keeping its width. */
  fitHeight(id: NodeId): DispatchResult
  /** Stores a copy of `value` as a property; `invalid_edit` for a pack's own property or an unsavable value, `property_vetoed` when the node keeps another value. */
  setProperty(id: NodeId, name: string, value: JsonValue): DispatchResult
  /** Deletes a property a V1 version of the pack stored; `invalid_edit` for a key no property may have. */
  deleteLegacyProperty(id: NodeId, key: string): DispatchResult
}
/** Edits of one widget by its `WidgetId`. */
export interface ComfyWidgetEdits {
  /** Sets the widget's value to a copy of `value`; `invalid_edit` for an unsavable value, `entity_not_found` for a widget gone. */
  setValue(id: WidgetId, value: JsonValue): DispatchResult
  /** Sets the label the widget shows, `null` for its name; view state, so no undo step. */
  setLabel(id: WidgetId, label: string | null): DispatchResult
  /** Sets one widget option to a copy of `value`; view state, so no undo step; `invalid_edit` for an unsavable value or a key no property may have. */
  setOption(id: WidgetId, key: string, value: JsonValue): DispatchResult
  /** Removes the widget; `entity_not_found` for a widget gone. */
  remove(id: WidgetId): DispatchResult
}
/** A slot `comfy.slots.add` makes. */
export interface SlotInit {
  readonly name: string
  readonly type: string
}
/** Edits of slots by `SlotId`. */
export interface ComfySlotEdits {
  /** Adds a slot on the node's `side`; `value` is its `SlotId`. */
  add(nodeId: NodeId, side: SlotSide, slot: SlotInit): DispatchResult<SlotId>
  /** Removes the slot and its links; `not_editable` on a subgraph node. */
  remove(id: SlotId): DispatchResult
  /** Changes the slot's name, label or type; `name_taken` for a name another slot has, `not_editable` on a subgraph node. */
  patch(id: SlotId, patch: SlotPatch): DispatchResult
}
/** Calls about one group, named by its `GroupId`, from any module. */
export interface ComfyGroups {
  get(id: GroupId | undefined): GroupRecord | undefined
}
