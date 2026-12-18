import type {
  DocumentCommitEvent,
  ComponentTarget,
  DispatchFailureReason,
  DocumentInfo,
  DocumentLifecyclePhase,
  DocumentUid,
  ExecutionStartEvent,
  GraphOp,
  GraphScopeId,
  GroupRecord,
  JsonValue,
  LinkRecord,
  NodeDefInfo,
  NodeExecutedEvent,
  NodeExecutingEvent,
  NodeId,
  NodeRecord,
  NodeStatusOverlay,
  PackId,
  PromptAssetsHelper,
  SettingDefinition,
  TopBarBadgePatch,
  Unsubscribe,
  WidgetId
} from './types'

export interface HostDocumentBackend {
  readonly transaction?: object
  readonly info: DocumentInfo
  isOpen(): boolean
  isSharedDoc(): boolean
  removalShiftsSavedWidget?(
    id: NodeId,
    name: string,
    removed?: ReadonlySet<string>
  ): boolean
  activeGraphId(): GraphScopeId
  subgraphs(): readonly { readonly id: GraphScopeId; readonly name: string }[]

  getNode(nodeId: NodeId): NodeRecord | undefined
  getAllNodes(): readonly NodeRecord[]
  getLinks(): readonly LinkRecord[]
  getGroups(graphId?: GraphScopeId): readonly GroupRecord[]
  getSelection(): readonly NodeId[]

  select(nodeIds: readonly NodeId[]): boolean
  /** Gives `packId` one status on the node, in place of its last; `null` clears it. */
  setStatus(
    packId: PackId,
    nodeId: NodeId,
    status: NodeStatusOverlay | null
  ): void
  /** Gives `packId` a progress on the node, 0 to 1, in place of its last; `null` clears it. */
  setProgress(packId: PackId, nodeId: NodeId, fraction: number | null): void
  snapshot(): Readonly<Record<string, JsonValue>>

  readPersistedComponent(
    target: ComponentTarget,
    targetId: NodeId | WidgetId | DocumentUid,
    key: string
  ): JsonValue | undefined
  writePersistedComponent(
    target: ComponentTarget,
    targetId: NodeId | WidgetId | DocumentUid,
    key: string,
    value: JsonValue | undefined
  ): boolean
  readLegacyFields(
    target: ComponentTarget,
    targetId: NodeId | WidgetId | DocumentUid
  ): Readonly<Record<string, unknown>> | undefined

  applyRemoteLayout?<T>(version: number, fn: () => T): T | undefined
  runUndoStep<T>(fn: () => T, options?: { readonly coalesceKey?: string }): T
  createNode(
    op: Extract<GraphOp, { op: 'addNode' }>
  ):
    | { readonly ok: true; readonly nodeId: NodeId }
    | { readonly ok: false; readonly message: string; readonly cause?: unknown }
  /** Applies one checked operation; the reason it could not, if it could not. */
  applyOp(
    op: Exclude<GraphOp, { op: 'addNode' }>,
    resolvedNodes: ReadonlyMap<string, NodeId>
  ): ApplyRefusal | undefined
  onCommit(listener: (event: HostCommitEvent) => void): Unsubscribe
}

/** A commit as the host delivers it, before a pack's reader is attached. */
export type HostCommitEvent = Omit<DocumentCommitEvent, 'doc'>

/** Why the host left an operation unapplied at its turn. */
export interface ApplyRefusal {
  readonly reason: DispatchFailureReason
  readonly message: string
}

export interface ExtApiHost {
  documents: {
    active(): HostDocumentBackend | undefined
    get(uid: DocumentUid): HostDocumentBackend | undefined
    all(): readonly DocumentInfo[]
    open(
      workflow: Readonly<Record<string, JsonValue>>
    ): Promise<DocumentUid | undefined>
    onLifecycle(
      listener: (event: {
        readonly phase: DocumentLifecyclePhase
        readonly doc: DocumentInfo
      }) => void
    ): Unsubscribe
    /** Each commit of every open document. */
    onCommit(listener: (event: HostCommitEvent) => void): Unsubscribe
  }
  defs: {
    get(type: string): NodeDefInfo | undefined
    has(type: string): boolean
    /** True if LiteGraph can make a node of `type`, a frontend-only type included. */
    isNodeType(type: string): boolean
    all(): readonly NodeDefInfo[]
    isTypeCompatible(outputType: string, inputType: string): boolean
    refresh(): Promise<boolean>
    onRefreshed(listener: () => void): Unsubscribe
  }
  queue: {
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
    onExecutionStart?(
      listener: (event: ExecutionStartEvent) => void
    ): Unsubscribe
    onNodeExecuting?(listener: (event: NodeExecutingEvent) => void): Unsubscribe
    onNodeExecuted(listener: (event: NodeExecutedEvent) => void): Unsubscribe
    onNodePreview(
      listener: (event: {
        readonly docUid: DocumentUid
        readonly nodeId: NodeId
        readonly blob: Blob
      }) => void
    ): Unsubscribe
  }
  ui: {
    addSidebarTab(
      packId: PackId,
      tab: {
        readonly id: string
        readonly title: string
        readonly icon?: string
        render(el: HTMLElement, signal: AbortSignal): void
      }
    ): Unsubscribe
    addBottomPanel(
      packId: PackId,
      panel: {
        readonly id: string
        readonly title: string
        render(el: HTMLElement, signal: AbortSignal): void
      }
    ): Unsubscribe
    addTopBarBadge(
      packId: PackId,
      badge: {
        readonly id: string
        readonly text: string
        readonly label?: string
        readonly variant?: 'info' | 'warning' | 'error'
        readonly tooltip?: string
      }
    ): {
      update(patch: TopBarBadgePatch): void
      remove(): void
    }
    addActionBarButton(
      packId: PackId,
      button: {
        readonly id: string
        readonly icon: string
        readonly label?: string
        readonly tooltip?: string
        run(): void
      }
    ): { remove(): void }
    openDialog(
      packId: PackId,
      dialog: {
        readonly key: string
        readonly title?: string
        render(el: HTMLElement, signal: AbortSignal): void
      }
    ): { close(): void }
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
  commands: {
    register(
      packId: PackId,
      cmd: {
        readonly id: string
        readonly label: string
        readonly keybinding?: string
        readonly scope?: 'global' | 'canvas'
        run(): void | Promise<void>
      }
    ): Unsubscribe
    run(id: string): Promise<boolean>
  }
  settings: {
    declare(packId: PackId, def: SettingDefinition): void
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
  storage: {
    get(scopedPath: string): Promise<string | undefined>
    set(scopedPath: string, text: string): Promise<boolean>
    remove(scopedPath: string): Promise<boolean>
    list(scopedFolder: string): Promise<readonly string[] | undefined>
  }
  backend: {
    url(route: string): string
    assetUrl(route: string): string
    fetch(route: string, init?: RequestInit): Promise<Response>
    on(event: string, listener: (payload: JsonValue) => void): Unsubscribe
    getApiVersion(): Promise<string | undefined>
    hasFeature(name: string): Promise<boolean>
  }
  models: {
    list(folder: string): Promise<readonly string[] | undefined>
  }
  assets?: PromptAssetsHelper
  reportDeprecation?(packId: PackId, feature: string, detail: string): void
  reportFailure(
    packId: PackId,
    area: string,
    error: unknown,
    context?: Record<string, unknown>
  ): void
}
