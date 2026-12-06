/** Preview stability flag; remains `false` until flagship packs port and pass QA. */
export const STABLE = false as const

/** Semantic version tuple for the `@comfyorg/ext` Proposal H preview contract. */
export const API_VERSION = [0, 2, 0] as const

export type PackId = string & { readonly __brand: 'PackId' }
export type DocumentUid = string & { readonly __brand: 'DocumentUid' }
export type GraphScopeId = string & { readonly __brand: 'GraphScopeId' }
/** Opaque graph-scoped identity for one live node lifetime. Do not persist it. */
export type NodeId = string & { readonly __brand: 'NodeId' }
export type PendingNodeId = `pending:${string}`
export type LinkId = string & { readonly __brand: 'LinkId' }
export type WidgetId = string & { readonly __brand: 'WidgetId' }
export type SlotName = string

/** Addresses a node slot safely across duplicate promoted names and unnamed slots. */
export type SlotRef =
  | { readonly slot: SlotName; readonly occurrence?: number }
  | { readonly index: number }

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

export type NodeMode = 'always' | 'never' | 'bypass'

/** Loader-bound extension entrypoint; registrations dispose automatically on `ctx.signal`. */
export type ExtensionActivate = (
  ctx: ComfyExtensionContext
) => void | Promise<void>

export interface ComfyExtensionContext {
  readonly apiVersion: readonly [major: number, minor: number, patch: number]
  readonly pack: { readonly id: PackId; readonly version: string | undefined }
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
   * Fires ONLY on local user/extension edits (`source === 'local'`), never on
   * `'undo'`, `'redo'`, `'remote'`, or `'load'` (prevents CRDT echo loops and
   * redo-stack wiping). Re-entrant follow-up commits are capped at 4 passes.
   */
  onLocalCommit(listener: (event: LocalCommitEvent) => void): Unsubscribe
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
  readonly id: string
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

  getNode(nodeId: NodeId): NodeRecord | undefined
  queryNodes(query?: NodeQuery): readonly NodeRecord[]
  /** Read-only screen-space bounding rect for anchored popovers and pickers. */
  getScreenRect(nodeId: NodeId): Bounds | undefined
  getLinks(filter?: {
    readonly graphId?: GraphScopeId
    readonly sourceNodeId?: NodeId
    readonly targetNodeId?: NodeId
  }): readonly LinkRecord[]
  getGroups(graphId?: GraphScopeId): readonly GroupRecord[]
  getGroupNodeIds(groupId: string): readonly NodeId[]
  measureNodesBounds(
    nodeIds: readonly NodeId[],
    options?: { readonly padding?: number }
  ): Bounds | undefined
  getSelection(): readonly NodeId[]
  getWidgetValue(nodeId: NodeId, widgetName: string): JsonValue | undefined
  getComponent<T = JsonValue>(
    ref: ComponentRef<T>,
    targetId: NodeId | WidgetId | DocumentUid
  ): T | undefined

  select(nodeIds: readonly NodeId[]): boolean
  centerOn(nodeId: NodeId): boolean
  snapshot(): Readonly<Record<string, JsonValue>>

