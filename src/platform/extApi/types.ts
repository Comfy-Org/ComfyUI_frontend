/** Preview stability flag; remains `false` until flagship packs port and pass QA. */
export const STABLE = false as const

/** Semantic version tuple for the `@comfyorg/ext` preview contract. */
export const API_VERSION = [0, 1, 0] as const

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
  getSelection(): readonly NodeId[]
  getWidgetValue(nodeId: NodeId, widgetName: string): JsonValue | undefined
  getComponent<T extends JsonValue>(
    ref: ComponentRef<T>,
    targetId: NodeId | WidgetId | DocumentUid
  ): T | undefined

  select(nodeIds: readonly NodeId[]): boolean
  centerOn(nodeId: NodeId): boolean
  snapshot(): Readonly<Record<string, JsonValue>>

  edit(build: (tx: EditBuilder) => void): DispatchResult
  /** Preflight-validated batch executed as one ChangeTracker undo step. */
  dispatch(ops: readonly GraphOp[]): DispatchResult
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
  set<T extends JsonValue>(
    ref: ComponentRef<T>,
    value: T | undefined
  ): NodeDraft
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
      readonly value: JsonValue | undefined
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

export interface CommitEvent {
  readonly documentUid: DocumentUid
  readonly source: 'local' | 'remote' | 'load'
  readonly ops: readonly GraphOp[]
  readonly reloaded?: boolean
}

export type ComponentTarget = 'node' | 'widget' | 'document'

export interface ComponentRef<T extends JsonValue> {
  readonly key: string
  readonly target: ComponentTarget
  readonly __type?: T
}

export interface ComponentsService {
  define<T extends JsonValue>(def: {
    readonly key: string
    readonly target: ComponentTarget
    readonly parse: (raw: unknown) => T | undefined
    /** One-way read-only migration from legacy V1 top-level fields or node.properties. */
    readonly migrateLegacy?: (
      legacy: Readonly<Record<string, unknown>>
    ) => T | undefined
    readonly persist?: boolean
  }): ComponentRef<T>
}

export interface DefinitionsService {
  get(type: string): NodeDefInfo | undefined
  has(type: string): boolean
  all(): readonly NodeDefInfo[]
  isTypeCompatible(outputType: string, inputType: string): boolean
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

export interface WidgetsService {
  defineType(type: string, def: WidgetTypeDefinition): Unsubscribe
}

export interface WidgetBinding {
  readonly documentUid: DocumentUid
  readonly nodeId: NodeId
  readonly widgetId: WidgetId
  readonly name: string
  readonly options: Readonly<Record<string, JsonValue>>
  readonly theme: ThemeTokens
  getValue(): JsonValue | undefined
  getSiblingValue?(widgetName: string): JsonValue | undefined
  setValue(value: JsonValue): boolean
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

export interface EditorsService {
  registerCompletionProvider(provider: CompletionProvider): Unsubscribe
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
}

export interface AssetMetadata {
  readonly previewUrl?: string
  readonly description?: string
  readonly triggerWords?: readonly string[]
  readonly baseModel?: string
  readonly badges?: readonly string[]
}

export type MenuTarget = 'node' | 'selection' | 'group' | 'canvas'

export interface MenuActionDefinition {
  readonly id: string
  readonly target: MenuTarget
  readonly group?: string
  /** Deterministic sort key within a pack or group across multi-file packs. */
  readonly order?: number
  readonly label: string | ((ctx: MenuContext) => string)
  readonly when?: (ctx: MenuContext) => boolean
  readonly run?: (ctx: MenuContext) => void | Promise<void>
  readonly children?: (ctx: MenuContext) => readonly {
    readonly id: string
    readonly label: string
    readonly run: () => void
  }[]
}

export interface MenusService {
  addAction(action: MenuActionDefinition): Unsubscribe
}

export interface MenuContext {
  readonly doc: DocumentReader
  readonly nodeId?: NodeId
  readonly selectedNodeIds: readonly NodeId[]
  readonly groupId?: string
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
  onNodeExecuted(
    listener: (event: {
      readonly docUid: DocumentUid
      readonly nodeId: NodeId
      readonly output: Readonly<Record<string, JsonValue>>
    }) => void
  ): Unsubscribe
  onNodePreview(
    listener: (event: {
      readonly docUid: DocumentUid
      readonly nodeId: NodeId
      readonly blob: Blob
    }) => void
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
  run(id: string): Promise<boolean>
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
  get(id: string): JsonValue | undefined
  set(id: string, value: JsonValue): Promise<void>
  onChange(
    id: string,
    listener: (
      value: JsonValue | undefined,
      previous: JsonValue | undefined
    ) => void
  ): Unsubscribe
}

export interface StorageService {
  get(relativePath: string): Promise<string | undefined>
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