  edit(
    build: (tx: EditBuilder) => void,
    options?: { readonly coalesceKey?: string }
  ): DispatchResult
  /** Preflight-validated batch executed as one ChangeTracker undo step. */
  dispatch(
    ops: readonly GraphOp[],
    options?: { readonly coalesceKey?: string }
  ): DispatchResult
  /** Post-commit stream running after commit. */
  onCommit(listener: (event: CommitEvent) => void): Unsubscribe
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
  readonly id: string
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
  group(groupId: string): GroupDraft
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
  | { readonly op: 'removeGroup'; readonly groupId: string }
  | {
      readonly op: 'setGroupBounds'
      readonly groupId: string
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

export type DispatchFailureReason =
  | 'invalid_edit'
  | 'document_closed'
  | 'unknown_node_type'
  | 'entity_not_found'
  | 'ambiguous_slot'
  | 'incompatible_connection'
  | 'connection_vetoed'
  | 'invalid_component_value'
  | 'unsupported_in_shared_doc'

export type DispatchResult =
  | {
      readonly ok: true
      readonly createdNodes: Readonly<Record<string, NodeId>>
    }
  | {
      readonly ok: false
      readonly failedIndex: number
      readonly reason: DispatchFailureReason
      readonly message: string
    }
  | {
      readonly ok: false
      readonly reason: 'node_creation_failed'
      readonly failedIndex: number
      readonly message: string
      readonly createdNodes: Readonly<Record<string, NodeId>>
    }

export type GraphEditResult =
  | { readonly ok: true; readonly ops: readonly GraphOp[] }
  | Extract<DispatchResult, { ok: false }>

export type CommitSource = 'local' | 'remote' | 'load' | 'undo' | 'redo'

export interface CommitEvent {
  readonly documentUid: DocumentUid
  readonly source: CommitSource
  readonly ops: readonly GraphOp[]
  readonly changedNodeIds?: readonly NodeId[]
  readonly changedLinks?: readonly LinkId[]
  readonly reloaded?: boolean
}

export interface LocalCommitEvent extends CommitEvent {
  readonly source: 'local'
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
  /** Proposal H typed token registration (single schema -> TS type + runtime parse). */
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
   * Registers a custom slot type color (Ben H2: single-owner per custom type,
   * refuses overriding core built-in ComfyUI slot types).
   */
  setTypeColor(slotType: string, color: string): Unsubscribe
  getTypeColor(slotType: string): string | undefined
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
  /** Companion widgets attached at runtime are always non-serialized (Ben Q16). */
  readonly serialize?: false
  render(
    container: HTMLElement,
    binding: WidgetBinding,
    signal: AbortSignal
  ): void
}

export interface WidgetsService {
  defineType(type: string, def: WidgetTypeDefinition): Unsubscribe
  /** Mounts a non-serialized companion preview widget onto existing node types (Op 15). */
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
  /** Pack-scoped ephemeral presentation writer for updating badges/previews without caching. */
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
  /** Single-winner host keymap text command with surfaced conflict warnings (Op 11). */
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

export type MenuTarget = 'node' | 'selection' | 'group' | 'canvas'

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
  readonly groupId?: string
  /** Pack-scoped ephemeral presentation writer for updating badges/previews from menu actions. */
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
  /** Corpus-proven node double-click notification (Ben H2: 57 V1 packs). */
  onNodeDoubleClick(
    listener: (event: {
      readonly doc: DocumentReader
      readonly nodeId: NodeId
    }) => void
  ): Unsubscribe
  /**
   * Pre-commit widget value normalizer (Ben H2: 16 V1 packs).
   * Runs inside the same edit commit so normalization never creates a 2nd undo step.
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
 * Standard-Schema-compatible + zero-dependency schema descriptor for Proposal H.
 * One schema drives both TypeScript inference (`InferSchema<S>`) and runtime
 * validation, while enforcing strict savable-JSON safety (Q17).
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
 * Optional Python V3 `io.Schema` -> TS node specification for progressive deep type safety.
 * Plain JS packs can pass string node types; TS packs and agents can pass a `NodeSpec`
 * to infer exact widget value types and catch widget-name typos at compile time.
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

/** Monotone visibility state for Overlap Rule 1 (`hidden > disabled > visible`). */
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

export interface NodeBadgeSpec {
  readonly id: string
  readonly text: string
  readonly tone?: 'neutral' | 'info' | 'active' | 'ok' | 'warn' | 'error'
  readonly slot?: 'header' | 'footer' | 'corner'
  readonly tooltip?: string
}

export interface NodePresentationResult<WidgetNames extends string = string> {
  readonly widgets?: WidgetDirectiveMap<WidgetNames>
  readonly node?: NodeSizeConstraints
  readonly slots?: Readonly<Record<string, SlotDecoration>>
  readonly badges?: readonly NodeBadgeSpec[]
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
 * Compile-time read-only / ephemeral presentation writer passed to execution hooks
 * and prompt preparation stages. Persisted edits are unavailable except through the
 * explicit, audited `requestEdit()` escape hatch (Op 14).
 */
export interface EphemeralPresentWriter {
  setBadge(
    nodeId: NodeId,
    badgeKey: string,
    badge: Omit<NodeBadgeSpec, 'id'> | null
  ): void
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
  /** Explicit audited escape hatch (e.g., stale-state reset in ImageCompositor). */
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
  /** Wildcard rule across all nodes; always runs AFTER type-targeted & owning-pack rules (Ben Q9). */
  forAllNodes(
    rule: (node: NodeRecord) => NodePresentationResult | undefined
  ): Unsubscribe
  /** Reactive topbar/action-bar chrome presentation driven by host environment. */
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
  readonly badges: readonly (NodeBadgeSpec & { readonly packId: PackId })[]
}

export interface TrayBadgeEntry extends NodeBadgeSpec {
  readonly packId: PackId
  readonly key: string
}

/**
 * Deterministic staged prompt pipeline (Overlap Rule 3):
 * 1. `prepare` — async pre-queue capture/upload (e.g. webcamCapture, uploadAudio)
 * 2. `expand` — text/wildcard/dynamic prompt expansion (e.g. dynamicPrompts)
 * 3. `template` — `%Node.widget%` save-path templates (e.g. saveImageExtraOutput)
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
 * @deprecated Legacy compatibility bridge for the 5 top packs (KJNodes, rgthree,
 * Use Everywhere, Impact-Pack, Easy-Use) that rewrite virtual nodes or inject
 * synthetic connections at prompt time. Migrate to Python V3 graph expansion so
 * saved workflows execute directly on Cloud/API without frontend JS.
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
